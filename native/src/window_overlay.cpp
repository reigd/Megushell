#include "common.hpp"

#include <commctrl.h>
#include <dwmapi.h>
#include <ole2.h>

#include <algorithm>
#include <cstring>
#include <mutex>
#include <unordered_map>
#include <vector>

namespace {

constexpr UINT_PTR kNoActivateSubclassId = 0x47475332;  // "GGS2"

struct OverlayRegionEntry {
  std::vector<GgRegionRect> rects;
  LONG_PTR base_ex_style = 0;
  bool has_base_ex = false;
  bool passthrough_active = false;
  bool full_window_interactive = false;
  bool internal_drag_active = false;
};

struct OverlaySyncUpdate {
  HWND hwnd = nullptr;
  LONG_PTR base_ex_style = 0;
  bool passthrough = false;
};

struct OverlayStore {
  std::mutex mtx;
  std::unordered_map<HWND, OverlayRegionEntry> entries;
  std::vector<HWND> non_activating_hwnds;
};

OverlayStore& overlay_store() {
  static OverlayStore instance;
  return instance;
}

bool point_in_rounded_rect(int32_t px, int32_t py, const GgRegionRect& r) noexcept {
  if (r.width <= 0 || r.height <= 0) return false;
  if (px < r.x || px >= r.x + r.width || py < r.y || py >= r.y + r.height) return false;
  const int32_t max_r = (std::min)(r.width, r.height) / 2;
  const int32_t rad = (std::min)(r.radius, max_r);
  if (rad <= 0) return true;

  const int32_t left_in = r.x + rad;
  const int32_t right_in = r.x + r.width - rad;
  const int32_t top_in = r.y + rad;
  const int32_t bot_in = r.y + r.height - rad;

  int32_t cx = px;
  int32_t cy = py;
  if (px < left_in && py < top_in) {
    cx = left_in;
    cy = top_in;
  } else if (px >= right_in && py < top_in) {
    cx = right_in - 1;
    cy = top_in;
  } else if (px < left_in && py >= bot_in) {
    cx = left_in;
    cy = bot_in - 1;
  } else if (px >= right_in && py >= bot_in) {
    cx = right_in - 1;
    cy = bot_in - 1;
  } else {
    return true;
  }

  const int64_t dx = static_cast<int64_t>(px) - static_cast<int64_t>(cx);
  const int64_t dy = static_cast<int64_t>(py) - static_cast<int64_t>(cy);
  return (dx * dx + dy * dy) <= static_cast<int64_t>(rad) * static_cast<int64_t>(rad);
}

bool is_full_window_interactive(HWND hwnd, const std::vector<GgRegionRect>& rects) noexcept {
  if (rects.empty() || !hwnd || !IsWindow(hwnd)) return false;
  RECT rc{};
  if (!GetWindowRect(hwnd, &rc)) return false;
  const int32_t win_w = static_cast<int32_t>(rc.right - rc.left);
  const int32_t win_h = static_cast<int32_t>(rc.bottom - rc.top);
  if (win_w <= 0 || win_h <= 0) return false;
  for (const auto& r : rects) {
    if (r.radius <= 0 && r.x <= 0 && r.y <= 0 && r.x + r.width >= win_w && r.y + r.height >= win_h) {
      return true;
    }
  }
  return false;
}

bool point_in_entry_screen(HWND hwnd, const OverlayRegionEntry& entry, POINT screen_pt) noexcept {
  if (entry.rects.empty()) return false;
  screen_pt = gg::clamp_point_to_monitors(screen_pt);
  RECT rc{};
  if (!GetWindowRect(hwnd, &rc)) return false;
  if (!PtInRect(&rc, screen_pt)) return false;
  const int32_t rx = static_cast<int32_t>(screen_pt.x - rc.left);
  const int32_t ry = static_cast<int32_t>(screen_pt.y - rc.top);
  for (const auto& r : entry.rects) {
    if (point_in_rounded_rect(rx, ry, r)) return true;
  }
  return false;
}

void apply_passthrough_style(HWND hwnd, LONG_PTR base_ex_style, bool passthrough) noexcept {
  if (!IsWindow(hwnd)) return;
  const LONG_PTR cur_ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  LONG_PTR next_ex = cur_ex;
  if (passthrough) {
    next_ex |= (WS_EX_TRANSPARENT | WS_EX_LAYERED);
  } else {
    next_ex &= ~WS_EX_TRANSPARENT;
    if ((base_ex_style & WS_EX_LAYERED) == 0) {
      next_ex &= ~WS_EX_LAYERED;
    }
  }
  if (next_ex != cur_ex) {
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
    const bool same_thread = (GetWindowThreadProcessId(hwnd, nullptr) == GetCurrentThreadId());
    UINT flags = SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE | SWP_FRAMECHANGED | SWP_NOACTIVATE;
    if (!same_thread) {
      // Never block a background dispatcher/worker thread if the UI thread is temporarily busy.
      flags |= SWP_ASYNCWINDOWPOS;
    }
    SetWindowPos(hwnd, nullptr, 0, 0, 0, 0, flags);
  }
}

void prune_dead_entries_locked(OverlayStore& s) noexcept {
  for (auto it = s.entries.begin(); it != s.entries.end();) {
    if (!IsWindow(it->first)) {
      it = s.entries.erase(it);
    } else {
      ++it;
    }
  }
}

LRESULT CALLBACK no_activate_subclass_proc(
    HWND hwnd,
    UINT msg,
    WPARAM wparam,
    LPARAM lparam,
    UINT_PTR uIdSubclass,
    DWORD_PTR) {
  switch (msg) {
    case WM_MOUSEACTIVATE:
      return MA_NOACTIVATE;
    case WM_NCACTIVATE:
      if (wparam != FALSE) {
        return 0;
      }
      break;
    case WM_NCHITTEST: {
      const LRESULT hit = DefSubclassProc(hwnd, msg, wparam, lparam);
      switch (hit) {
        case HTLEFT:
        case HTRIGHT:
        case HTTOP:
        case HTTOPLEFT:
        case HTTOPRIGHT:
        case HTBOTTOM:
        case HTBOTTOMLEFT:
        case HTBOTTOMRIGHT:
        case HTBORDER:
          return HTCLIENT;
        default:
          return hit;
      }
    }
    case WM_SYSCOMMAND: {
      const WPARAM cmd = wparam & 0xFFF0;
      if (cmd == SC_SIZE || cmd == SC_MOVE || cmd == SC_MAXIMIZE || cmd == SC_MINIMIZE) {
        return 0;
      }
      break;
    }
    case WM_PARENTNOTIFY: {
      if (LOWORD(wparam) == WM_CREATE) {
        HWND child = reinterpret_cast<HWND>(lparam);
        if (IsWindow(child)) {
          SetWindowSubclass(child, no_activate_subclass_proc, kNoActivateSubclassId, 0);
        }
      }
      break;
    }
    case WM_NCDESTROY:
      gg::destroy_window_backdrop_blur(hwnd);
      gg::clear_overlay_region(hwnd);
      RemoveWindowSubclass(hwnd, no_activate_subclass_proc, uIdSubclass);
      break;
    default:
      break;
  }
  return DefSubclassProc(hwnd, msg, wparam, lparam);
}

BOOL CALLBACK subclass_child_proc(HWND child, LPARAM) {
  SetWindowSubclass(child, no_activate_subclass_proc, kNoActivateSubclassId, 0);
  return TRUE;
}

}  // namespace

