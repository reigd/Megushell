#pragma once

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct GgResult {
  int32_t code;
  char message[256];
} GgResult;

typedef struct GgSystemAppearance {
  uint8_t dark_mode;
  uint8_t reduce_transparency;
  uint8_t reduce_motion;
  char accent_hex[16];
} GgSystemAppearance;

typedef struct GgMonitorInfo {
  char device_path[260];
  int32_t left;
  int32_t top;
  int32_t right;
  int32_t bottom;
  int32_t work_left;
  int32_t work_top;
  int32_t work_right;
  int32_t work_bottom;
  uint32_t dpi_x;
  uint32_t dpi_y;
  uint8_t is_primary;
  uint32_t wallpaper_position;
  uint32_t bg_color_rgb;
} GgMonitorInfo;

typedef struct GgRegionRect {
  int32_t x;
  int32_t y;
  int32_t width;
  int32_t height;
  int32_t radius;
} GgRegionRect;

typedef struct GgWindowInfo {
  intptr_t hwnd;
  uint32_t pid;
  char title[260];
  char exe_path[260];
  char aumid[260];
  uint8_t is_minimized;
  uint8_t is_foreground;
  uint8_t is_flashing;
  uint8_t is_uwp;
} GgWindowInfo;

typedef void (*GgMenuKeyCallback)(
    uint32_t vk_code,
    uint32_t scan_code,
    uint8_t is_down,
    uint8_t ctrl,
    uint8_t alt,
    uint8_t shift,
    uint8_t win,
    const char* utf8_char,
    void* user_data);

typedef void (*GgWindowEventCallback)(
    uint32_t event_kind,
    intptr_t hwnd,
    void* user_data);

typedef void (*GgMenuOutsideClickCallback)(
    int32_t screen_x,
    int32_t screen_y,
    void* user_data);

typedef void (*GgGameDockHotkeyCallback)(void* user_data);
typedef void (*GgGameDockOverlayStateCallback)(uint8_t active, void* user_data);

// General & memory management
GgResult gg_core_init(void);
void gg_core_shutdown(void);
void gg_free_buffer(void* ptr);
void gg_free_monitors(GgMonitorInfo* ptr);
void gg_free_windows(GgWindowInfo* ptr);

// S1: System appearance, monitors & GPU-blurred wallpaper / DWM fallback
GgResult gg_get_system_appearance(GgSystemAppearance* out_appearance);
GgResult gg_get_text_scale_factor(float* out_scale);
GgResult gg_get_monitors(GgMonitorInfo** out_monitors, uint32_t* out_count);
GgResult gg_capture_blurred_wallpaper_png(
    uint32_t monitor_index,
    float blur_radius,
    uint8_t** out_png,
    uint32_t* out_len,
    int32_t* out_width,
    int32_t* out_height,
    double* out_elapsed_ms);
GgResult gg_capture_blurred_screen_rect_png(
    int32_t left,
    int32_t top,
    int32_t width,
    int32_t height,
    float blur_radius,
    uint8_t** out_png,
    uint32_t* out_len,
    int32_t* out_width,
    int32_t* out_height,
    double* out_luminance,
    double* out_elapsed_ms);
void gg_dwm_flush_frame(void);
GgResult gg_apply_dwm_backdrop_fallback(intptr_t hwnd, int32_t backdrop_type);
GgResult gg_release_glass_gpu(void);

// S2: Non-activating windows & click-through regions
GgResult gg_make_window_non_activating(intptr_t hwnd, uint8_t hide_from_taskbar);
GgResult gg_set_window_click_through_rects(intptr_t hwnd, const GgRegionRect* rects, uint32_t count);
GgResult gg_clear_window_region(intptr_t hwnd);
GgResult gg_sync_webview_drop_targets(intptr_t hwnd);
GgResult gg_get_window_click_through_bounds(
    intptr_t hwnd,
    int32_t* out_left,
    int32_t* out_top,
    int32_t* out_right,
    int32_t* out_bottom,
    uint8_t* out_is_passthrough);
