#include "common.hpp"

#include <atomic>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr UINT WM_GG_TOGGLE_HOOK = WM_APP + 101;
constexpr UINT WM_GG_QUIT_THREAD = WM_APP + 102;
constexpr UINT WM_GG_TOGGLE_MOUSE_HOOK = WM_APP + 103;

struct QueuedKeyEvent {
  uint32_t vk_code;
  uint32_t scan_code;
  uint8_t is_down;
  uint8_t ctrl;
  uint8_t alt;
  uint8_t shift;
  uint8_t win;
  std::string utf8_char;
};

struct QueuedMouseClick {
  int32_t x;
  int32_t y;
};

struct QueuedPassthroughSync {
  int32_t x;
  int32_t y;
  uint8_t mouse_state;  // 0 = up / none, 1 = move with button held, 2 = button down edge
  bool has_button_down_edge;
  int32_t down_x;
  int32_t down_y;
};

struct HookRuntime {
  std::mutex state_mtx;
  std::condition_variable start_cv;
  std::thread hook_thread;
  std::thread dispatch_thread;
  DWORD hook_thread_id = 0;
  bool started = false;
  bool stop_requested = false;

  HHOOK hhook = nullptr;
  HHOOK mouse_hhook = nullptr;
  std::atomic<bool> active{false};
  std::atomic<bool> menu_kbd_wanted{false};
  std::atomic<bool> game_hotkey_wanted{false};
  std::atomic<bool> game_shield_kbd_wanted{false};
  std::atomic<bool> game_hotkey_latched{false};
  std::atomic<uint8_t> swallow_mode{1};
  std::atomic<bool> mouse_active{false};
  std::atomic<bool> outside_click_wanted{false};
  std::atomic<bool> passthrough_wanted{false};

  std::mutex cb_mtx;
  GgMenuKeyCallback callback = nullptr;
  void* user_data = nullptr;
  GgGameDockHotkeyCallback game_hotkey_callback = nullptr;
  void* game_hotkey_user_data = nullptr;
  GgMenuOutsideClickCallback mouse_callback = nullptr;
  void* mouse_user_data = nullptr;
  std::vector<HWND> exclude_hwnds;

  std::mutex queue_mtx;
  std::condition_variable queue_cv;
  std::deque<QueuedKeyEvent> queue;
  std::deque<QueuedMouseClick> mouse_queue;
  bool has_pending_game_toggle = false;
  bool has_pending_passthrough = false;
  QueuedPassthroughSync pending_passthrough{};

  void shutdown() {
    std::thread h_join;
    std::thread d_join;
    DWORD tid = 0;
    {
      std::lock_guard<std::mutex> lk(state_mtx);
      if (!started) return;
      tid = hook_thread_id;
      started = false;
      h_join = std::move(hook_thread);
      d_join = std::move(dispatch_thread);
    }
    {
      std::lock_guard<std::mutex> qlk(queue_mtx);
      stop_requested = true;
    }
    queue_cv.notify_all();
    if (tid != 0) {
      PostThreadMessageW(tid, WM_GG_QUIT_THREAD, 0, 0);
    }
    if (h_join.joinable()) h_join.join();
    if (d_join.joinable()) d_join.join();
  }

  ~HookRuntime() { shutdown(); }
};

HookRuntime& rt() {
  static HookRuntime instance;
  return instance;
}

bool is_nav_or_menu_vk(DWORD vk) noexcept {
  switch (vk) {
    case VK_UP:
    case VK_DOWN:
    case VK_LEFT:
    case VK_RIGHT:
    case VK_RETURN:
    case VK_ESCAPE:
    case VK_HOME:
    case VK_END:
    case VK_TAB:
    case VK_SPACE:
      return true;
    default:
      return false;
  }
}

bool should_swallow_vk(DWORD vk, uint8_t mode, uint8_t ctrl, uint8_t alt, uint8_t win) noexcept {
  if (mode == 0) return false;
  if (is_nav_or_menu_vk(vk)) return true;
  if (mode >= 2 && !ctrl && !alt && !win) {
    if (vk == VK_BACK || (vk >= 0x30 && vk <= 0x5A) ||
        (vk >= VK_NUMPAD0 && vk <= VK_DIVIDE) || (vk >= VK_OEM_1 && vk <= VK_OEM_8)) {
      return true;
    }
  }
  return false;
}

