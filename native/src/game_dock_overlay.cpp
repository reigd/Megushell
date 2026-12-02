#include "common.hpp"

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>

namespace {

constexpr UINT WM_GG_SHIELD_ENTER = WM_APP + 401;
constexpr UINT WM_GG_SHIELD_EXIT = WM_APP + 402;
constexpr UINT WM_GG_SHIELD_QUIT = WM_APP + 403;
constexpr UINT WM_GG_SHIELD_SET_HOTKEY = WM_APP + 404;
constexpr UINT_PTR kShieldGuardTimerId = 0x4753;
constexpr UINT kShieldGuardTimerMs = 100;
constexpr int kGameDockHotKeyId = 0x4744;
constexpr const wchar_t* kShieldClassName = L"GGShellGameInputShieldWnd";

struct ShieldEnterReq {
  HWND dock_hwnd = nullptr;
  bool ok = false;
};

struct ShieldExitReq {
  HWND dock_hwnd = nullptr;
  bool restore_game_focus = false;
};

struct GameOverlayRuntime {
  std::mutex state_mtx;
  std::condition_variable ready_cv;
  std::thread ui_thread;
  DWORD thread_id = 0;
  std::atomic<DWORD> shield_thread_id{0};
  bool started = false;
  bool stop_requested = false;
  HWND shield_hwnd = nullptr;
  bool hotkey_registered = false;

  std::atomic<bool> active{false};
  std::atomic<HWND> shield_hwnd_atomic{nullptr};
  std::atomic<ULONGLONG> last_hotkey_tick_ms{0};
  HWND dock_hwnd = nullptr;
  HWND saved_game_hwnd = nullptr;
  std::atomic<HWND> saved_game_hwnd_atomic{nullptr};
  ULONGLONG activated_tick_ms = 0;

  std::mutex cb_mtx;
  GgGameDockHotkeyCallback hotkey_cb = nullptr;
  void* hotkey_ud = nullptr;
  GgGameDockOverlayStateCallback state_cb = nullptr;
  void* state_ud = nullptr;

