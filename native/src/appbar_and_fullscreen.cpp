#include "common.hpp"

#include <dwmapi.h>
#include <shellapi.h>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <thread>
#include <tuple>
#include <vector>

namespace {

std::atomic<bool> g_last_is_fullscreen{false};
std::atomic<uintptr_t> g_last_fs_fg_hwnd{0};

constexpr UINT WM_GG_APPBAR_CALLBACK = WM_APP + 200;
constexpr UINT WM_GG_APPBAR_SET = WM_APP + 201;
constexpr UINT WM_GG_APPBAR_REMOVE = WM_APP + 202;
constexpr UINT WM_GG_APPBAR_REMOVE_ALL = WM_APP + 203;

using MonKey = std::tuple<int32_t, int32_t, int32_t, int32_t>;

MonKey mon_key_from_rect(const RECT& r) {
  return std::make_tuple(
      static_cast<int32_t>(r.left),
      static_cast<int32_t>(r.top),
      static_cast<int32_t>(r.right),
      static_cast<int32_t>(r.bottom));
}

struct AppBarEntry {
  uint32_t id = 0;
  HWND hwnd = nullptr;
  UINT edge = ABE_TOP;
  RECT requested{};
  RECT applied{};
  bool spi_fallback = false;
  MonKey fallback_mon{};
};

struct SetAppBarReq {
  uint32_t id;
  UINT edge;
  RECT rc;
  RECT out_rc;
  HRESULT hr_ok;
};

struct AppBarRuntime {
  std::mutex mtx;
  std::condition_variable cv;
  std::thread ui_thread;
  DWORD thread_id = 0;
  bool ready = false;
  bool in_abn_poschanged = false;
  std::map<uint32_t, AppBarEntry> bars;
  std::map<MonKey, RECT> fallback_base_work;
  HWND msg_target = nullptr;