intptr_t gg_get_foreground_hwnd(void);
GgResult gg_get_window_screen_rect(intptr_t hwnd, int32_t* left, int32_t* top, int32_t* right, int32_t* bottom);
GgResult gg_sync_window_backdrop_blur(
    intptr_t owner_hwnd,
    uint8_t enabled,
    int32_t screen_x,
    int32_t screen_y,
    int32_t width,
    int32_t height,
    int32_t radius_px,
    float blur_sigma_px,
    float saturation);
typedef struct GgBackdropOpenAnim {
  uint8_t spring_enabled;
  float origin_x_norm;
  float origin_y_norm;
  float initial_scale_x;
  float initial_scale_y;
  float initial_offset_y_px;
  float stiffness_x;
  float damping_x;
  float mass_x;
  float stiffness_y;
  float damping_y;
  float mass_y;
  float opacity_duration_sec;
} GgBackdropOpenAnim;

typedef struct GgBackdropCloseAnim {
  uint8_t scale_enabled;
  float origin_x_norm;
  float origin_y_norm;
  float target_scale_x;
  float target_scale_y;
  float target_offset_y_px;
  float duration_sec;
  float opacity_duration_sec;
} GgBackdropCloseAnim;

GgResult gg_sync_window_backdrop_blur_rects(
    intptr_t owner_hwnd,
    uint8_t enabled,
    const GgRegionRect* screen_rects,
    uint32_t rect_count,
    float blur_sigma_px,
    float saturation);
GgResult gg_play_window_backdrop_open_animation(
    intptr_t owner_hwnd,
    const GgBackdropOpenAnim* anim);
GgResult gg_play_window_backdrop_close_animation(
    intptr_t owner_hwnd,
    const GgBackdropCloseAnim* anim);
GgResult gg_get_window_backdrop_blur_state(
    intptr_t owner_hwnd,
    uint8_t* out_active,
    int32_t* out_left,
    int32_t* out_top,
    int32_t* out_width,
    int32_t* out_height,
    float* out_sigma_px);

// S3: Low-level keyboard hook for menus without stealing focus
GgResult gg_set_menu_keyboard_hook(
    uint8_t enabled,
    uint8_t swallow_nav_keys,
    GgMenuKeyCallback cb,
    void* user_data);

// Game Dock overlay hotkey (Ctrl + ]) & input-isolation shield
GgResult gg_set_game_dock_hotkey(
    uint8_t enabled,
    GgGameDockHotkeyCallback cb,
    void* user_data);
GgResult gg_set_game_dock_overlay(
    uint8_t active,
    intptr_t dock_hwnd,
    uint8_t restore_game_focus);
GgResult gg_get_game_dock_overlay_state(
    uint8_t* out_active,
    intptr_t* out_saved_game_hwnd);
GgResult gg_set_game_dock_overlay_state_callback(
    GgGameDockOverlayStateCallback cb,
    void* user_data);

// S4: AppBar work area reservation & fullscreen detection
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
    int32_t* out_bottom);
GgResult gg_appbar_remove(uint32_t id);
GgResult gg_appbar_remove_all(void);
GgResult gg_query_fullscreen_state(
    int32_t monitor_index,
    uint8_t* out_is_fullscreen,
    uint8_t* out_is_d3d_exclusive,
    int32_t* out_quns_code,
    intptr_t* out_fg_hwnd);
GgResult gg_query_fullscreen_state_ex(
    int32_t monitor_index,
    uint8_t* out_is_fullscreen,
    uint8_t* out_is_maximized,
    uint8_t* out_is_d3d_exclusive,
    int32_t* out_quns_code,
    intptr_t* out_fg_hwnd);

// S5: Taskbar hide/restore with state-flag persistence
GgResult gg_taskbar_is_visible(uint8_t* out_visible);
GgResult gg_taskbar_set_hidden(uint8_t hidden, const char* flag_file_utf8);
GgResult gg_taskbar_restore(const char* flag_file_utf8);

// S6: Window tracking & icon extraction
GgResult gg_enumerate_windows(GgWindowInfo** out_windows, uint32_t* out_count);
GgResult gg_start_window_tracker(GgWindowEventCallback cb, void* user_data);
void gg_stop_window_tracker(void);
GgResult gg_activate_window(intptr_t hwnd);
GgResult gg_close_window(intptr_t hwnd);
GgResult gg_extract_icon_png(
    const char* aumid_or_empty,
    const char* exe_path_or_empty,
    int32_t size_px,
    const char* cache_dir_utf8,
    char* out_png_path_utf8,
    uint32_t out_path_cap);