namespace gg {

POINT clamp_point_to_monitors(POINT pt) noexcept {
  if (MonitorFromPoint(pt, MONITOR_DEFAULTTONULL) != nullptr) {
    return pt;
  }
  HMONITOR hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (!hmon || !GetMonitorInfoW(hmon, &mi)) {
    return pt;
  }
  const LONG max_x = (std::max)(mi.rcMonitor.left, mi.rcMonitor.right - 1);
  const LONG max_y = (std::max)(mi.rcMonitor.top, mi.rcMonitor.bottom - 1);
  pt.x = (std::max)(mi.rcMonitor.left, (std::min)(pt.x, max_x));
  pt.y = (std::max)(mi.rcMonitor.top, (std::min)(pt.y, max_y));
  return pt;
}

bool overlay_peek_needs_passthrough_sync(int32_t screen_x, int32_t screen_y, uint8_t mouse_state) noexcept {
  auto& s = overlay_store();
  std::unique_lock<std::mutex> lk(s.mtx, std::try_to_lock);
  if (!lk.owns_lock() || s.entries.empty()) return false;
  if (mouse_state == 2) {
    return true;
  }
  const POINT pt{screen_x, screen_y};
  for (const auto& [hw, entry] : s.entries) {
    if (!hw || !IsWindow(hw) || !IsWindowVisible(hw)) continue;
    if (mouse_state == 0 && entry.internal_drag_active) {
      return true;
    }
    if (mouse_state == 1 && entry.internal_drag_active && !entry.passthrough_active) {
      continue;  // Keep capture intact during internal Dock drag-out or slider drag.
    }
    const bool desired = entry.full_window_interactive ? false : !point_in_entry_screen(hw, entry, pt);
    if (desired != entry.passthrough_active) {
      return true;
    }
  }
  return false;
}

void notify_overlay_passthrough_sync(
    int32_t screen_x,
    int32_t screen_y,
    uint8_t mouse_state,
    int32_t down_x,
    int32_t down_y) {
  notify_backdrop_scene_activity();
  std::vector<OverlaySyncUpdate> updates;
  {
    auto& s = overlay_store();
    std::lock_guard<std::mutex> lk(s.mtx);
    prune_dead_entries_locked(s);
    const POINT pt{screen_x, screen_y};
    const POINT down_pt{down_x, down_y};
    for (auto& [hw, entry] : s.entries) {
      if (!IsWindowVisible(hw)) continue;
      if (mouse_state == 2) {
        entry.internal_drag_active =
            !entry.full_window_interactive && point_in_entry_screen(hw, entry, down_pt);
      } else if (mouse_state == 0) {
        entry.internal_drag_active = false;
      }

      if (mouse_state != 0 && entry.internal_drag_active && !entry.passthrough_active) {
        continue;
      }
      const bool desired = entry.full_window_interactive ? false : !point_in_entry_screen(hw, entry, pt);
      if (desired != entry.passthrough_active) {
        entry.passthrough_active = desired;
        updates.push_back(OverlaySyncUpdate{hw, entry.base_ex_style, desired});
      }
    }
  }
  for (const auto& u : updates) {
    apply_passthrough_style(u.hwnd, u.base_ex_style, u.passthrough);
  }
}

bool is_point_in_overlay_region(HWND hwnd, POINT screen_pt, bool* out_tracked) noexcept {
  if (out_tracked) *out_tracked = false;
  if (!hwnd || !IsWindow(hwnd)) return false;
  auto& s = overlay_store();
  std::lock_guard<std::mutex> lk(s.mtx);
  auto it = s.entries.find(hwnd);
  if (it == s.entries.end()) return false;
  if (out_tracked) *out_tracked = true;
  return point_in_entry_screen(hwnd, it->second, screen_pt);
}

void clear_overlay_region(HWND hwnd) noexcept {
  if (!hwnd) return;
  bool was_tracked = false;
  LONG_PTR base_ex = 0;
  bool should_stop_watch = false;
  {
    auto& s = overlay_store();
    std::lock_guard<std::mutex> lk(s.mtx);
    auto it = s.entries.find(hwnd);
    if (it != s.entries.end()) {
      was_tracked = true;
      base_ex = it->second.base_ex_style;
      s.entries.erase(it);
      should_stop_watch = s.entries.empty();
    }
  }
  if (was_tracked && IsWindow(hwnd)) {
    apply_passthrough_style(hwnd, base_ex, false);
  }
  if (should_stop_watch) {
    set_overlay_passthrough_watch(false);
  }
}

void shutdown_overlay_passthrough() noexcept {
  std::vector<OverlaySyncUpdate> restore_list;
  {
    auto& s = overlay_store();
    std::lock_guard<std::mutex> lk(s.mtx);
    for (const auto& [hw, entry] : s.entries) {
      if (IsWindow(hw) && entry.passthrough_active) {
        restore_list.push_back(OverlaySyncUpdate{hw, entry.base_ex_style, false});
      }
    }
    s.entries.clear();
  }
  for (const auto& u : restore_list) {
    apply_passthrough_style(u.hwnd, u.base_ex_style, false);
  }
}

void collect_overlay_hwnds(std::vector<HWND>& out_hwnds) {
  auto& s = overlay_store();
  std::lock_guard<std::mutex> lk(s.mtx);
  for (const auto& [hw, _] : s.entries) {
    if (hw && IsWindow(hw)) {
      out_hwnds.push_back(hw);
    }
  }
  s.non_activating_hwnds.erase(
      std::remove_if(
          s.non_activating_hwnds.begin(),
          s.non_activating_hwnds.end(),
          [](HWND hw) { return !hw || !IsWindow(hw); }),
      s.non_activating_hwnds.end());
  for (HWND hw : s.non_activating_hwnds) {
    out_hwnds.push_back(hw);
  }
  std::sort(out_hwnds.begin(), out_hwnds.end());
  out_hwnds.erase(std::unique(out_hwnds.begin(), out_hwnds.end()), out_hwnds.end());
}

}  // namespace gg