bool is_non_gameplay_system_vk(DWORD vk) noexcept {
  if (vk >= VK_VOLUME_MUTE && vk <= VK_LAUNCH_APP2) {
    return true;
  }
  switch (vk) {
    case VK_CONTROL:
    case VK_LCONTROL:
    case VK_RCONTROL:
    case VK_MENU:
    case VK_LMENU:
    case VK_RMENU:
    case VK_SHIFT:
    case VK_LSHIFT:
    case VK_RSHIFT:
    case VK_LWIN:
    case VK_RWIN:
    case VK_SNAPSHOT:
    case VK_PRINT:
    case VK_PAUSE:
    case VK_CAPITAL:
    case VK_NUMLOCK:
    case VK_SCROLL:
      return true;
    default:
      return false;
  }
}

std::string translate_vk_utf8(DWORD vk, DWORD scan_code) {
  BYTE kbd_state[256]{};
  if (GetAsyncKeyState(VK_SHIFT) & 0x8000) kbd_state[VK_SHIFT] = 0x80;
  if (GetAsyncKeyState(VK_CONTROL) & 0x8000) kbd_state[VK_CONTROL] = 0x80;
  if (GetAsyncKeyState(VK_MENU) & 0x8000) kbd_state[VK_MENU] = 0x80;

  WCHAR wbuf[8]{};
  HKL layout = GetKeyboardLayout(0);
  const int count = ToUnicodeEx(vk, scan_code, kbd_state, wbuf, 8, 0, layout);
  if (count > 0) {
    return gg::wide_to_utf8(std::wstring_view(wbuf, static_cast<size_t>(count)));
  }
  return {};
}

LRESULT CALLBACK ll_keyboard_proc(int nCode, WPARAM wParam, LPARAM lParam) {
  auto& r = rt();
  if (nCode == HC_ACTION && r.active.load(std::memory_order_acquire)) {
    const auto* kb = reinterpret_cast<const KBDLLHOOKSTRUCT*>(lParam);
    const bool is_down = (wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN);
    const bool is_up = (wParam == WM_KEYUP || wParam == WM_SYSKEYUP);
    // Ignore injected synthetic events (e.g. SendInput shortcuts) so menus never re-enter.
    if (kb && !(kb->flags & LLKHF_INJECTED) && (is_down || is_up)) {
      const uint8_t ctrl = (GetAsyncKeyState(VK_CONTROL) & 0x8000) ? 1 : 0;
      const uint8_t alt = (GetAsyncKeyState(VK_MENU) & 0x8000) ? 1 : 0;
      const uint8_t shift = (GetAsyncKeyState(VK_SHIFT) & 0x8000) ? 1 : 0;
      const uint8_t win =
          ((GetAsyncKeyState(VK_LWIN) & 0x8000) || (GetAsyncKeyState(VK_RWIN) & 0x8000)) ? 1 : 0;

      if (r.game_hotkey_wanted.load(std::memory_order_acquire)) {
        if (kb->vkCode == VK_OEM_6 || kb->scanCode == 0x1B) {
          if (is_down && ctrl && !alt && !shift && !win) {
            if (!r.game_hotkey_latched.exchange(true, std::memory_order_acq_rel)) {
              {
                std::lock_guard<std::mutex> lk(r.queue_mtx);
                r.has_pending_game_toggle = true;
              }
              r.queue_cv.notify_one();
            }
            return 1;
          }
          if (is_up && r.game_hotkey_latched.exchange(false, std::memory_order_acq_rel)) {
            return 1;
          }
        } else if (
            is_up &&
            (kb->vkCode == VK_CONTROL || kb->vkCode == VK_LCONTROL || kb->vkCode == VK_RCONTROL)) {
          r.game_hotkey_latched.store(false, std::memory_order_release);
        }
      }

      if (r.menu_kbd_wanted.load(std::memory_order_acquire)) {
        QueuedKeyEvent ev{};
        ev.vk_code = kb->vkCode;
        ev.scan_code = kb->scanCode;
        ev.is_down = is_down ? 1 : 0;
        ev.ctrl = ctrl;
        ev.alt = alt;
        ev.shift = shift;
        ev.win = win;

        // Never run heavy/blocking work inside LL hook; dispatch asynchronously.
        {
          std::lock_guard<std::mutex> lk(r.queue_mtx);
          r.queue.push_back(ev);
        }
        r.queue_cv.notify_one();

        const uint8_t mode = r.swallow_mode.load(std::memory_order_acquire);
        if (should_swallow_vk(kb->vkCode, mode, ev.ctrl, ev.alt, ev.win)) {
          return 1;
        }
      } else if (
          is_down &&
          !ctrl &&
          !alt &&
          !win &&
          !is_non_gameplay_system_vk(kb->vkCode) &&
          gg::is_game_dock_overlay_keyboard_shield_active()) {
        // Swallow gameplay keydowns while Game Dock overlay shield is active; keyups always pass through
        // so previously held movement keys release cleanly when returning to the game.
        return 1;
      }
    }
  }
  return CallNextHookEx(rt().hhook, nCode, wParam, lParam);
}