  void shutdown();
  ~GameOverlayRuntime() { shutdown(); }
};

GameOverlayRuntime& gort() {
  static GameOverlayRuntime instance;
  return instance;
}

bool is_non_game_shell_class(HWND hwnd) noexcept {
  if (!hwnd) return true;
  WCHAR cls[128]{};
  if (GetClassNameW(hwnd, cls, static_cast<int>(std::size(cls))) <= 0) {
    return false;
  }
  return _wcsicmp(cls, L"Progman") == 0 ||
         _wcsicmp(cls, L"WorkerW") == 0 ||
         _wcsicmp(cls, L"Shell_TrayWnd") == 0 ||
         _wcsicmp(cls, L"Shell_SecondaryTrayWnd") == 0 ||
         _wcsicmp(cls, kShieldClassName) == 0 ||
         _wcsicmp(cls, L"Windows.UI.Core.CoreWindow") == 0 ||
         _wcsicmp(cls, L"Shell_InputSwitchTopLevelWindow") == 0 ||
         _wcsicmp(cls, L"TaskListThumbnailWnd") == 0 ||
         _wcsicmp(cls, L"ForegroundStaging") == 0 ||
         _wcsicmp(cls, L"ApplicationManager_DesktopShellWindow") == 0 ||
         _wcsicmp(cls, L"XamlExplorerHostIslandWindow") == 0 ||
         _wcsicmp(cls, L"MultitaskingViewFrame") == 0;
}

bool is_topmost_visible_window(HWND hwnd) noexcept {
  if (!hwnd || !IsWindow(hwnd) || !IsWindowVisible(hwnd)) return false;
  return (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
}

void push_unique_hwnd(std::vector<HWND>& list, HWND hw) {
  if (!hw || std::find(list.begin(), list.end(), hw) != list.end()) return;
  list.push_back(hw);
}

std::vector<HWND> collect_topmost_megushell_windows(HWND dock_hwnd, HWND shield_hwnd) {
  std::vector<HWND> candidates;
  if (dock_hwnd && dock_hwnd != shield_hwnd && is_topmost_visible_window(dock_hwnd)) {
    push_unique_hwnd(candidates, dock_hwnd);
    HWND blur = gg::get_backdrop_blur_hwnd(dock_hwnd);
    if (blur != shield_hwnd && is_topmost_visible_window(blur)) {
      push_unique_hwnd(candidates, blur);
    }
  }
  std::vector<HWND> overlays;
  gg::collect_overlay_hwnds(overlays);
  for (HWND hw : overlays) {
    if (!hw || hw == shield_hwnd || !is_topmost_visible_window(hw)) continue;
    push_unique_hwnd(candidates, hw);
    HWND blur = gg::get_backdrop_blur_hwnd(hw);
    if (blur != shield_hwnd && is_topmost_visible_window(blur)) {
      push_unique_hwnd(candidates, blur);
    }
  }
  return candidates;
}

HWND resolve_overlay_stack_bottom_anchor(HWND dock_hwnd, HWND shield_hwnd) noexcept {
  try {
    const auto candidates = collect_topmost_megushell_windows(dock_hwnd, shield_hwnd);
    if (candidates.empty()) return nullptr;

    HWND bottom_anchor = nullptr;
    int steps = 0;
    for (HWND cur = GetTopWindow(nullptr); cur != nullptr && steps < 128;
         cur = GetWindow(cur, GW_HWNDNEXT), ++steps) {
      if ((GetWindowLongPtrW(cur, GWL_EXSTYLE) & WS_EX_TOPMOST) == 0) {
        break;
      }
      if (std::find(candidates.begin(), candidates.end(), cur) != candidates.end()) {
        bottom_anchor = cur;
      }
    }
    return bottom_anchor;
  } catch (...) {
    return (dock_hwnd && is_topmost_visible_window(dock_hwnd)) ? dock_hwnd : nullptr;
  }
}

void raise_overlays_above_shield(HWND dock_hwnd, HWND shield_hwnd, bool async) noexcept {
  const UINT flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW |
                     (async ? SWP_ASYNCWINDOWPOS : 0);
  try {
    std::vector<HWND> overlays;
    gg::collect_overlay_hwnds(overlays);
    for (HWND hw : overlays) {
      if (hw && hw != dock_hwnd && hw != shield_hwnd && IsWindow(hw) && IsWindowVisible(hw)) {
        SetWindowPos(hw, HWND_TOPMOST, 0, 0, 0, 0, flags);
        gg::notify_owner_window_positioned(hw, true);
      }
    }
  } catch (...) {
  }
  if (dock_hwnd && dock_hwnd != shield_hwnd && IsWindow(dock_hwnd)) {
    SetWindowPos(dock_hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
    gg::notify_owner_window_positioned(dock_hwnd, true);
  }
}

void emit_overlay_state_changed(bool active) noexcept {
  GgGameDockOverlayStateCallback cb = nullptr;
  void* ud = nullptr;
  {
    auto& r = gort();
    std::lock_guard<std::mutex> lk(r.cb_mtx);
    cb = r.state_cb;
    ud = r.state_ud;
  }
  if (cb) {
    cb(active ? 1 : 0, ud);
  }
}

void release_cursor_clip_if_confined() noexcept {
  RECT clip{};
  if (!GetClipCursor(&clip)) return;
  const int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
  const int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
  const int vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
  const int vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
  if (vw <= 0 || vh <= 0) {
    ClipCursor(nullptr);
    return;
  }
  if (clip.left > vx || clip.top > vy || clip.right < (vx + vw) || clip.bottom < (vy + vh)) {
    ClipCursor(nullptr);
  }
}

bool is_shield_below_anchor(HWND shield_hwnd, HWND anchor_hwnd) noexcept {
  if (!shield_hwnd || !anchor_hwnd) return true;
  int steps = 0;
  for (HWND cur = GetWindow(anchor_hwnd, GW_HWNDNEXT); cur != nullptr && steps < 64;
       cur = GetWindow(cur, GW_HWNDNEXT), ++steps) {
    if (cur == shield_hwnd) {
      return true;
    }
  }
  return false;
}

void place_shield_behind_dock(HWND shield_hwnd, HWND dock_hwnd) noexcept {
  if (!shield_hwnd || !IsWindow(shield_hwnd)) return;
  HWND anchor = resolve_overlay_stack_bottom_anchor(dock_hwnd, shield_hwnd);
  if (anchor && is_shield_below_anchor(shield_hwnd, anchor)) {
    return;
  }
  HWND insert_after = anchor ? anchor : HWND_TOPMOST;
  SetWindowPos(
      shield_hwnd,
      insert_after,
      0,
      0,
      0,
      0,
      SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

void force_foreground_hwnd(HWND target, bool restore_if_minimized) noexcept {
  if (!target || !IsWindow(target)) return;
  if (restore_if_minimized && IsIconic(target)) {
    DWORD_PTR unused = 0;
    const LRESULT sent = SendMessageTimeoutW(
        target, WM_SYSCOMMAND, SC_RESTORE, 0, SMTO_ABORTIFHUNG | SMTO_NORMAL, 250, &unused);
    if (sent == 0 || IsIconic(target)) {
      ShowWindowAsync(target, SW_RESTORE);
    }
  }

  AllowSetForegroundWindow(ASFW_ANY);

  HWND fg = GetForegroundWindow();
  const DWORD cur_tid = GetCurrentThreadId();
  const DWORD fg_tid = fg ? GetWindowThreadProcessId(fg, nullptr) : 0;
  const DWORD target_tid = GetWindowThreadProcessId(target, nullptr);

  bool attached_fg = false;
  bool attached_target = false;
  if (fg_tid != 0 && fg_tid != cur_tid) {
    attached_fg = AttachThreadInput(cur_tid, fg_tid, TRUE) != FALSE;
  }
  if (target_tid != 0 && target_tid != cur_tid && target_tid != fg_tid) {
    attached_target = AttachThreadInput(cur_tid, target_tid, TRUE) != FALSE;
  }

  SetWindowPos(target, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
  BringWindowToTop(target);
  BOOL ok = SetForegroundWindow(target);
  if (target_tid == cur_tid) {
    SetFocus(target);
  }
  if (!ok || GetForegroundWindow() != target) {
    SwitchToThisWindow(target, TRUE);
    SetWindowPos(target, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    BringWindowToTop(target);
    SetForegroundWindow(target);
    if (target_tid == cur_tid) {
      SetFocus(target);
    }
  }

  if (attached_target) {
    AttachThreadInput(cur_tid, target_tid, FALSE);
  }
  if (attached_fg) {
    AttachThreadInput(cur_tid, fg_tid, FALSE);
  }
}

void exit_shield_on_ui_thread(HWND dock_hwnd_override, bool restore_game_focus, bool notify_callback) {
  gg::set_game_keyboard_shield_hook(false);

  auto& r = gort();
  HWND shield = r.shield_hwnd;
  if (shield && IsWindow(shield)) {
    KillTimer(shield, kShieldGuardTimerId);
  }
  const bool was_active = r.active.exchange(false, std::memory_order_acq_rel);
  HWND to_restore = restore_game_focus ? r.saved_game_hwnd : nullptr;
  r.saved_game_hwnd = nullptr;
  r.saved_game_hwnd_atomic.store(nullptr, std::memory_order_release);
  if (dock_hwnd_override) {
    r.dock_hwnd = dock_hwnd_override;
  }

  // Hand foreground directly to the game BEFORE hiding our foreground shield window so UIPI-elevated
  // games regain focus cleanly even without AttachThreadInput.
  if (to_restore && IsWindow(to_restore)) {
    DWORD target_pid = 0;
    GetWindowThreadProcessId(to_restore, &target_pid);
    if (target_pid != 0) {
      AllowSetForegroundWindow(target_pid);
    }
    AllowSetForegroundWindow(ASFW_ANY);
    SetForegroundWindow(to_restore);
  }

  if (shield && IsWindow(shield)) {
    ShowWindow(shield, SW_HIDE);
  }
  ClipCursor(nullptr);

  if (to_restore && IsWindow(to_restore) && (IsIconic(to_restore) || GetForegroundWindow() != to_restore)) {
    force_foreground_hwnd(to_restore, true);
  }

  if (notify_callback && was_active) {
    emit_overlay_state_changed(false);
  }
}

void enter_shield_on_ui_thread(ShieldEnterReq* req) {
  auto& r = gort();
  HWND shield = r.shield_hwnd;
  if (!shield || !IsWindow(shield)) {
    req->ok = false;
    return;
  }

  const DWORD self_pid = GetCurrentProcessId();
  if (!r.active.load(std::memory_order_acquire)) {
    HWND fg = GetForegroundWindow();
    if (fg && IsWindow(fg) && fg != shield) {
      DWORD fg_pid = 0;
      GetWindowThreadProcessId(fg, &fg_pid);
      if (fg_pid != 0 && fg_pid != self_pid && !is_non_game_shell_class(fg)) {
        r.saved_game_hwnd = fg;
      } else {
        r.saved_game_hwnd = nullptr;
      }
    } else {
      r.saved_game_hwnd = nullptr;
    }
    r.saved_game_hwnd_atomic.store(r.saved_game_hwnd, std::memory_order_release);
  }
  if (req->dock_hwnd && IsWindow(req->dock_hwnd)) {
    r.dock_hwnd = req->dock_hwnd;
  }

  HWND mon_target = (r.saved_game_hwnd && IsWindow(r.saved_game_hwnd))
                        ? r.saved_game_hwnd
                        : r.dock_hwnd;
  HMONITOR hmon = mon_target
                      ? MonitorFromWindow(mon_target, MONITOR_DEFAULTTONEAREST)
                      : MonitorFromPoint(POINT{0, 0}, MONITOR_DEFAULTTOPRIMARY);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  RECT cover_rc{0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)};
  if (hmon && GetMonitorInfoW(hmon, &mi)) {
    cover_rc = mi.rcMonitor;
  }
  const int cover_w = (std::max)(1, static_cast<int>(cover_rc.right - cover_rc.left));
  const int cover_h = (std::max)(1, static_cast<int>(cover_rc.bottom - cover_rc.top));

  ClipCursor(nullptr);
  r.activated_tick_ms = GetTickCount64();
  r.active.store(true, std::memory_order_release);

  HWND anchor = resolve_overlay_stack_bottom_anchor(r.dock_hwnd, shield);
  SetWindowPos(
      shield,
      anchor ? anchor : HWND_TOPMOST,
      cover_rc.left,
      cover_rc.top,
      cover_w,
      cover_h,
      SWP_NOACTIVATE | SWP_SHOWWINDOW);

  force_foreground_hwnd(shield, false);
  place_shield_behind_dock(shield, r.dock_hwnd);
  ClipCursor(nullptr);

  POINT pt{};
  if (GetCursorPos(&pt)) {
    pt = gg::clamp_point_to_monitors(pt);
    SetCursorPos(pt.x, pt.y);
  }

  gg::set_game_keyboard_shield_hook(true);
  SetTimer(shield, kShieldGuardTimerId, kShieldGuardTimerMs, nullptr);
  req->ok = true;
}

LRESULT CALLBACK shield_wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  auto& r = gort();
  switch (msg) {
    case WM_GG_SHIELD_SET_HOTKEY: {
      const bool enable = wparam != 0;
      if (enable) {
        if (!r.hotkey_registered) {
          r.hotkey_registered =
              RegisterHotKey(hwnd, kGameDockHotKeyId, MOD_CONTROL | MOD_NOREPEAT, VK_OEM_6) != FALSE;
        }
        return r.hotkey_registered ? 1 : 0;
      }
      if (r.hotkey_registered) {
        UnregisterHotKey(hwnd, kGameDockHotKeyId);
        r.hotkey_registered = false;
      }
      return 1;
    }
    case WM_HOTKEY: {
      if (static_cast<int>(wparam) == kGameDockHotKeyId) {
        const ULONGLONG now = GetTickCount64();
        const ULONGLONG prev = r.last_hotkey_tick_ms.load(std::memory_order_relaxed);
        if (now - prev >= 150) {
          r.last_hotkey_tick_ms.store(now, std::memory_order_relaxed);
          GgGameDockHotkeyCallback cb = nullptr;
          void* ud = nullptr;
          {
            std::lock_guard<std::mutex> lk(r.cb_mtx);
            cb = r.hotkey_cb;
            ud = r.hotkey_ud;
          }
          if (cb) {
            cb(ud);
          }
        }
      }
      return 0;
    }
    case WM_GG_SHIELD_ENTER: {
      auto* req = reinterpret_cast<ShieldEnterReq*>(lparam);
      if (req) enter_shield_on_ui_thread(req);
      return 0;
    }
    case WM_GG_SHIELD_EXIT: {
      auto* req = reinterpret_cast<ShieldExitReq*>(lparam);
      if (req) {
        exit_shield_on_ui_thread(req->dock_hwnd, req->restore_game_focus, false);
      }
      return 0;
    }
    case WM_GG_SHIELD_QUIT:
      if (r.hotkey_registered) {
        UnregisterHotKey(hwnd, kGameDockHotKeyId);
        r.hotkey_registered = false;
      }
      exit_shield_on_ui_thread(nullptr, false, false);
      PostQuitMessage(0);
      return 0;
    case WM_ERASEBKGND: {
      HDC dc = reinterpret_cast<HDC>(wparam);
      RECT rc{};
      GetClientRect(hwnd, &rc);
      FillRect(dc, &rc, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
      return 1;
    }
    case WM_SETCURSOR:
      SetCursor(LoadCursorW(nullptr, IDC_ARROW));
      return TRUE;
    case WM_MOUSEACTIVATE:
      return MA_ACTIVATE;
    case WM_WINDOWPOSCHANGING: {
      if (r.active.load(std::memory_order_acquire)) {
        auto* wp = reinterpret_cast<WINDOWPOS*>(lparam);
        if (wp && !(wp->flags & SWP_NOZORDER) &&
            (wp->hwndInsertAfter == HWND_TOP || wp->hwndInsertAfter == HWND_TOPMOST)) {
          if (HWND anchor = resolve_overlay_stack_bottom_anchor(r.dock_hwnd, hwnd)) {
            wp->hwndInsertAfter = anchor;
          }
        }
      }
      break;
    }
    case WM_ACTIVATE: {
      if (LOWORD(wparam) == WA_INACTIVE && r.active.load(std::memory_order_acquire)) {
        HWND new_fg = GetForegroundWindow();
        if (!new_fg) {
          new_fg = reinterpret_cast<HWND>(lparam);
        }
        DWORD new_pid = 0;
        if (new_fg && IsWindow(new_fg)) {
          GetWindowThreadProcessId(new_fg, &new_pid);
        }
        if (new_pid != 0 && new_pid == GetCurrentProcessId()) {
          return 0;
        }
        const ULONGLONG elapsed = GetTickCount64() - r.activated_tick_ms;
        if (new_fg && new_fg == r.saved_game_hwnd && elapsed < 350) {
          return 0;
        }
        exit_shield_on_ui_thread(nullptr, false, true);
      }
      return 0;
    }
    case WM_TIMER: {
      if (wparam == kShieldGuardTimerId && r.active.load(std::memory_order_acquire)) {
        release_cursor_clip_if_confined();
        place_shield_behind_dock(hwnd, r.dock_hwnd);
        if (r.saved_game_hwnd && !IsWindow(r.saved_game_hwnd)) {
          r.saved_game_hwnd = nullptr;
          r.saved_game_hwnd_atomic.store(nullptr, std::memory_order_release);
        }
      }
      return 0;
    }
    case WM_LBUTTONDOWN:
    case WM_RBUTTONDOWN:
    case WM_MBUTTONDOWN:
    case WM_XBUTTONDOWN:
    case WM_LBUTTONUP:
    case WM_RBUTTONUP:
    case WM_MBUTTONUP:
    case WM_XBUTTONUP:
    case WM_MOUSEWHEEL:
    case WM_MOUSEHWHEEL:
    case WM_KEYDOWN:
    case WM_KEYUP:
    case WM_SYSKEYDOWN:
    case WM_SYSKEYUP:
    case WM_CHAR:
      return 0;
    default:
      break;
  }
  return DefWindowProcW(hwnd, msg, wparam, lparam);
}

void game_shield_thread_main() {
  SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  auto& r = gort();
  HINSTANCE hinst = GetModuleHandleW(nullptr);

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = shield_wnd_proc;
  wc.hInstance = hinst;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kShieldClassName;
  RegisterClassExW(&wc);

  HWND shield = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TOOLWINDOW,
      kShieldClassName,
      L"",
      WS_POPUP,
      0,
      0,
      1,
      1,
      nullptr,
      nullptr,
      hinst,
      nullptr);
  if (shield) {
    SetLayeredWindowAttributes(shield, 0, 1, LWA_ALPHA);
    SetWindowDisplayAffinity(shield, WDA_EXCLUDEFROMCAPTURE);
  }

  {
    std::lock_guard<std::mutex> lk(r.state_mtx);
    r.shield_hwnd = shield;
    r.shield_hwnd_atomic.store(shield, std::memory_order_release);
    const DWORD tid = GetCurrentThreadId();
    r.thread_id = tid;
    r.shield_thread_id.store(tid, std::memory_order_release);
    r.started = true;
  }
  r.ready_cv.notify_all();

  MSG msg{};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }

  if (shield && IsWindow(shield)) {
    if (r.hotkey_registered) {
      UnregisterHotKey(shield, kGameDockHotKeyId);
      r.hotkey_registered = false;
    }
    KillTimer(shield, kShieldGuardTimerId);
    DestroyWindow(shield);
  }
  {
    std::lock_guard<std::mutex> lk(r.state_mtx);
    r.shield_hwnd = nullptr;
    r.shield_hwnd_atomic.store(nullptr, std::memory_order_release);
    r.shield_thread_id.store(0, std::memory_order_release);
    r.active.store(false, std::memory_order_release);
  }
}

HWND ensure_shield_window_ready() {
  auto& r = gort();
  std::unique_lock<std::mutex> lk(r.state_mtx);
  if (r.stop_requested) return nullptr;
  if (!r.started) {
    r.ui_thread = std::thread(game_shield_thread_main);
    r.ready_cv.wait(lk, [&] { return r.started || r.stop_requested; });
  }
  return r.shield_hwnd;
}

void GameOverlayRuntime::shutdown() {
  gg::set_game_keyboard_shield_hook(false);
  gg::set_game_dock_ll_hotkey_fallback(false, nullptr, nullptr);
  std::thread joiner;
  HWND target = nullptr;
  {
    std::lock_guard<std::mutex> lk(state_mtx);
    stop_requested = true;
    target = shield_hwnd;
    if (started) {
      started = false;
      joiner = std::move(ui_thread);
    }
  }
  ready_cv.notify_all();
  active.store(false, std::memory_order_release);
  ClipCursor(nullptr);
  if (target && IsWindow(target)) {
    PostMessageW(target, WM_GG_SHIELD_QUIT, 0, 0);
  }
  if (joiner.joinable()) {
    joiner.join();
  }
}

}  // namespace

namespace gg {

bool is_game_dock_overlay_active() noexcept {
  return gort().active.load(std::memory_order_acquire);
}

bool is_game_dock_overlay_keyboard_shield_active() noexcept {
  auto& r = gort();
  if (!r.active.load(std::memory_order_acquire)) return false;
  HWND shield = r.shield_hwnd_atomic.load(std::memory_order_acquire);
  return shield != nullptr && GetForegroundWindow() == shield;
}

HWND get_game_shield_hwnd() noexcept {
  return gort().shield_hwnd_atomic.load(std::memory_order_acquire);
}

HWND get_game_overlay_saved_hwnd() noexcept {
  auto& r = gort();
  if (!r.active.load(std::memory_order_acquire)) return nullptr;
  return r.saved_game_hwnd_atomic.load(std::memory_order_acquire);
}

void shutdown_game_dock_overlay() noexcept {
  gort().shutdown();
}

}  // namespace gg

extern "C" {

GgResult gg_set_game_dock_hotkey(
    uint8_t enabled,
    GgGameDockHotkeyCallback cb,
    void* user_data) {
  try {
    auto& r = gort();
    if (enabled == 0) {
      {
        std::lock_guard<std::mutex> lk(r.cb_mtx);
        r.hotkey_cb = nullptr;
        r.hotkey_ud = nullptr;
      }
      gg::set_game_dock_ll_hotkey_fallback(false, nullptr, nullptr);
      HWND shield = r.shield_hwnd_atomic.load(std::memory_order_acquire);
      if (shield && IsWindow(shield)) {
        if (GetCurrentThreadId() == r.shield_thread_id.load(std::memory_order_acquire)) {
          if (r.hotkey_registered) {
            UnregisterHotKey(shield, kGameDockHotKeyId);
            r.hotkey_registered = false;
          }
        } else {
          SendMessageW(shield, WM_GG_SHIELD_SET_HOTKEY, 0, 0);
        }
      }
      return gg::ok_result();
    }

    {
      std::lock_guard<std::mutex> lk(r.cb_mtx);
      r.hotkey_cb = cb;
      r.hotkey_ud = cb ? user_data : nullptr;
    }

    HWND shield = ensure_shield_window_ready();
    bool registered = false;
    if (shield && IsWindow(shield)) {
      if (GetCurrentThreadId() == r.shield_thread_id.load(std::memory_order_acquire)) {
        if (!r.hotkey_registered) {
          r.hotkey_registered =
              RegisterHotKey(shield, kGameDockHotKeyId, MOD_CONTROL | MOD_NOREPEAT, VK_OEM_6) != FALSE;
        }
        registered = r.hotkey_registered;
      } else {
        registered = (SendMessageW(shield, WM_GG_SHIELD_SET_HOTKEY, 1, 0) != 0);
      }
    }

    if (registered) {
      gg::set_game_dock_ll_hotkey_fallback(false, nullptr, nullptr);
    } else {
      gg::set_game_dock_ll_hotkey_fallback(true, cb, user_data);
    }
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_set_game_dock_hotkey");
  }
}

GgResult gg_set_game_dock_overlay(
    uint8_t active,
    intptr_t dock_hwnd_raw,
    uint8_t restore_game_focus) {
  try {
    auto& r = gort();
    HWND dock_hwnd = reinterpret_cast<HWND>(dock_hwnd_raw);
    const bool on_shield_thread =
        (GetCurrentThreadId() == r.shield_thread_id.load(std::memory_order_acquire));

    if (active != 0) {
      HWND shield = ensure_shield_window_ready();
      if (!shield) {
        return gg::err_result(-1, "game input shield window creation failed");
      }
      raise_overlays_above_shield(dock_hwnd, shield, on_shield_thread);

      ShieldEnterReq req{};
      req.dock_hwnd = dock_hwnd;
      if (on_shield_thread) {
        enter_shield_on_ui_thread(&req);
      } else {
        SendMessageW(shield, WM_GG_SHIELD_ENTER, 0, reinterpret_cast<LPARAM>(&req));
      }
      if (!req.ok) {
        return gg::err_result(-1, "failed to enter game dock overlay shield");
      }

      raise_overlays_above_shield(dock_hwnd, shield, on_shield_thread);
      if (on_shield_thread) {
        place_shield_behind_dock(shield, dock_hwnd);
      }
      emit_overlay_state_changed(true);
      return gg::ok_result();
    }

    HWND shield = r.shield_hwnd_atomic.load(std::memory_order_acquire);
    const bool was_active = r.active.load(std::memory_order_acquire);
    if (shield && IsWindow(shield)) {
      if (on_shield_thread) {
        exit_shield_on_ui_thread(dock_hwnd, restore_game_focus != 0, false);
      } else {
        ShieldExitReq req{};
        req.dock_hwnd = dock_hwnd;
        req.restore_game_focus = restore_game_focus != 0;
        SendMessageW(shield, WM_GG_SHIELD_EXIT, 0, reinterpret_cast<LPARAM>(&req));
      }
    } else {
      gg::set_game_keyboard_shield_hook(false);
      r.active.store(false, std::memory_order_release);
      r.saved_game_hwnd = nullptr;
      r.saved_game_hwnd_atomic.store(nullptr, std::memory_order_release);
      ClipCursor(nullptr);
    }
    if (was_active) {
      emit_overlay_state_changed(false);
    }
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_set_game_dock_overlay");
  }
}

GgResult gg_get_game_dock_overlay_state(
    uint8_t* out_active,
    intptr_t* out_saved_game_hwnd) {
  if (!out_active || !out_saved_game_hwnd) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  }
  auto& r = gort();
  const bool active = r.active.load(std::memory_order_acquire);
  *out_active = active ? 1 : 0;
  *out_saved_game_hwnd =
      active ? reinterpret_cast<intptr_t>(r.saved_game_hwnd_atomic.load(std::memory_order_acquire)) : 0;
  return gg::ok_result();
}

GgResult gg_set_game_dock_overlay_state_callback(
    GgGameDockOverlayStateCallback cb,
    void* user_data) {
  auto& r = gort();
  std::lock_guard<std::mutex> lk(r.cb_mtx);
  r.state_cb = cb;
  r.state_ud = cb ? user_data : nullptr;
  return gg::ok_result();
}

}  // extern "C"