extern "C" {

GgResult gg_make_window_non_activating(intptr_t hwnd_raw, uint8_t hide_from_taskbar) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");

  {
    auto& s = overlay_store();
    std::lock_guard<std::mutex> lk(s.mtx);
    s.non_activating_hwnds.erase(
        std::remove_if(
            s.non_activating_hwnds.begin(),
            s.non_activating_hwnds.end(),
            [](HWND hw) { return !hw || !IsWindow(hw); }),
        s.non_activating_hwnds.end());
    if (std::find(s.non_activating_hwnds.begin(), s.non_activating_hwnds.end(), hwnd) ==
        s.non_activating_hwnds.end()) {
      s.non_activating_hwnds.push_back(hwnd);
    }
  }

  LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
  style &= ~(WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX);
  SetWindowLongPtrW(hwnd, GWL_STYLE, style);

  LONG_PTR ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  ex_style |= WS_EX_NOACTIVATE;
  if (hide_from_taskbar) {
    ex_style |= WS_EX_TOOLWINDOW;
    ex_style &= ~WS_EX_APPWINDOW;
  }
  SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);

  // Prevent Windows 11 DWM rounded corner/border artifacts on transparent overlay windows.
  DWM_WINDOW_CORNER_PREFERENCE corner = DWMWCP_DONOTROUND;
  DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof(corner));

  SetWindowSubclass(hwnd, no_activate_subclass_proc, kNoActivateSubclassId, 0);
  EnumChildWindows(hwnd, subclass_child_proc, 0);

  SetWindowPos(
      hwnd,
      nullptr,
      0,
      0,
      0,
      0,
      SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);

  return gg::ok_result();
}