  void shutdown();
  ~AppBarRuntime() { shutdown(); }
};

AppBarRuntime& ab_rt() {
  static AppBarRuntime instance;
  return instance;
}

RECT recompute_spi_work_area(const RECT& base_work, UINT edge, const RECT& req) {
  RECT w = base_work;
  const int req_w = (std::max)(0, static_cast<int>(req.right - req.left));
  const int req_h = (std::max)(0, static_cast<int>(req.bottom - req.top));
  switch (edge) {
    case ABE_TOP:
      w.top = (std::max)(w.top, req.top + req_h);
      break;
    case ABE_BOTTOM:
      w.bottom = (std::min)(w.bottom, req.bottom - req_h);
      break;
    case ABE_LEFT:
      w.left = (std::max)(w.left, req.left + req_w);
      break;
    case ABE_RIGHT:
      w.right = (std::min)(w.right, req.right - req_w);
      break;
    default:
      break;
  }
  return w;
}

void apply_appbar_pos(AppBarEntry& entry) {
  APPBARDATA abd{};
  abd.cbSize = sizeof(abd);
  abd.hWnd = entry.hwnd;
  abd.uEdge = entry.edge;
  abd.rc = entry.requested;

  SHAppBarMessage(ABM_QUERYPOS, &abd);

  const int req_w = entry.requested.right - entry.requested.left;
  const int req_h = entry.requested.bottom - entry.requested.top;
  switch (entry.edge) {
    case ABE_TOP:
      abd.rc.bottom = abd.rc.top + req_h;
      break;
    case ABE_BOTTOM:
      abd.rc.top = abd.rc.bottom - req_h;
      break;
    case ABE_LEFT:
      abd.rc.right = abd.rc.left + req_w;
      break;
    case ABE_RIGHT:
      abd.rc.left = abd.rc.right - req_w;
      break;
    default:
      break;
  }

  SHAppBarMessage(ABM_SETPOS, &abd);
  entry.applied = abd.rc;
  SetWindowPos(
      entry.hwnd,
      nullptr,
      abd.rc.left,
      abd.rc.top,
      1,
      1,
      SWP_NOZORDER | SWP_NOACTIVATE);
}

BOOL CALLBACK notify_setting_change_proc(HWND hwnd, LPARAM) {
  SendNotifyMessageW(hwnd, WM_SETTINGCHANGE, SPI_SETWORKAREA, 0);
  return TRUE;
}

void notify_desktop_workarea_changed() {
  // Notify only top-level windows on the active desktop so isolated desktops do not trigger
  // cross-desktop Explorer tray recalculations that overwrite SPI_SETWORKAREA.
  EnumWindows(notify_setting_change_proc, 0);
}

void remove_non_spi_entry(AppBarEntry& entry) {
  if (!entry.spi_fallback && entry.hwnd) {
    APPBARDATA abd{};
    abd.cbSize = sizeof(abd);
    abd.hWnd = entry.hwnd;
    SHAppBarMessage(ABM_REMOVE, &abd);
    DestroyWindow(entry.hwnd);
    entry.hwnd = nullptr;
  }
}

HRESULT reapply_spi_fallback_monitor_locked(AppBarRuntime& r, const MonKey& key) {
  auto base_it = r.fallback_base_work.find(key);
  if (base_it == r.fallback_base_work.end()) return S_OK;

  RECT combined = base_it->second;
  size_t active_count = 0;
  for (const auto& [id, bar] : r.bars) {
    if (bar.spi_fallback && bar.fallback_mon == key) {
      combined = recompute_spi_work_area(combined, bar.edge, bar.requested);
      ++active_count;
    }
  }

  if (!SystemParametersInfoW(SPI_SETWORKAREA, 0, &combined, 0)) {
    return HRESULT_FROM_WIN32(GetLastError());
  }
  notify_desktop_workarea_changed();

  if (active_count == 0) {
    r.fallback_base_work.erase(base_it);
  }
  return S_OK;
}

void remove_all_bars_locked(AppBarRuntime& r) {
  std::set<MonKey> affected;
  for (auto& [id, entry] : r.bars) {
    if (entry.spi_fallback) {
      affected.insert(entry.fallback_mon);
    } else {
      remove_non_spi_entry(entry);
    }
  }
  r.bars.clear();
  for (const auto& key : affected) {
    reapply_spi_fallback_monitor_locked(r, key);
  }
}

LRESULT CALLBACK appbar_wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  auto& r = ab_rt();
  if (msg == WM_GG_APPBAR_CALLBACK) {
    if (wparam == ABN_POSCHANGED && !r.in_abn_poschanged) {
      r.in_abn_poschanged = true;
      for (auto& [id, entry] : r.bars) {
        if (!entry.spi_fallback && entry.hwnd == hwnd) {
          apply_appbar_pos(entry);
          break;
        }
      }
      r.in_abn_poschanged = false;
    }
    return 0;
  }