// M2: Dock shell integration
typedef struct GgTaskbarPin {
  char id[64];
  char label[260];
  char exe_path[520];
  char aumid[260];
  char args[520];
} GgTaskbarPin;

typedef struct GgBackgroundApp {
  uint32_t pid;
  char exe_path[520];
  char name[260];
} GgBackgroundApp;

typedef struct GgResolvedDropApp {
  uint8_t is_pinnable_app;
  char id[64];
  char label[260];
  char exe_path[520];
  char aumid[260];
  char args[520];
  char icon_source_path[520];
} GgResolvedDropApp;

uint8_t gg_classify_icon_bgra_full_bleed(const uint8_t* bgra, int32_t width, int32_t height);
GgResult gg_extract_icon_png_with_meta(
    const char* aumid_or_empty,
    const char* exe_path_or_empty,
    int32_t size_px,
    const char* cache_dir_utf8,
    char* out_png_path_utf8,
    uint32_t out_path_cap,
    uint8_t* out_is_full_bleed);

GgResult gg_enumerate_taskbar_pins(GgTaskbarPin** out_pins, uint32_t* out_count);
void gg_free_taskbar_pins(GgTaskbarPin* ptr);
GgResult gg_inspect_drop_path(const char* path_utf8, GgResolvedDropApp* out_app);

GgResult gg_enumerate_background_apps(GgBackgroundApp** out_apps, uint32_t* out_count);
void gg_free_background_apps(GgBackgroundApp* ptr);

GgResult gg_launch_target(
    const char* kind_utf8,
    const char* exe_or_empty,
    const char* aumid_or_empty,
    const char* args_or_empty,
    const char* open_file_or_empty);

GgResult gg_hide_app_windows(const intptr_t* hwnds, uint32_t count);
GgResult gg_terminate_pids(const uint32_t* pids, uint32_t count, uint8_t force);
GgResult gg_show_in_explorer(const char* path_utf8);

GgResult gg_get_open_at_login(const char* app_id_utf8, uint8_t* out_enabled);
GgResult gg_set_open_at_login(
    const char* app_id_utf8,
    const char* exe_or_empty,
    const char* aumid_or_empty,
    const char* args_or_empty,
    uint8_t enabled);

GgResult gg_get_shell_autostart(const char* value_name_utf8, uint8_t* out_enabled);
GgResult gg_set_shell_autostart(
    const char* value_name_utf8,
    const char* exe_utf8,
    const char* args_utf8,
    uint8_t enabled);
GgResult gg_get_current_user_sid(char* out_buf, uint32_t cap);
GgResult gg_get_scheduled_autostart(const char* task_name_utf8, uint8_t* out_enabled);
GgResult gg_set_scheduled_autostart(
    const char* task_name_utf8,
    const char* user_sid_utf8,
    const char* exe_utf8,
    const char* args_utf8,
    uint8_t enabled);
GgResult gg_enable_arso_restart_apps(const char* user_sid_utf8);
GgResult gg_register_app_restart(const char* args_utf8);
void gg_unregister_app_restart(void);
GgResult gg_set_process_startup_priority(uint8_t boost);
GgResult gg_run_elevated_self(const char* args_utf8, uint32_t* out_exit_code);

GgResult gg_position_window(
    intptr_t hwnd,
    int32_t left,
    int32_t top,
    int32_t width,
    int32_t height,
    uint8_t show,
    uint8_t topmost);
GgResult gg_set_window_cloaked(intptr_t hwnd, uint8_t cloaked);
GgResult gg_get_cursor_and_modifiers(int32_t* out_x, int32_t* out_y, uint8_t* out_alt_down);

typedef struct GgRecycleBinState {
  uint8_t has_items;
  uint64_t item_count;
  uint64_t total_size_bytes;
} GgRecycleBinState;

GgResult gg_query_recycle_bin_state(GgRecycleBinState* out_state);
GgResult gg_empty_recycle_bin(void);

