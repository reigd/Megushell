#include "common.hpp"

#include <dwmapi.h>
#include <shellapi.h>

#include <algorithm>
#include <condition_variable>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <thread>
#include <tuple>
#include <vector>

namespace {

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

bool is_desktop_or_shell_class(HWND hwnd) {
  WCHAR cls[128]{};
  if (GetClassNameW(hwnd, cls, 128) <= 0) return false;
  return _wcsicmp(cls, L"Progman") == 0 ||
         _wcsicmp(cls, L"WorkerW") == 0 ||
         _wcsicmp(cls, L"Shell_TrayWnd") == 0 ||
         _wcsicmp(cls, L"Shell_SecondaryTrayWnd") == 0;
}

struct MonRectCollect {
  std::vector<RECT> monitors;
};

BOOL CALLBACK collect_mon_rects(HMONITOR hmon, HDC, LPRECT, LPARAM lparam) {
  auto* ctx = reinterpret_cast<MonRectCollect*>(lparam);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (GetMonitorInfoW(hmon, &mi)) {
    ctx->monitors.push_back(mi.rcMonitor);
  }
  return TRUE;
}

struct FsZOrderScan {
  RECT target_mon{};
  DWORD self_pid = 0;
  bool found_fullscreen = false;
};

BOOL CALLBACK scan_top_fullscreen_wnd(HWND hwnd, LPARAM lparam) {
  auto* scan = reinterpret_cast<FsZOrderScan*>(lparam);
  if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || is_desktop_or_shell_class(hwnd)) {
    return TRUE;
  }
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  if (pid == scan->self_pid) return TRUE;
  const LONG_PTR ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  if (ex & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) return TRUE;
  BOOL cloaked = FALSE;
  if (SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked) {
    return TRUE;
  }
  RECT rc{};
  if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &rc, sizeof(rc)))) {
    GetWindowRect(hwnd, &rc);
  }
  RECT inter{};
  if (!IntersectRect(&inter, &rc, &scan->target_mon)) {
    return TRUE;
  }
  const LONG style = GetWindowLongW(hwnd, GWL_STYLE);
  const bool borderless = (style & WS_CAPTION) != WS_CAPTION;
  const bool covers_mon =
      rc.left <= scan->target_mon.left &&
      rc.top <= scan->target_mon.top &&
      rc.right >= scan->target_mon.right &&
      rc.bottom >= scan->target_mon.bottom;
  if (borderless && covers_mon) {
    scan->found_fullscreen = true;
  }
  return FALSE;
}

}  // namespace

namespace gg {
void shutdown_appbar_runtime() {
  ab_rt().shutdown();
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

GgResult gg_query_fullscreen_state(
    int32_t monitor_index,
    uint8_t* out_is_fullscreen,
    uint8_t* out_is_d3d_exclusive,
    int32_t* out_quns_code,
    intptr_t* out_fg_hwnd) {
  if (!out_is_fullscreen || !out_is_d3d_exclusive || !out_quns_code || !out_fg_hwnd) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  }

  QUERY_USER_NOTIFICATION_STATE quns = QUNS_ACCEPTS_NOTIFICATIONS;
  SHQueryUserNotificationState(&quns);

  HWND fg = GetForegroundWindow();
  *out_fg_hwnd = reinterpret_cast<intptr_t>(fg);
  *out_quns_code = static_cast<int32_t>(quns);

  const bool d3d_excl = (quns == QUNS_RUNNING_D3D_FULL_SCREEN);
  *out_is_d3d_exclusive = d3d_excl ? 1 : 0;

  // In isolated desktops or when no window holds foreground, SHQueryUserNotificationState
  // can report QUNS_BUSY with fg == nullptr. Only treat QUNS_BUSY as fullscreen when an
  // active non-shell foreground window intersects the queried monitor.
  bool is_fs = d3d_excl || (quns == QUNS_PRESENTATION_MODE);
  const bool has_real_fg = (fg && IsWindow(fg) && !is_desktop_or_shell_class(fg));

  MonRectCollect col;
  EnumDisplayMonitors(nullptr, nullptr, collect_mon_rects, reinterpret_cast<LPARAM>(&col));
  RECT target_mon{};
  bool has_target = false;
  if (monitor_index >= 0 && static_cast<size_t>(monitor_index) < col.monitors.size()) {
    target_mon = col.monitors[static_cast<size_t>(monitor_index)];
    has_target = true;
  } else if (has_real_fg) {
    HMONITOR hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    if (GetMonitorInfoW(hmon, &mi)) {
      target_mon = mi.rcMonitor;
      has_target = true;
    }
  } else if (!col.monitors.empty()) {
    target_mon = col.monitors[0];
    has_target = true;
  }

  if (has_real_fg && has_target) {
    RECT win_rc{};
    if (FAILED(DwmGetWindowAttribute(fg, DWMWA_EXTENDED_FRAME_BOUNDS, &win_rc, sizeof(win_rc)))) {
      GetWindowRect(fg, &win_rc);
    }
    RECT inter{};
    const bool fg_on_target = IntersectRect(&inter, &win_rc, &target_mon) != FALSE;
    if (quns == QUNS_BUSY && fg_on_target) {
      is_fs = true;
    }
    DWORD fg_pid = 0;
    GetWindowThreadProcessId(fg, &fg_pid);
    if (fg_pid != GetCurrentProcessId()) {
      const LONG style = GetWindowLongW(fg, GWL_STYLE);
      const bool borderless = (style & WS_CAPTION) != WS_CAPTION;
      const bool covers_mon =
          win_rc.left <= target_mon.left &&
          win_rc.top <= target_mon.top &&
          win_rc.right >= target_mon.right &&
          win_rc.bottom >= target_mon.bottom;
      if (covers_mon && borderless) {
        is_fs = true;
      }
    }
  }

  if (!is_fs && has_target) {
    FsZOrderScan scan{};
    scan.target_mon = target_mon;
    scan.self_pid = GetCurrentProcessId();
    EnumWindows(scan_top_fullscreen_wnd, reinterpret_cast<LPARAM>(&scan));
    if (scan.found_fullscreen) {
      is_fs = true;
    }
  }

  *out_is_fullscreen = is_fs ? 1 : 0;
  return gg::ok_result();
}

}  // extern "C"