LRESULT CALLBACK ll_mouse_proc(int nCode, WPARAM wParam, LPARAM lParam) {
  auto& r = rt();
  if (nCode == HC_ACTION && r.mouse_active.load(std::memory_order_acquire)) {
    const auto* ms = reinterpret_cast<const MSLLHOOKSTRUCT*>(lParam);
    if (ms && !(ms->flags & LLMHF_INJECTED)) {
      const POINT clamped_pt = gg::clamp_point_to_monitors(ms->pt);
      const bool is_down =
          wParam == WM_LBUTTONDOWN ||
          wParam == WM_RBUTTONDOWN ||
          wParam == WM_MBUTTONDOWN ||
          wParam == WM_NCLBUTTONDOWN;
      const bool is_up =
          wParam == WM_LBUTTONUP ||
          wParam == WM_RBUTTONUP ||
          wParam == WM_MBUTTONUP;
      const bool is_wheel = (wParam == WM_MOUSEWHEEL || wParam == WM_MOUSEHWHEEL);
      const bool is_nav =
          wParam == WM_MOUSEMOVE ||
          is_down ||
          is_up ||
          is_wheel;

      if (is_wheel) {
        gg::notify_backdrop_scroll_activity();
      } else if (wParam == WM_MOUSEMOVE || is_down) {
        gg::notify_backdrop_scene_activity();
      }

      if (is_nav && r.passthrough_wanted.load(std::memory_order_acquire)) {
        const bool any_held =
            (((GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0) ||
             ((GetAsyncKeyState(VK_RBUTTON) & 0x8000) != 0) ||
             ((GetAsyncKeyState(VK_MBUTTON) & 0x8000) != 0));
        const uint8_t mouse_state = is_down ? 2 : (is_up ? 0 : (any_held ? 1 : 0));
        if (mouse_state != 0) {
          gg::notify_backdrop_scene_activity();
        }
        if (gg::overlay_peek_needs_passthrough_sync(clamped_pt.x, clamped_pt.y, mouse_state)) {
          {
            std::lock_guard<std::mutex> lk(r.queue_mtx);
            const bool keep_down_edge = r.has_pending_passthrough && r.pending_passthrough.has_button_down_edge;
            const int32_t prev_down_x = r.pending_passthrough.down_x;
            const int32_t prev_down_y = r.pending_passthrough.down_y;
            r.pending_passthrough = QueuedPassthroughSync{
                clamped_pt.x,
                clamped_pt.y,
                is_down ? static_cast<uint8_t>(2) : (keep_down_edge ? static_cast<uint8_t>(2) : mouse_state),
                is_down || keep_down_edge,
                is_down ? clamped_pt.x : prev_down_x,
                is_down ? clamped_pt.y : prev_down_y};
            r.has_pending_passthrough = true;
          }
          r.queue_cv.notify_one();
        }
      }

      if (is_down && r.outside_click_wanted.load(std::memory_order_acquire)) {
        {
          std::lock_guard<std::mutex> lk(r.queue_mtx);
          r.mouse_queue.push_back(QueuedMouseClick{clamped_pt.x, clamped_pt.y});
        }
        r.queue_cv.notify_one();
      }
    }
  }
  return CallNextHookEx(rt().mouse_hhook, nCode, wParam, lParam);
}

void hook_thread_main() {
  auto& r = rt();
  MSG msg{};
  PeekMessageW(&msg, nullptr, WM_USER, WM_USER, PM_NOREMOVE);

  {
    std::lock_guard<std::mutex> lk(r.state_mtx);
    r.hook_thread_id = GetCurrentThreadId();
    r.started = true;
  }
  r.start_cv.notify_all();

  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    if (msg.message == WM_GG_QUIT_THREAD) {
      break;
    }
    if (msg.message == WM_GG_TOGGLE_HOOK) {
      const bool enable =
          r.menu_kbd_wanted.load(std::memory_order_acquire) ||
          r.game_hotkey_wanted.load(std::memory_order_acquire) ||
          r.game_shield_kbd_wanted.load(std::memory_order_acquire);
      if (enable && !r.hhook) {
        r.hhook = SetWindowsHookExW(WH_KEYBOARD_LL, ll_keyboard_proc, GetModuleHandleW(nullptr), 0);
        r.active.store(r.hhook != nullptr, std::memory_order_release);
      } else if (!enable && r.hhook) {
        UnhookWindowsHookEx(r.hhook);
        r.hhook = nullptr;
        r.active.store(false, std::memory_order_release);
      }
      continue;
    }
    if (msg.message == WM_GG_TOGGLE_MOUSE_HOOK) {
      const bool enable =
          r.outside_click_wanted.load(std::memory_order_acquire) ||
          r.passthrough_wanted.load(std::memory_order_acquire);
      if (enable && !r.mouse_hhook) {
        r.mouse_hhook = SetWindowsHookExW(WH_MOUSE_LL, ll_mouse_proc, GetModuleHandleW(nullptr), 0);
        r.mouse_active.store(r.mouse_hhook != nullptr, std::memory_order_release);
      } else if (!enable && r.mouse_hhook) {
        UnhookWindowsHookEx(r.mouse_hhook);
        r.mouse_hhook = nullptr;
        r.mouse_active.store(false, std::memory_order_release);
      }
      continue;
    }
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }

  if (r.hhook) {
    UnhookWindowsHookEx(r.hhook);
    r.hhook = nullptr;
  }
  if (r.mouse_hhook) {
    UnhookWindowsHookEx(r.mouse_hhook);
    r.mouse_hhook = nullptr;
  }
  r.active.store(false, std::memory_order_release);
  r.mouse_active.store(false, std::memory_order_release);
}