GgResult gg_set_window_click_through_rects(intptr_t hwnd_raw, const GgRegionRect* rects, uint32_t count) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");

  // Clear any legacy Win32 SetWindowRgn so DirectComposition renders unclipped
  // anti-aliased corners and full outer CSS drop shadows.
  RECT existing_rgn_box{};
  if (GetWindowRgnBox(hwnd, &existing_rgn_box) != ERROR) {
    SetWindowRgn(hwnd, nullptr, TRUE);
  }

  std::vector<GgRegionRect> normalized;
  if (rects && count > 0) {
    normalized.reserve(count);
    for (uint32_t i = 0; i < count; ++i) {
      const auto& r = rects[i];
      if (r.width > 0 && r.height > 0) {
        normalized.push_back(r);
      }
    }
  }

  POINT cur{};
  const bool have_cursor = GetCursorPos(&cur) != FALSE;
  const bool mouse_down =
      ((GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0) ||
      ((GetAsyncKeyState(VK_RBUTTON) & 0x8000) != 0) ||
      ((GetAsyncKeyState(VK_MBUTTON) & 0x8000) != 0);

  LONG_PTR base_ex = 0;
  bool should_apply = false;
  bool desired_passthrough = false;
  bool any_entries = false;
  {
    auto& s = overlay_store();
    std::lock_guard<std::mutex> lk(s.mtx);
    prune_dead_entries_locked(s);
    auto& entry = s.entries[hwnd];
    if (!entry.has_base_ex) {
      entry.base_ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
      entry.has_base_ex = true;
    }
    entry.rects = std::move(normalized);
    entry.full_window_interactive = is_full_window_interactive(hwnd, entry.rects);
    base_ex = entry.base_ex_style;

    if (entry.full_window_interactive) {
      desired_passthrough = false;
      if (entry.passthrough_active) {
        entry.passthrough_active = false;
        should_apply = true;
      }
    } else if (have_cursor) {
      const bool inside = point_in_entry_screen(hwnd, entry, cur);
      if (entry.rects.empty() || !(mouse_down && !entry.passthrough_active)) {
        if (entry.rects.empty()) {
          entry.internal_drag_active = false;
        }
        desired_passthrough = !inside;
        if (desired_passthrough != entry.passthrough_active) {
          entry.passthrough_active = desired_passthrough;
          should_apply = true;
        }
      }
    }
    any_entries = !s.entries.empty();
  }

  if (should_apply) {
    apply_passthrough_style(hwnd, base_ex, desired_passthrough);
  }
  gg::set_overlay_passthrough_watch(any_entries);
  return gg::ok_result();
}

GgResult gg_clear_window_region(intptr_t hwnd_raw) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");
  gg::clear_overlay_region(hwnd);
  RECT existing_rgn_box{};
  if (GetWindowRgnBox(hwnd, &existing_rgn_box) != ERROR) {
    SetWindowRgn(hwnd, nullptr, TRUE);
  }
  return gg::ok_result();
}