  if (hwnd == r.msg_target) {
    switch (msg) {
      case WM_GG_APPBAR_SET: {
        auto* req = reinterpret_cast<SetAppBarReq*>(lparam);
        const bool has_explorer_tray = (FindWindowW(L"Shell_TrayWnd", nullptr) != nullptr);
        auto it = r.bars.find(req->id);

        if (!has_explorer_tray) {
          // Shell mode (no explorer.exe) or isolated desktop: manage work area directly via SPI_SETWORKAREA.
          std::optional<MonKey> prev_spi_mon;
          if (it != r.bars.end()) {
            if (!it->second.spi_fallback) {
              remove_non_spi_entry(it->second);
              r.bars.erase(it);
              it = r.bars.end();
            } else {
              prev_spi_mon = it->second.fallback_mon;
            }
          }

          HMONITOR hmon = MonitorFromRect(&req->rc, MONITOR_DEFAULTTONEAREST);
          MONITORINFO mi{};
          mi.cbSize = sizeof(mi);
          if (!GetMonitorInfoW(hmon, &mi)) {
            req->hr_ok = HRESULT_FROM_WIN32(GetLastError());
            return 0;
          }

          const MonKey key = mon_key_from_rect(mi.rcMonitor);
          if (r.fallback_base_work.find(key) == r.fallback_base_work.end()) {
            r.fallback_base_work.emplace(key, mi.rcWork);
          }

          AppBarEntry entry{};
          entry.id = req->id;
          entry.edge = req->edge;
          entry.requested = req->rc;
          entry.applied = req->rc;
          entry.spi_fallback = true;
          entry.fallback_mon = key;
          r.bars[req->id] = entry;

          if (prev_spi_mon.has_value() && *prev_spi_mon != key) {
            reapply_spi_fallback_monitor_locked(r, *prev_spi_mon);
          }

          const HRESULT apply_hr = reapply_spi_fallback_monitor_locked(r, key);
          if (FAILED(apply_hr)) {
            req->hr_ok = apply_hr;
            return 0;
          }
          req->out_rc = req->rc;
          req->hr_ok = S_OK;
          return 0;
        }

        if (it != r.bars.end() && it->second.spi_fallback) {
          const MonKey old_key = it->second.fallback_mon;
          r.bars.erase(it);
          reapply_spi_fallback_monitor_locked(r, old_key);
          it = r.bars.end();
        }

        if (it == r.bars.end()) {
          HWND bar_hwnd = CreateWindowExW(
              WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
              L"GGShellAppBarHost",
              L"",
              WS_POPUP | WS_VISIBLE,
              req->rc.left,
              req->rc.top,
              1,
              1,
              nullptr,
              nullptr,
              GetModuleHandleW(nullptr),
              nullptr);
          if (!bar_hwnd) {
            req->hr_ok = HRESULT_FROM_WIN32(GetLastError());
            return 0;
          }
          SetLayeredWindowAttributes(bar_hwnd, 0, 0, LWA_ALPHA);

          APPBARDATA abd{};
          abd.cbSize = sizeof(abd);
          abd.hWnd = bar_hwnd;
          abd.uCallbackMessage = WM_GG_APPBAR_CALLBACK;
          if (!SHAppBarMessage(ABM_NEW, &abd)) {
            DestroyWindow(bar_hwnd);
            req->hr_ok = E_FAIL;
            return 0;
          }
          AppBarEntry entry{};
          entry.id = req->id;
          entry.hwnd = bar_hwnd;
          entry.edge = req->edge;
          entry.requested = req->rc;
          r.bars.emplace(req->id, entry);
          it = r.bars.find(req->id);
        } else {
          it->second.edge = req->edge;
          it->second.requested = req->rc;
        }
        apply_appbar_pos(it->second);
        req->out_rc = it->second.applied;
        req->hr_ok = S_OK;
        return 0;
      }
      case WM_GG_APPBAR_REMOVE: {
        const uint32_t id = static_cast<uint32_t>(wparam);
        auto it = r.bars.find(id);
        if (it != r.bars.end()) {
          const bool was_spi = it->second.spi_fallback;
          const MonKey key = it->second.fallback_mon;
          if (!was_spi) {
            remove_non_spi_entry(it->second);
          }
          r.bars.erase(it);
          if (was_spi) {
            reapply_spi_fallback_monitor_locked(r, key);
          }
        }
        return 0;
      }
      case WM_GG_APPBAR_REMOVE_ALL: {
        remove_all_bars_locked(r);
        return 0;
      }
      default:
        break;
    }
  }
  return DefWindowProcW(hwnd, msg, wparam, lparam);
}

void appbar_thread_main() {
  SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = appbar_wnd_proc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGShellAppBarHost";
  RegisterClassExW(&wc);

  HWND target = CreateWindowExW(
      WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGShellAppBarHost",
      L"",
      WS_POPUP,
      0,
      0,
      1,
      1,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);

  {
    std::lock_guard<std::mutex> lk(ab_rt().mtx);
    ab_rt().msg_target = target;
    ab_rt().thread_id = GetCurrentThreadId();
    ab_rt().ready = true;
  }
  ab_rt().cv.notify_all();

  MSG msg{};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }

  remove_all_bars_locked(ab_rt());
  if (target) DestroyWindow(target);
}

void AppBarRuntime::shutdown() {
  std::thread joiner;
  DWORD tid = 0;
  HWND target = nullptr;
  {
    std::lock_guard<std::mutex> lk(mtx);
    if (!ready) return;
    tid = thread_id;
    target = msg_target;
    ready = false;
    msg_target = nullptr;
    joiner = std::move(ui_thread);
  }
  if (target) {
    SendMessageW(target, WM_GG_APPBAR_REMOVE_ALL, 0, 0);
  }
  if (tid != 0) {
    PostThreadMessageW(tid, WM_QUIT, 0, 0);
  }
  if (joiner.joinable()) joiner.join();
}