void dispatch_thread_main() {
  auto& r = rt();
  while (true) {
    QueuedKeyEvent ev{};
    bool has_key = false;
    QueuedMouseClick mouse_ev{};
    bool has_mouse = false;
    QueuedPassthroughSync pt_ev{};
    bool has_pt = false;
    bool has_game_toggle = false;
    {
      std::unique_lock<std::mutex> lk(r.queue_mtx);
      r.queue_cv.wait(
          lk, [&] {
            return r.stop_requested ||
                   !r.queue.empty() ||
                   !r.mouse_queue.empty() ||
                   r.has_pending_passthrough ||
                   r.has_pending_game_toggle;
          });
      if (r.stop_requested &&
          r.queue.empty() &&
          r.mouse_queue.empty() &&
          !r.has_pending_passthrough &&
          !r.has_pending_game_toggle) {
        break;
      }
      if (r.has_pending_game_toggle) {
        r.has_pending_game_toggle = false;
        has_game_toggle = true;
      } else if (r.has_pending_passthrough) {
        pt_ev = r.pending_passthrough;
        r.has_pending_passthrough = false;
        has_pt = true;
      } else if (!r.queue.empty()) {
        ev = std::move(r.queue.front());
        r.queue.pop_front();
        has_key = true;
      } else if (!r.mouse_queue.empty()) {
        mouse_ev = r.mouse_queue.front();
        r.mouse_queue.pop_front();
        has_mouse = true;
      }
    }

    if (has_game_toggle) {
      GgGameDockHotkeyCallback gcb = nullptr;
      void* gud = nullptr;
      {
        std::lock_guard<std::mutex> lk(r.cb_mtx);
        gcb = r.game_hotkey_callback;
        gud = r.game_hotkey_user_data;
      }
      if (gcb) {
        gcb(gud);
      }
    }

    if (has_pt) {
      gg::notify_overlay_passthrough_sync(
          pt_ev.x,
          pt_ev.y,
          pt_ev.mouse_state,
          pt_ev.down_x,
          pt_ev.down_y);
    }

    if (has_key) {
      if (ev.is_down && !ev.ctrl && !ev.alt && !ev.win) {
        ev.utf8_char = translate_vk_utf8(ev.vk_code, ev.scan_code);
      }

      GgMenuKeyCallback cb = nullptr;
      void* ud = nullptr;
      {
        std::lock_guard<std::mutex> lk(r.cb_mtx);
        cb = r.callback;
        ud = r.user_data;
      }
      if (cb) {
        cb(ev.vk_code, ev.scan_code, ev.is_down, ev.ctrl, ev.alt, ev.shift, ev.win, ev.utf8_char.c_str(), ud);
      }
    }

    if (has_mouse) {
      GgMenuOutsideClickCallback mcb = nullptr;
      void* mud = nullptr;
      bool inside_excluded = false;
      {
        std::lock_guard<std::mutex> lk(r.cb_mtx);
        mcb = r.mouse_callback;
        mud = r.mouse_user_data;
        const POINT pt{mouse_ev.x, mouse_ev.y};
        for (HWND hw : r.exclude_hwnds) {
          if (hw && IsWindow(hw) && IsWindowVisible(hw)) {
            bool tracked = false;
            const bool in_logical = gg::is_point_in_overlay_region(hw, pt, &tracked);
            if (tracked) {
              if (in_logical) {
                inside_excluded = true;
                break;
              }
              continue;
            }
            RECT rc{};
            if (GetWindowRect(hw, &rc) && PtInRect(&rc, pt)) {
              HRGN hrgn = CreateRectRgn(0, 0, 0, 0);
              const int rgn_kind = hrgn ? GetWindowRgn(hw, hrgn) : ERROR;
              const bool in_rgn = (rgn_kind == ERROR)
                                      ? true
                                      : (PtInRegion(hrgn, pt.x - rc.left, pt.y - rc.top) != FALSE);
              if (hrgn) DeleteObject(hrgn);
              if (in_rgn) {
                inside_excluded = true;
                break;
              }
            }
          }
        }
      }
      if (!inside_excluded && mcb) {
        mcb(mouse_ev.x, mouse_ev.y, mud);
      }
    }
  }
}