GgResult gg_sync_webview_drop_targets(intptr_t hwnd_raw) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");

  // Pass 1: find Wry's IDropTarget registered on WebView2's Chrome_WidgetWin_0 host.
  IDropTarget* wry_target = nullptr;
  EnumChildWindows(
      hwnd,
      [](HWND child, LPARAM lp) -> BOOL {
        wchar_t cls[128]{};
        if (GetClassNameW(child, cls, static_cast<int>(std::size(cls))) <= 0) return TRUE;
        if (std::wcscmp(cls, L"Chrome_WidgetWin_0") == 0) {
          HANDLE prop = GetPropW(child, L"OleDropTargetInterface");
          if (prop) {
            *reinterpret_cast<IDropTarget**>(lp) = reinterpret_cast<IDropTarget*>(prop);
            return FALSE;
          }
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&wry_target));

  if (!wry_target) {
    return gg::ok_result();
  }

  // Pass 2: mirror Wry's IDropTarget onto Chrome_WidgetWin_1 and Chrome_RenderWidgetHostHWND
  // when WebView2 created them without an OLE drop target (e.g. offscreen/hidden startup).
  EnumChildWindows(
      hwnd,
      [](HWND child, LPARAM lp) -> BOOL {
        wchar_t cls[128]{};
        if (GetClassNameW(child, cls, static_cast<int>(std::size(cls))) <= 0) return TRUE;
        if (std::wcscmp(cls, L"Chrome_WidgetWin_1") == 0 ||
            std::wcscmp(cls, L"Chrome_RenderWidgetHostHWND") == 0) {
          if (GetPropW(child, L"OleDropTargetInterface") == nullptr) {
            RevokeDragDrop(child);
            RegisterDragDrop(child, reinterpret_cast<IDropTarget*>(lp));
          }
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(wry_target));

  return gg::ok_result();
}

GgResult gg_get_window_click_through_bounds(
    intptr_t hwnd_raw,
    int32_t* out_left,
    int32_t* out_top,
    int32_t* out_right,
    int32_t* out_bottom,
    uint8_t* out_is_passthrough) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");
  if (!out_left || !out_top || !out_right || !out_bottom || !out_is_passthrough) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  }

  *out_left = 0;
  *out_top = 0;
  *out_right = 0;
  *out_bottom = 0;
  *out_is_passthrough = 0;

  auto& s = overlay_store();
  std::lock_guard<std::mutex> lk(s.mtx);
  auto it = s.entries.find(hwnd);
  if (it == s.entries.end()) {
    return gg::err_result(ERROR_NOT_FOUND, "window click-through region not set");
  }

  const auto& entry = it->second;
  *out_is_passthrough = entry.passthrough_active ? 1 : 0;
  bool first = true;
  for (const auto& r : entry.rects) {
    if (r.width <= 0 || r.height <= 0) continue;
    const int32_t r_right = r.x + r.width;
    const int32_t r_bot = r.y + r.height;
    if (first) {
      *out_left = r.x;
      *out_top = r.y;
      *out_right = r_right;
      *out_bottom = r_bot;
      first = false;
    } else {
      *out_left = (std::min)(*out_left, r.x);
      *out_top = (std::min)(*out_top, r.y);
      *out_right = (std::max)(*out_right, r_right);
      *out_bottom = (std::max)(*out_bottom, r_bot);
    }
  }
  return gg::ok_result();
}

intptr_t gg_get_foreground_hwnd(void) {
  return reinterpret_cast<intptr_t>(GetForegroundWindow());
}

GgResult gg_get_window_screen_rect(intptr_t hwnd_raw, int32_t* left, int32_t* top, int32_t* right, int32_t* bottom) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");
  if (!left || !top || !right || !bottom) return gg::err_result(ERROR_INVALID_PARAMETER, "null out rect");
  RECT rc{};
  if (!GetWindowRect(hwnd, &rc)) return gg::win32_err(GetLastError(), "GetWindowRect failed");
  *left = rc.left;
  *top = rc.top;
  *right = rc.right;
  *bottom = rc.bottom;
  return gg::ok_result();
}

GgResult gg_set_window_cloaked(intptr_t hwnd_raw, uint8_t cloaked) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");
  BOOL val = cloaked ? TRUE : FALSE;
  const HRESULT hr = DwmSetWindowAttribute(hwnd, DWMWA_CLOAK, &val, sizeof(val));
  if (FAILED(hr)) {
    return gg::hr_err(hr, "DwmSetWindowAttribute(DWMWA_CLOAK) failed");
  }
  gg::notify_owner_cloaked_state(hwnd, cloaked != 0);
  return gg::ok_result();
}

}  // extern "C"