HWND ensure_appbar_target() {
  auto& r = ab_rt();
  std::unique_lock<std::mutex> lk(r.mtx);
  if (!r.ready) {
    r.ui_thread = std::thread(appbar_thread_main);
    r.cv.wait(lk, [&] { return r.ready; });
  }
  return r.msg_target;
}

bool ends_with_ci(std::wstring_view haystack, std::wstring_view suffix) noexcept {
  if (haystack.size() < suffix.size()) return false;
  const std::wstring_view tail = haystack.substr(haystack.size() - suffix.size());
  return _wcsnicmp(tail.data(), suffix.data(), suffix.size()) == 0;
}

bool is_desktop_or_shell_class(HWND hwnd) {
  WCHAR cls[128]{};
  if (GetClassNameW(hwnd, cls, 128) <= 0) return false;
  return _wcsicmp(cls, L"Progman") == 0 ||
         _wcsicmp(cls, L"WorkerW") == 0 ||
         _wcsicmp(cls, L"Shell_TrayWnd") == 0 ||
         _wcsicmp(cls, L"Shell_SecondaryTrayWnd") == 0 ||
         _wcsicmp(cls, L"Windows.UI.Core.CoreWindow") == 0 ||
         _wcsicmp(cls, L"Shell_InputSwitchTopLevelWindow") == 0 ||
         _wcsicmp(cls, L"TaskListThumbnailWnd") == 0 ||
         _wcsicmp(cls, L"ForegroundStaging") == 0 ||
         _wcsicmp(cls, L"ApplicationManager_DesktopShellWindow") == 0 ||
         _wcsicmp(cls, L"XamlExplorerHostIslandWindow") == 0 ||
         _wcsicmp(cls, L"MultitaskingViewFrame") == 0 ||
         _wcsicmp(cls, L"EdgeUiInputTopWndClass") == 0 ||
         _wcsicmp(cls, L"EdgeUiInputWndClass") == 0 ||
         _wcsicmp(cls, L"DummyDWMListenerWindow") == 0 ||
         _wcsicmp(cls, L"Shell_CharmWindow") == 0;
}

bool is_desktop_layer_window(HWND hwnd) {
  if (!IsWindowVisible(hwnd)) return false;
  WCHAR cls[64]{};
  if (GetClassNameW(hwnd, cls, 64) <= 0) return false;
  if (_wcsicmp(cls, L"Progman") != 0 && _wcsicmp(cls, L"WorkerW") != 0) {
    return false;
  }
  return FindWindowExW(hwnd, nullptr, L"SHELLDLL_DefView", nullptr) != nullptr;
}

bool is_excluded_overlay_process(DWORD pid, HWND hwnd) {
  gg::UniqueHandle proc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
  if (!proc.valid()) return false;
  WCHAR buf[MAX_PATH * 2]{};
  DWORD size = static_cast<DWORD>(std::size(buf));
  if (!QueryFullProcessImageNameW(proc.h, 0, buf, &size) || size == 0) {
    return false;
  }
  const std::wstring_view exe(buf, size);
  static constexpr const wchar_t* kExcluded[] = {
      L"\\searchhost.exe",
      L"\\startmenuexperiencehost.exe",
      L"\\shellexperiencehost.exe",
      L"\\textinputhost.exe",
      L"\\lockapp.exe",
      L"\\screenclippinghost.exe",
      L"\\widgets.exe",
      L"\\nvidia overlay.exe",
      L"\\nvidia share.exe",
      L"\\nvcontainer.exe",
  };
  for (const wchar_t* suffix : kExcluded) {
    if (ends_with_ci(exe, suffix)) return true;
  }
  if (ends_with_ci(exe, L"\\applicationframehost.exe") && GetWindowTextLengthW(hwnd) == 0) {
    return true;
  }
  return false;
}