void ensure_threads_started() {
  auto& r = rt();
  std::unique_lock<std::mutex> lk(r.state_mtx);
  if (r.started) return;
  r.stop_requested = false;
  r.hook_thread = std::thread(hook_thread_main);
  r.dispatch_thread = std::thread(dispatch_thread_main);
  r.start_cv.wait(lk, [&] { return r.started; });
}

void sync_keyboard_hook(bool wait_sync) {
  auto& r = rt();
  const bool need =
      r.menu_kbd_wanted.load(std::memory_order_acquire) ||
      r.game_hotkey_wanted.load(std::memory_order_acquire) ||
      r.game_shield_kbd_wanted.load(std::memory_order_acquire);
  if (!need && !r.started) return;
  if (need) {
    ensure_threads_started();
  }
  DWORD tid = 0;
  {
    std::lock_guard<std::mutex> lk(r.state_mtx);
    if (!r.started) return;
    tid = r.hook_thread_id;
  }
  if (tid != 0) {
    PostThreadMessageW(tid, WM_GG_TOGGLE_HOOK, need ? 1 : 0, 0);
  }
  if (wait_sync) {
    for (int i = 0; i < 40; ++i) {
      if (r.active.load(std::memory_order_acquire) == need) break;
      Sleep(5);
    }
  }
}

void sync_mouse_hook(bool wait_sync) {
  auto& r = rt();
  const bool need =
      r.outside_click_wanted.load(std::memory_order_acquire) ||
      r.passthrough_wanted.load(std::memory_order_acquire);
  if (!need && !r.started) return;
  if (need) {
    ensure_threads_started();
  }
  DWORD tid = 0;
  {
    std::lock_guard<std::mutex> lk(r.state_mtx);
    if (!r.started) return;
    tid = r.hook_thread_id;
  }
  if (tid != 0) {
    PostThreadMessageW(tid, WM_GG_TOGGLE_MOUSE_HOOK, need ? 1 : 0, 0);
  }
  if (wait_sync) {
    for (int i = 0; i < 40; ++i) {
      if (r.mouse_active.load(std::memory_order_acquire) == need) break;
      Sleep(5);
    }
  }
}

}  // namespace

