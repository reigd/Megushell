#pragma once

#include <windows.h>
#include <objbase.h>
#include <shellcore.h>

#include <cstdio>
#include <cstring>
#include <filesystem>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

namespace gg {

inline GgResult ok_result() noexcept {
  GgResult r{};
  r.code = 0;
  return r;
}

inline GgResult err_result(int32_t code, std::string_view msg) noexcept {
  GgResult r{};
  r.code = code == 0 ? -1 : code;
  const size_t n = (std::min)(msg.size(), sizeof(r.message) - 1);
  if (n > 0) {
    std::memcpy(r.message, msg.data(), n);
  }
  r.message[n] = '\0';
  return r;
}

inline GgResult win32_err(DWORD err, std::string_view prefix) noexcept {
  std::string full(prefix);
  if (err != 0) {
    full += ": ";
    full += std::system_category().message(static_cast<int>(err));
  }
  return err_result(static_cast<int32_t>(err ? err : ERROR_GEN_FAILURE), full);
}

inline GgResult hr_err(HRESULT hr, std::string_view prefix) noexcept {
  char buf[64]{};
  std::snprintf(buf, sizeof(buf), " (HRESULT=0x%08lX)", static_cast<unsigned long>(hr));
  std::string full(prefix);
  full += buf;
  return err_result(static_cast<int32_t>(hr), full);
}

inline std::wstring utf8_to_wide(std::string_view s) {
  if (s.empty()) return {};
  int needed = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  if (needed <= 0) return {};
  std::wstring out(static_cast<size_t>(needed), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), needed);
  return out;
}

inline std::string wide_to_utf8(std::wstring_view s) {
  if (s.empty()) return {};
  int needed = WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return {};
  std::string out(static_cast<size_t>(needed), '\0');
  WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), needed, nullptr, nullptr);
  return out;
}

inline void copy_cstr(char* dst, size_t cap, std::string_view src) noexcept {
  if (!dst || cap == 0) return;
  const size_t n = (std::min)(src.size(), cap - 1);
  if (n > 0) {
    std::memcpy(dst, src.data(), n);
  }
  dst[n] = '\0';
}

inline std::filesystem::path path_from_utf8(std::string_view utf8) {
  std::u8string u8(reinterpret_cast<const char8_t*>(utf8.data()), utf8.size());
  return std::filesystem::path(u8);
}

struct ScopedComInit {
  HRESULT hr = E_FAIL;
  bool should_uninit = false;
  explicit ScopedComInit(DWORD coinit = COINIT_APARTMENTTHREADED) noexcept {
    hr = CoInitializeEx(nullptr, coinit);
    if (SUCCEEDED(hr)) {
      should_uninit = true;
    }
  }
  ~ScopedComInit() {
    if (should_uninit) {
      CoUninitialize();
    }
  }
  ScopedComInit(const ScopedComInit&) = delete;
  ScopedComInit& operator=(const ScopedComInit&) = delete;
};

struct UniqueHandle {
  HANDLE h = nullptr;
  UniqueHandle() = default;
  explicit UniqueHandle(HANDLE handle) noexcept : h(handle) {}
  ~UniqueHandle() {
    if (h && h != INVALID_HANDLE_VALUE) {
      CloseHandle(h);
    }
  }
  UniqueHandle(const UniqueHandle&) = delete;
  UniqueHandle& operator=(const UniqueHandle&) = delete;
  UniqueHandle(UniqueHandle&& other) noexcept : h(other.h) { other.h = nullptr; }
  UniqueHandle& operator=(UniqueHandle&& other) noexcept {
    if (this != &other) {
      if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h);
      h = other.h;
      other.h = nullptr;
    }
    return *this;
  }
  bool valid() const noexcept { return h != nullptr && h != INVALID_HANDLE_VALUE; }
};

void set_overlay_passthrough_watch(bool enabled);
POINT clamp_point_to_monitors(POINT pt) noexcept;
// mouse_state: 0 = no button held / up, 1 = move with button held, 2 = button down edge
void notify_overlay_passthrough_sync(
    int32_t screen_x,
    int32_t screen_y,
    uint8_t mouse_state,
    int32_t down_x,
    int32_t down_y);