struct MonBounds {
  HMONITOR hmon = nullptr;
  RECT rcMonitor{};
  RECT rcWork{};
};

struct MonRectCollect {
  std::vector<MonBounds> monitors;
};

BOOL CALLBACK collect_mon_rects(HMONITOR hmon, HDC, LPRECT, LPARAM lparam) {
  auto* ctx = reinterpret_cast<MonRectCollect*>(lparam);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (GetMonitorInfoW(hmon, &mi)) {
    ctx->monitors.push_back(MonBounds{hmon, mi.rcMonitor, mi.rcWork});
  }
  return TRUE;
}

bool is_eligible_coverage_window(HWND hwnd, DWORD self_pid, HMONITOR target_hmon, RECT* out_rc) {
  if (!hwnd || !IsWindow(hwnd) || !IsWindowVisible(hwnd) || IsIconic(hwnd)) {
    return false;
  }
  if (is_desktop_or_shell_class(hwnd)) {
    return false;
  }
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  if (pid == 0 || pid == self_pid) {
    return false;
  }
  const LONG_PTR ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  if (ex & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) {
    return false;
  }
  if ((ex & (WS_EX_LAYERED | WS_EX_TRANSPARENT)) == (WS_EX_LAYERED | WS_EX_TRANSPARENT)) {
    return false;
  }
  if (ex & WS_EX_LAYERED) {
    BYTE alpha = 255;
    DWORD flags = 0;
    if (GetLayeredWindowAttributes(hwnd, nullptr, &alpha, &flags) && (flags & LWA_ALPHA) && alpha == 0) {
      return false;
    }
  }
  DWORD cloaked = 0;
  if (SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked != 0) {
    return false;
  }
  RECT rc{};
  if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &rc, sizeof(rc)))) {
    if (!GetWindowRect(hwnd, &rc)) return false;
  }
  if ((rc.right - rc.left) <= 2 || (rc.bottom - rc.top) <= 2) {
    return false;
  }
  if (target_hmon && MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) != target_hmon) {
    return false;
  }
  if (out_rc) *out_rc = rc;
  return true;
}

void classify_window_coverage(
    HWND hwnd,
    const RECT& rc,
    const MonBounds& target,
    bool* out_fs,
    bool* out_max) {
  *out_fs = false;
  *out_max = false;

  const LONG style = GetWindowLongW(hwnd, GWL_STYLE);
  const bool zoomed = (IsZoomed(hwnd) != FALSE);
  const bool borderless = (style & WS_CAPTION) != WS_CAPTION;
  constexpr int kEdgeTol = 2;
  const bool covers_mon =
      rc.left <= target.rcMonitor.left + kEdgeTol &&
      rc.top <= target.rcMonitor.top + kEdgeTol &&
      rc.right >= target.rcMonitor.right - kEdgeTol &&
      rc.bottom >= target.rcMonitor.bottom - kEdgeTol;
  const bool covers_above_work_top =
      (target.rcWork.top > target.rcMonitor.top + 4) && (rc.top <= target.rcMonitor.top + kEdgeTol);
  bool client_covers_mon = false;
  RECT client_rc{};
  if (!zoomed && covers_mon && GetClientRect(hwnd, &client_rc)) {
    const int cw = client_rc.right - client_rc.left;
    const int ch = client_rc.bottom - client_rc.top;
    const int mw = target.rcMonitor.right - target.rcMonitor.left;
    const int mh = target.rcMonitor.bottom - target.rcMonitor.top;
    client_covers_mon = (cw >= mw - kEdgeTol * 2) && (ch >= mh - kEdgeTol * 2);
  }
  bool is_true_fs = covers_mon && (borderless || covers_above_work_top || client_covers_mon);

  const int work_w = (std::max)(1, static_cast<int>(target.rcWork.right - target.rcWork.left));
  const int work_h = (std::max)(1, static_cast<int>(target.rcWork.bottom - target.rcWork.top));
  const int win_w = static_cast<int>(rc.right - rc.left);
  const int win_h = static_cast<int>(rc.bottom - rc.top);
  const bool fills_work =
      rc.left <= target.rcWork.left + 8 &&
      rc.top <= target.rcWork.top + 8 &&
      rc.right >= target.rcWork.right - 8 &&
      rc.bottom >= target.rcWork.bottom - 8 &&
      win_w >= (work_w * 96) / 100 &&
      win_h >= (work_h * 94) / 100;
  bool is_max = zoomed || fills_work;

  if (is_true_fs || is_max) {
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid != 0 && is_excluded_overlay_process(pid, hwnd)) {
      is_true_fs = false;
      is_max = false;
    }
  }

  *out_fs = is_true_fs;
  *out_max = is_max;
}