namespace gg {
void shutdown_menu_keyboard_hook() {
  rt().menu_kbd_wanted.store(false, std::memory_order_release);
  rt().game_hotkey_wanted.store(false, std::memory_order_release);
  rt().game_shield_kbd_wanted.store(false, std::memory_order_release);
  rt().game_hotkey_latched.store(false, std::memory_order_release);
  rt().outside_click_wanted.store(false, std::memory_order_release);
  rt().passthrough_wanted.store(false, std::memory_order_release);
  shutdown_overlay_passthrough();
  rt().shutdown();
}

void set_game_keyboard_shield_hook(bool enabled) noexcept {
  try {
    auto& r = rt();
    if (!enabled && !r.started) {
      r.game_shield_kbd_wanted.store(false, std::memory_order_release);
      return;
    }
    r.game_shield_kbd_wanted.store(enabled, std::memory_order_release);
    sync_keyboard_hook(false);
  } catch (...) {
  }
}

void set_game_dock_ll_hotkey_fallback(
    bool enabled,
    GgGameDockHotkeyCallback cb,
    void* user_data) noexcept {
  try {
    auto& r = rt();
    if (!enabled && !r.started) {
      r.game_hotkey_wanted.store(false, std::memory_order_release);
      r.game_hotkey_latched.store(false, std::memory_order_release);
      return;
    }
    if (enabled) {
      ensure_threads_started();
    }
    {
      std::lock_guard<std::mutex> lk(r.cb_mtx);
      r.game_hotkey_callback = enabled ? cb : nullptr;
      r.game_hotkey_user_data = enabled ? user_data : nullptr;
    }
    r.game_hotkey_latched.store(false, std::memory_order_release);
    r.game_hotkey_wanted.store(enabled, std::memory_order_release);
    sync_keyboard_hook(enabled);
  } catch (...) {
  }
}

void set_overlay_passthrough_watch(bool enabled) {
  auto& r = rt();
  const bool prev = r.passthrough_wanted.exchange(enabled, std::memory_order_acq_rel);
  if (prev == enabled && r.mouse_active.load(std::memory_order_acquire) == enabled) {
    return;
  }
  // Avoid waiting on WM_NCDESTROY; enable synchronously on set, disable asynchronously on clear.
  sync_mouse_hook(enabled);
}
}  // namespace gg

extern "C" {

GgResult gg_set_menu_keyboard_hook(
    uint8_t enabled,
    uint8_t swallow_nav_keys,
    GgMenuKeyCallback cb,
    void* user_data) {
  try {
    auto& r = rt();
    if (!enabled && !r.started) {
      r.menu_kbd_wanted.store(false, std::memory_order_release);
      return gg::ok_result();
    }

    if (enabled) {
      ensure_threads_started();
    }
    {
      std::lock_guard<std::mutex> lk(r.cb_mtx);
      r.callback = enabled ? cb : nullptr;
      r.user_data = enabled ? user_data : nullptr;
    }
    r.swallow_mode.store(swallow_nav_keys, std::memory_order_release);
    r.menu_kbd_wanted.store(enabled != 0, std::memory_order_release);

    sync_keyboard_hook(true);
    if (enabled && !r.active.load(std::memory_order_acquire)) {
      return gg::err_result(-1, "SetWindowsHookExW(WH_KEYBOARD_LL) failed to activate");
    }
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_set_menu_keyboard_hook");
  }
}

GgResult gg_set_menu_outside_click_watch(
    uint8_t enabled,
    const intptr_t* exclude_hwnds,
    uint32_t exclude_count,
    GgMenuOutsideClickCallback cb,
    void* user_data) {
  try {
    auto& r = rt();
    if (!enabled && !r.started) {
      r.outside_click_wanted.store(false, std::memory_order_release);
      return gg::ok_result();
    }

    if (enabled) {
      ensure_threads_started();
    }
    {
      std::lock_guard<std::mutex> lk(r.cb_mtx);
      r.mouse_callback = enabled ? cb : nullptr;
      r.mouse_user_data = enabled ? user_data : nullptr;
      r.exclude_hwnds.clear();
      if (enabled && exclude_hwnds && exclude_count > 0) {
        const uint32_t cap = (std::min)(exclude_count, 32u);
        for (uint32_t i = 0; i < cap; ++i) {
          r.exclude_hwnds.push_back(reinterpret_cast<HWND>(exclude_hwnds[i]));
        }
      }
    }

    r.outside_click_wanted.store(enabled != 0, std::memory_order_release);
    sync_mouse_hook(true);
    if (enabled && !r.mouse_active.load(std::memory_order_acquire)) {
      return gg::err_result(-1, "SetWindowsHookExW(WH_MOUSE_LL) failed to activate");
    }
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_set_menu_outside_click_watch");
  }
}

}  // extern "C"