bool overlay_peek_needs_passthrough_sync(int32_t screen_x, int32_t screen_y, uint8_t mouse_state) noexcept;
bool is_point_in_overlay_region(HWND hwnd, POINT screen_pt, bool* out_tracked) noexcept;
void clear_overlay_region(HWND hwnd) noexcept;
void shutdown_overlay_passthrough() noexcept;
void collect_overlay_hwnds(std::vector<HWND>& out_hwnds);

void prewarm_backdrop_blur_runtime() noexcept;
void notify_backdrop_scene_activity() noexcept;
void notify_backdrop_scroll_activity() noexcept;
void notify_owner_window_positioned(HWND owner_hwnd, bool visible) noexcept;
void notify_owner_cloaked_state(HWND owner_hwnd, bool cloaked) noexcept;
void destroy_window_backdrop_blur(HWND owner_hwnd) noexcept;
void shutdown_backdrop_blur_runtime() noexcept;
HWND get_backdrop_blur_hwnd(HWND owner_hwnd) noexcept;

struct StripLuminanceSample {
  double overall = 0.5;
  double left = 0.5;
  double right = 0.5;
};

void compute_bgra_strip_zone_luminance(
    const uint8_t* bgra,
    int32_t width,
    int32_t height,
    uint32_t stride,
    int32_t left_zone_width_px,
    int32_t right_zone_width_px,
    StripLuminanceSample& out_sample) noexcept;

bool sample_live_strip_luminance(
    uint32_t monitor_index,
    int32_t left_px,
    int32_t top_px,
    int32_t width_px,
    int32_t height_px,
    int32_t left_zone_width_px,
    int32_t right_zone_width_px,
    StripLuminanceSample& out_sample) noexcept;

void notify_fullscreen_detection_state(bool is_fullscreen, HWND fg_hwnd) noexcept;
bool is_last_detected_fullscreen_for_hwnd(HWND fg_hwnd) noexcept;
bool is_game_dock_overlay_active() noexcept;
bool is_game_dock_overlay_keyboard_shield_active() noexcept;
HWND get_game_shield_hwnd() noexcept;
HWND get_game_overlay_saved_hwnd() noexcept;
void set_game_keyboard_shield_hook(bool enabled) noexcept;
void set_game_dock_ll_hotkey_fallback(
    bool enabled,
    GgGameDockHotkeyCallback cb,
    void* user_data) noexcept;
void shutdown_game_dock_overlay() noexcept;

void query_media_status_internal(
    uint8_t& out_active,
    uint8_t& out_playing,
    std::string& out_title,
    std::string& out_artist,
    std::string& out_app) noexcept;
GgResult media_control_internal(uint32_t action) noexcept;
HKL resolve_foreground_keyboard_layout(HWND* out_focus_hwnd = nullptr) noexcept;

HWND find_explorer_shell_tray_hwnd() noexcept;
void shutdown_tray_monitor() noexcept;
bool is_self_taskbar_created_broadcast() noexcept;

class ScopedYieldShadowTray {
 public:
  ScopedYieldShadowTray() noexcept;
  ~ScopedYieldShadowTray() noexcept;
  ScopedYieldShadowTray(const ScopedYieldShadowTray&) = delete;
  ScopedYieldShadowTray& operator=(const ScopedYieldShadowTray&) = delete;

 private:
  HWND yielded_hwnd_ = nullptr;
  bool locked_ = false;
};

struct ClampedWindowTarget {
  bool should_move = false;
  int32_t x = 0;
  int32_t y = 0;
  int32_t width = 0;
  int32_t height = 0;
};

ClampedWindowTarget compute_clamped_window_rect(
    const RECT& win_rc,
    const RECT& frame_rc,
    const RECT& mon_rc,
    const RECT& work_rc,
    int32_t top_limit,
    bool is_zoomed,
    bool is_resizable) noexcept;
void clamp_window_below_top_appbar(HWND hwnd) noexcept;
void clamp_all_windows_below_top_appbars() noexcept;

std::wstring resolve_canonical_owner_exe(
    std::wstring_view raw_exe,
    std::wstring_view relaunch_cmd);

}  // namespace gg