struct FsZOrderScan {
  MonBounds target{};
  DWORD self_pid = 0;
  bool saw_first_app_window = false;
  bool found_fullscreen = false;
  bool found_maximized = false;
};

BOOL CALLBACK scan_top_fullscreen_wnd(HWND hwnd, LPARAM lparam) {
  auto* scan = reinterpret_cast<FsZOrderScan*>(lparam);
  if (is_desktop_layer_window(hwnd)) {
    return FALSE;
  }
  RECT rc{};
  if (!is_eligible_coverage_window(hwnd, scan->self_pid, scan->target.hmon, &rc)) {
    return TRUE;
  }
  bool w_fs = false;
  bool w_max = false;
  classify_window_coverage(hwnd, rc, scan->target, &w_fs, &w_max);
  if (!scan->saw_first_app_window && w_fs) {
    scan->found_fullscreen = true;
  }
  scan->saw_first_app_window = true;
  if (w_max) {
    scan->found_maximized = true;
  }
  if (scan->found_maximized && (scan->found_fullscreen || scan->saw_first_app_window)) {
    return FALSE;
  }
  return TRUE;
}

}  // namespace

namespace gg {
void shutdown_appbar_runtime() {
  ab_rt().shutdown();
}

void notify_fullscreen_detection_state(bool is_fullscreen, HWND fg_hwnd) noexcept {
  g_last_is_fullscreen.store(is_fullscreen, std::memory_order_release);
  g_last_fs_fg_hwnd.store(
      (is_fullscreen && fg_hwnd) ? reinterpret_cast<uintptr_t>(fg_hwnd) : 0,
      std::memory_order_release);
}

bool is_last_detected_fullscreen_for_hwnd(HWND fg_hwnd) noexcept {
  if (!fg_hwnd || !g_last_is_fullscreen.load(std::memory_order_acquire)) {
    return false;
  }
  return reinterpret_cast<uintptr_t>(fg_hwnd) == g_last_fs_fg_hwnd.load(std::memory_order_acquire);
}
}  // namespace gg