// M3: Menu bar, status telemetry, system actions & settings
typedef struct GgSystemStatus {
  uint8_t has_battery;
  uint8_t on_ac_power;
  uint8_t is_charging;
  uint8_t battery_percent;
  int32_t battery_seconds_remaining;
  uint8_t network_kind;  // 0 = offline, 1 = wifi, 2 = ethernet
  uint8_t wifi_signal;
  char network_name[128];
  char ipv4[64];
  float volume_level;
  uint8_t volume_muted;
  char audio_devices_json[1024];
  char username[128];
  uint8_t os_prefers_24h;
  char input_source_code[16];
  char input_source_name[64];
  char input_sources_json[1024];
  uint8_t bluetooth_available;
  uint8_t bluetooth_enabled;
  char bluetooth_devices_json[1024];
  uint8_t brightness_supported;
  uint8_t brightness_percent;
  uint8_t media_active;
  uint8_t media_playing;
  char media_title[160];
  char media_artist[128];
  char media_app[64];
  uint8_t nearby_share_mode;  // 0 = off, 1 = my devices, 2 = everyone nearby
} GgSystemStatus;

typedef struct GgRecentItem {
  char label[260];
  char path[520];
  uint8_t is_app;
  int64_t modified_ms;
} GgRecentItem;

typedef struct GgTopLuminanceZones {
  double overall;
  double left;
  double right;
} GgTopLuminanceZones;

GgResult gg_sample_monitor_top_luminance(
    uint32_t monitor_index,
    int32_t strip_height_px,
    double* out_luminance);
GgResult gg_sample_monitor_top_luminance_zones(
    uint32_t monitor_index,
    int32_t strip_height_px,
    int32_t left_width_px,
    int32_t right_width_px,
    GgTopLuminanceZones* out_zones);
GgResult gg_set_menu_outside_click_watch(
    uint8_t enabled,
    const intptr_t* exclude_hwnds,
    uint32_t exclude_count,
    GgMenuOutsideClickCallback cb,
    void* user_data);
GgResult gg_query_system_status(GgSystemStatus* out_status);
GgResult gg_set_master_volume(float level, uint8_t muted);
GgResult gg_set_default_audio_device(const char* device_id_utf8);
GgResult gg_set_keyboard_layout(intptr_t target_hwnd, uint64_t hkl_value);
GgResult gg_set_display_brightness(uint8_t percent);
GgResult gg_media_control(uint32_t action);
GgResult gg_send_shortcut_to_hwnd(
    intptr_t hwnd,
    uint8_t ctrl,
    uint8_t alt,
    uint8_t shift,
    uint8_t win,
    uint16_t vk_code);
GgResult gg_window_command(intptr_t hwnd, uint32_t cmd);
GgResult gg_enumerate_recent_items(GgRecentItem** out_items, uint32_t* out_count);
GgResult gg_enumerate_open_explorer_folders(
    intptr_t focus_hwnd_raw,
    GgRecentItem** out_items,
    uint32_t* out_count);
void gg_free_recent_items(GgRecentItem* ptr);
GgResult gg_open_system_action(const char* action_utf8, const char* arg_utf8);

// Windows System Tray (Shell_NotifyIcon) mirroring
typedef struct GgTrayIconInfo {
  char id[96];
  intptr_t owner_hwnd;
  uint32_t uid;
  uint32_t pid;
  uint32_t callback_message;
  uint32_t version;
  char tooltip[260];
  char app_name[128];
  char exe_path[520];
  uint8_t* icon_png;
  uint32_t icon_png_len;
} GgTrayIconInfo;

typedef void (*GgTrayChangedCallback)(uint64_t generation, void* user_data);

GgResult gg_start_tray_monitor(GgTrayChangedCallback cb, void* user_data);
void gg_stop_tray_monitor(void);
GgResult gg_enumerate_tray_icons(GgTrayIconInfo** out_icons, uint32_t* out_count);
void gg_free_tray_icons(GgTrayIconInfo* icons, uint32_t count);
GgResult gg_tray_icon_interact(
    const char* id_utf8,
    uint32_t action,  // 0 = left, 1 = double-left, 2 = right, 3 = middle
    int32_t screen_x,
    int32_t screen_y,
    int32_t rect_left,
    int32_t rect_top,
    int32_t rect_right,
    int32_t rect_bottom);
GgResult gg_tray_refresh_icons(void);

#ifdef __cplusplus
}
#endif