extern "C" {

GgResult gg_appbar_set(
    uint32_t id,
    uint32_t edge,
    int32_t left,
    int32_t top,
    int32_t right,
    int32_t bottom,
    int32_t* out_left,
    int32_t* out_top,
    int32_t* out_right,
    int32_t* out_bottom) {
  try {
    HWND target = ensure_appbar_target();
    if (!target) return gg::err_result(-1, "AppBar host window creation failed");

    UINT win_edge = ABE_TOP;
    if (edge == 0) win_edge = ABE_LEFT;
    else if (edge == 1) win_edge = ABE_TOP;
    else if (edge == 2) win_edge = ABE_RIGHT;
    else if (edge == 3) win_edge = ABE_BOTTOM;

    SetAppBarReq req{};
    req.id = id;
    req.edge = win_edge;
    req.rc = RECT{left, top, right, bottom};
    req.hr_ok = E_FAIL;

    SendMessageW(target, WM_GG_APPBAR_SET, 0, reinterpret_cast<LPARAM>(&req));
    if (FAILED(req.hr_ok)) {
      return gg::hr_err(req.hr_ok, "SHAppBarMessage(ABM_NEW/ABM_SETPOS) failed");
    }
    if (out_left) *out_left = req.out_rc.left;
    if (out_top) *out_top = req.out_rc.top;
    if (out_right) *out_right = req.out_rc.right;
    if (out_bottom) *out_bottom = req.out_rc.bottom;
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_appbar_set");
  }
}

GgResult gg_appbar_remove(uint32_t id) {
  auto& r = ab_rt();
  if (!r.ready || !r.msg_target) return gg::ok_result();
  SendMessageW(r.msg_target, WM_GG_APPBAR_REMOVE, static_cast<WPARAM>(id), 0);
  return gg::ok_result();
}

GgResult gg_appbar_remove_all(void) {
  auto& r = ab_rt();
  if (!r.ready || !r.msg_target) return gg::ok_result();
  SendMessageW(r.msg_target, WM_GG_APPBAR_REMOVE_ALL, 0, 0);
  return gg::ok_result();
}

GgResult gg_query_fullscreen_state_ex(
    int32_t monitor_index,
    uint8_t* out_is_fullscreen,
    uint8_t* out_is_maximized,
    uint8_t* out_is_d3d_exclusive,
    int32_t* out_quns_code,
    intptr_t* out_fg_hwnd) {
  if (!out_is_fullscreen || !out_is_maximized || !out_is_d3d_exclusive || !out_quns_code || !out_fg_hwnd) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  }

  QUERY_USER_NOTIFICATION_STATE quns = QUNS_ACCEPTS_NOTIFICATIONS;
  SHQueryUserNotificationState(&quns);

  HWND fg = GetForegroundWindow();
  *out_fg_hwnd = reinterpret_cast<intptr_t>(fg);
  *out_quns_code = static_cast<int32_t>(quns);

  const bool d3d_excl = (quns == QUNS_RUNNING_D3D_FULL_SCREEN);
  *out_is_d3d_exclusive = d3d_excl ? 1 : 0;

  bool is_fs = d3d_excl || (quns == QUNS_PRESENTATION_MODE);
  bool is_max = false;
  const DWORD self_pid = GetCurrentProcessId();
  const bool has_real_fg = (fg && IsWindow(fg) && !is_desktop_or_shell_class(fg));

  MonRectCollect col;
  EnumDisplayMonitors(nullptr, nullptr, collect_mon_rects, reinterpret_cast<LPARAM>(&col));
  MonBounds target{};
  bool has_target = false;
  if (monitor_index >= 0 && static_cast<size_t>(monitor_index) < col.monitors.size()) {
    target = col.monitors[static_cast<size_t>(monitor_index)];
    has_target = true;
  } else if (has_real_fg) {
    HMONITOR hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    if (GetMonitorInfoW(hmon, &mi)) {
      target = MonBounds{hmon, mi.rcMonitor, mi.rcWork};
      has_target = true;
    }
  } else if (!col.monitors.empty()) {
    target = col.monitors[0];
    has_target = true;
  }

  if (has_target) {
    RECT fg_rc{};
    if (has_real_fg && is_eligible_coverage_window(fg, self_pid, target.hmon, &fg_rc)) {
      if (quns == QUNS_BUSY) {
        is_fs = true;
      }
      bool fg_fs = false;
      bool fg_max = false;
      classify_window_coverage(fg, fg_rc, target, &fg_fs, &fg_max);
      is_fs = is_fs || fg_fs;
      is_max = is_max || fg_max;
    }

    if (!is_fs || !is_max) {
      FsZOrderScan scan{};
      scan.target = target;
      scan.self_pid = self_pid;
      EnumWindows(scan_top_fullscreen_wnd, reinterpret_cast<LPARAM>(&scan));
      is_fs = is_fs || scan.found_fullscreen;
      is_max = is_max || scan.found_maximized;
    }
  }

  *out_is_fullscreen = is_fs ? 1 : 0;
  *out_is_maximized = is_max ? 1 : 0;
  gg::notify_fullscreen_detection_state(is_fs, fg);
  return gg::ok_result();
}

GgResult gg_query_fullscreen_state(
    int32_t monitor_index,
    uint8_t* out_is_fullscreen,
    uint8_t* out_is_d3d_exclusive,
    int32_t* out_quns_code,
    intptr_t* out_fg_hwnd) {
  uint8_t ignored_max = 0;
  return gg_query_fullscreen_state_ex(
      monitor_index,
      out_is_fullscreen,
      &ignored_max,
      out_is_d3d_exclusive,
      out_quns_code,
      out_fg_hwnd);
}

}  // extern "C"
