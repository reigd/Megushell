use crate::error::{AppError, AppResult};
use std::ffi::{c_char, c_void, CStr, CString};
use std::path::Path;

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgResult {
    pub code: i32,
    pub message: [c_char; 256],
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgSystemAppearance {
    pub dark_mode: u8,
    pub reduce_transparency: u8,
    pub reduce_motion: u8,
    pub accent_hex: [c_char; 16],
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgMonitorInfo {
    pub device_path: [c_char; 260],
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub work_left: i32,
    pub work_top: i32,
    pub work_right: i32,
    pub work_bottom: i32,
    pub dpi_x: u32,
    pub dpi_y: u32,
    pub is_primary: u8,
    pub wallpaper_position: u32,
    pub bg_color_rgb: u32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgRegionRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub radius: i32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgBackdropOpenAnim {
    pub spring_enabled: u8,
    pub origin_x_norm: f32,
    pub origin_y_norm: f32,
    pub initial_scale_x: f32,
    pub initial_scale_y: f32,
    pub initial_offset_y_px: f32,
    pub stiffness_x: f32,
    pub damping_x: f32,
    pub mass_x: f32,
    pub stiffness_y: f32,
    pub damping_y: f32,
    pub mass_y: f32,
    pub opacity_duration_sec: f32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgBackdropCloseAnim {
    pub scale_enabled: u8,
    pub origin_x_norm: f32,
    pub origin_y_norm: f32,
    pub target_scale_x: f32,
    pub target_scale_y: f32,
    pub target_offset_y_px: f32,
    pub duration_sec: f32,
    pub opacity_duration_sec: f32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgWindowInfo {
    pub hwnd: isize,
    pub pid: u32,
    pub title: [c_char; 260],
    pub exe_path: [c_char; 260],
    pub aumid: [c_char; 260],
    pub is_minimized: u8,
    pub is_foreground: u8,
    pub is_flashing: u8,
    pub is_uwp: u8,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgTaskbarPin {
    pub id: [c_char; 64],
    pub label: [c_char; 260],
    pub exe_path: [c_char; 520],
    pub aumid: [c_char; 260],
    pub args: [c_char; 520],
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgBackgroundApp {
    pub pid: u32,
    pub exe_path: [c_char; 520],
    pub name: [c_char; 260],
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgResolvedDropApp {
    pub is_pinnable_app: u8,
    pub id: [c_char; 64],
    pub label: [c_char; 260],
    pub exe_path: [c_char; 520],
    pub aumid: [c_char; 260],
    pub args: [c_char; 520],
    pub icon_source_path: [c_char; 520],
}

#[repr(C)]
#[derive(Debug, Default, Copy, Clone)]
pub struct GgRecycleBinState {
    pub has_items: u8,
    pub item_count: u64,
    pub total_size_bytes: u64,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgSystemStatus {
    pub has_battery: u8,
    pub on_ac_power: u8,
    pub is_charging: u8,
    pub battery_percent: u8,
    pub battery_seconds_remaining: i32,
    pub network_kind: u8,
    pub wifi_signal: u8,
    pub network_name: [c_char; 128],
    pub ipv4: [c_char; 64],
    pub volume_level: f32,
    pub volume_muted: u8,
    pub audio_devices_json: [c_char; 1024],
    pub username: [c_char; 128],
    pub os_prefers_24h: u8,
    pub input_source_code: [c_char; 16],
    pub input_source_name: [c_char; 64],
    pub input_sources_json: [c_char; 1024],
    pub bluetooth_available: u8,
    pub bluetooth_enabled: u8,
    pub bluetooth_devices_json: [c_char; 1024],
    pub brightness_supported: u8,
    pub brightness_percent: u8,
    pub media_active: u8,
    pub media_playing: u8,
    pub media_title: [c_char; 160],
    pub media_artist: [c_char; 128],
    pub media_app: [c_char; 64],
    pub nearby_share_mode: u8,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgTopLuminanceZones {
    pub overall: f64,
    pub left: f64,
    pub right: f64,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgRecentItem {
    pub label: [c_char; 260],
    pub path: [c_char; 520],
    pub is_app: u8,
    pub modified_ms: i64,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct GgTrayIconInfo {
    pub id: [c_char; 96],
    pub owner_hwnd: isize,
    pub uid: u32,
    pub pid: u32,
    pub callback_message: u32,
    pub version: u32,
    pub tooltip: [c_char; 260],
    pub app_name: [c_char; 128],
    pub exe_path: [c_char; 520],
    pub icon_png: *mut u8,
    pub icon_png_len: u32,
}

pub type GgTrayChangedCallback =
    Option<unsafe extern "C" fn(generation: u64, user_data: *mut c_void)>;

pub type GgMenuOutsideClickCallback =
    Option<unsafe extern "C" fn(screen_x: i32, screen_y: i32, user_data: *mut c_void)>;

pub type GgGameDockHotkeyCallback = Option<unsafe extern "C" fn(user_data: *mut c_void)>;
pub type GgGameDockOverlayStateCallback =
    Option<unsafe extern "C" fn(active: u8, user_data: *mut c_void)>;

pub type GgMenuKeyCallback = Option<
    unsafe extern "C" fn(
        vk_code: u32,
        scan_code: u32,
        is_down: u8,
        ctrl: u8,
        alt: u8,
        shift: u8,
        win: u8,
        utf8_char: *const c_char,
        user_data: *mut c_void,
    ),
>;

pub type GgWindowEventCallback =
    Option<unsafe extern "C" fn(event_kind: u32, hwnd: isize, user_data: *mut c_void)>;

extern "C" {
    pub fn gg_core_init() -> GgResult;
    pub fn gg_core_shutdown();
    pub fn gg_free_buffer(ptr: *mut c_void);
    pub fn gg_free_monitors(ptr: *mut GgMonitorInfo);
    pub fn gg_free_windows(ptr: *mut GgWindowInfo);

    pub fn gg_get_system_appearance(out_appearance: *mut GgSystemAppearance) -> GgResult;
    pub fn gg_get_text_scale_factor(out_scale: *mut f32) -> GgResult;
    pub fn gg_get_monitors(out_monitors: *mut *mut GgMonitorInfo, out_count: *mut u32) -> GgResult;
    pub fn gg_capture_blurred_wallpaper_png(
        monitor_index: u32,
        blur_radius: f32,
        out_png: *mut *mut u8,
        out_len: *mut u32,
        out_width: *mut i32,
        out_height: *mut i32,
        out_elapsed_ms: *mut f64,
    ) -> GgResult;
    #[allow(dead_code)]
    pub fn gg_capture_blurred_screen_rect_png(
        left: i32,
        top: i32,
        width: i32,
        height: i32,
        blur_radius: f32,
        out_png: *mut *mut u8,
        out_len: *mut u32,
        out_width: *mut i32,
        out_height: *mut i32,
        out_luminance: *mut f64,
        out_elapsed_ms: *mut f64,
    ) -> GgResult;
    #[allow(dead_code)]
    pub fn gg_dwm_flush_frame();
    pub fn gg_apply_dwm_backdrop_fallback(hwnd: isize, backdrop_type: i32) -> GgResult;
    pub fn gg_release_glass_gpu() -> GgResult;

    pub fn gg_make_window_non_activating(hwnd: isize, hide_from_taskbar: u8) -> GgResult;
    pub fn gg_set_window_click_through_rects(
        hwnd: isize,
        rects: *const GgRegionRect,
        count: u32,
    ) -> GgResult;
    pub fn gg_sync_webview_drop_targets(hwnd: isize) -> GgResult;
    #[allow(dead_code)]
    pub fn gg_get_window_click_through_bounds(
        hwnd: isize,
        out_left: *mut i32,
        out_top: *mut i32,
        out_right: *mut i32,
        out_bottom: *mut i32,
        out_is_passthrough: *mut u8,
    ) -> GgResult;
    pub fn gg_get_foreground_hwnd() -> isize;
    pub fn gg_get_window_screen_rect(
        hwnd: isize,
        left: *mut i32,
        top: *mut i32,
        right: *mut i32,
        bottom: *mut i32,
    ) -> GgResult;
    pub fn gg_sync_window_backdrop_blur(
        owner_hwnd: isize,
        enabled: u8,
        screen_x: i32,
        screen_y: i32,
        width: i32,
        height: i32,
        radius_px: i32,
        blur_sigma_px: f32,
        saturation: f32,
    ) -> GgResult;
    pub fn gg_sync_window_backdrop_blur_rects(
        owner_hwnd: isize,
        enabled: u8,
        screen_rects: *const GgRegionRect,
        rect_count: u32,
        blur_sigma_px: f32,
        saturation: f32,
    ) -> GgResult;
    pub fn gg_play_window_backdrop_open_animation(
        owner_hwnd: isize,
        anim: *const GgBackdropOpenAnim,
    ) -> GgResult;
    pub fn gg_play_window_backdrop_close_animation(
        owner_hwnd: isize,
        anim: *const GgBackdropCloseAnim,
    ) -> GgResult;
    #[allow(dead_code)]
    pub fn gg_get_window_backdrop_blur_state(
        owner_hwnd: isize,
        out_active: *mut u8,
        out_left: *mut i32,
        out_top: *mut i32,
        out_width: *mut i32,
        out_height: *mut i32,
        out_sigma_px: *mut f32,
    ) -> GgResult;

    pub fn gg_set_menu_keyboard_hook(
        enabled: u8,
        swallow_nav_keys: u8,
        cb: GgMenuKeyCallback,
        user_data: *mut c_void,
    ) -> GgResult;
    pub fn gg_set_game_dock_hotkey(
        enabled: u8,
        cb: GgGameDockHotkeyCallback,
        user_data: *mut c_void,
    ) -> GgResult;
    pub fn gg_set_game_dock_overlay(
        active: u8,
        dock_hwnd: isize,
        restore_game_focus: u8,
    ) -> GgResult;
    pub fn gg_get_game_dock_overlay_state(
        out_active: *mut u8,
        out_saved_game_hwnd: *mut isize,
    ) -> GgResult;
    pub fn gg_set_game_dock_overlay_state_callback(
        cb: GgGameDockOverlayStateCallback,
        user_data: *mut c_void,
    ) -> GgResult;

    pub fn gg_appbar_set(
        id: u32,
        edge: u32,
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
        out_left: *mut i32,
        out_top: *mut i32,
        out_right: *mut i32,
        out_bottom: *mut i32,
    ) -> GgResult;
    pub fn gg_appbar_remove(id: u32) -> GgResult;
    pub fn gg_appbar_remove_all() -> GgResult;
    #[allow(dead_code)]
    pub fn gg_query_fullscreen_state(
        monitor_index: i32,
        out_is_fullscreen: *mut u8,
        out_is_d3d_exclusive: *mut u8,
        out_quns_code: *mut i32,
        out_fg_hwnd: *mut isize,
    ) -> GgResult;
    pub fn gg_query_fullscreen_state_ex(
        monitor_index: i32,
        out_is_fullscreen: *mut u8,
        out_is_maximized: *mut u8,
        out_is_d3d_exclusive: *mut u8,
        out_quns_code: *mut i32,
        out_fg_hwnd: *mut isize,
    ) -> GgResult;

    pub fn gg_taskbar_is_visible(out_visible: *mut u8) -> GgResult;
    #[allow(dead_code)]
    pub fn gg_taskbar_set_hidden(hidden: u8, flag_file_utf8: *const c_char) -> GgResult;
    pub fn gg_taskbar_restore(flag_file_utf8: *const c_char) -> GgResult;

    pub fn gg_enumerate_windows(
        out_windows: *mut *mut GgWindowInfo,
        out_count: *mut u32,
    ) -> GgResult;
    pub fn gg_start_window_tracker(cb: GgWindowEventCallback, user_data: *mut c_void) -> GgResult;
    pub fn gg_stop_window_tracker();
    pub fn gg_activate_window(hwnd: isize) -> GgResult;
    pub fn gg_close_window(hwnd: isize) -> GgResult;
    pub fn gg_extract_icon_png_with_meta(
        aumid_or_empty: *const c_char,
        exe_path_or_empty: *const c_char,
        size_px: i32,
        cache_dir_utf8: *const c_char,
        out_png_path_utf8: *mut c_char,
        out_path_cap: u32,
        out_is_full_bleed: *mut u8,
    ) -> GgResult;

    pub fn gg_enumerate_taskbar_pins(
        out_pins: *mut *mut GgTaskbarPin,
        out_count: *mut u32,
    ) -> GgResult;
    pub fn gg_free_taskbar_pins(ptr: *mut GgTaskbarPin);
    pub fn gg_inspect_drop_path(
        path_utf8: *const c_char,
        out_app: *mut GgResolvedDropApp,
    ) -> GgResult;

    pub fn gg_enumerate_background_apps(
        out_apps: *mut *mut GgBackgroundApp,
        out_count: *mut u32,
    ) -> GgResult;
    pub fn gg_free_background_apps(ptr: *mut GgBackgroundApp);

    pub fn gg_launch_target(
        kind_utf8: *const c_char,
        exe_or_empty: *const c_char,
        aumid_or_empty: *const c_char,
        args_or_empty: *const c_char,
        open_file_or_empty: *const c_char,
    ) -> GgResult;

    pub fn gg_hide_app_windows(hwnds: *const isize, count: u32) -> GgResult;
    pub fn gg_terminate_pids(pids: *const u32, count: u32, force: u8) -> GgResult;
    pub fn gg_show_in_explorer(path_utf8: *const c_char) -> GgResult;

    pub fn gg_get_open_at_login(app_id_utf8: *const c_char, out_enabled: *mut u8) -> GgResult;
    pub fn gg_set_open_at_login(
        app_id_utf8: *const c_char,
        exe_or_empty: *const c_char,
        aumid_or_empty: *const c_char,
        args_or_empty: *const c_char,
        enabled: u8,
    ) -> GgResult;
    pub fn gg_get_shell_autostart(value_name_utf8: *const c_char, out_enabled: *mut u8)
        -> GgResult;
    pub fn gg_set_shell_autostart(
        value_name_utf8: *const c_char,
        exe_utf8: *const c_char,
        args_utf8: *const c_char,
        enabled: u8,
    ) -> GgResult;
    pub fn gg_get_current_user_sid(out_buf: *mut c_char, cap: u32) -> GgResult;
    pub fn gg_get_scheduled_autostart(
        task_name_utf8: *const c_char,
        out_enabled: *mut u8,
    ) -> GgResult;
    pub fn gg_set_scheduled_autostart(
        task_name_utf8: *const c_char,
        user_sid_utf8: *const c_char,
        exe_utf8: *const c_char,
        args_utf8: *const c_char,
        enabled: u8,
    ) -> GgResult;
    pub fn gg_enable_arso_restart_apps(user_sid_utf8: *const c_char) -> GgResult;
    pub fn gg_register_app_restart(args_utf8: *const c_char) -> GgResult;
    pub fn gg_unregister_app_restart();
    pub fn gg_set_process_startup_priority(boost: u8) -> GgResult;
    pub fn gg_run_elevated_self(args_utf8: *const c_char, out_exit_code: *mut u32) -> GgResult;

    pub fn gg_position_window(
        hwnd: isize,
        left: i32,
        top: i32,
        width: i32,
        height: i32,
        show: u8,
        topmost: u8,
    ) -> GgResult;
    pub fn gg_set_window_cloaked(hwnd: isize, cloaked: u8) -> GgResult;
    pub fn gg_get_cursor_and_modifiers(
        out_x: *mut i32,
        out_y: *mut i32,
        out_alt_down: *mut u8,
    ) -> GgResult;
    pub fn gg_query_recycle_bin_state(out_state: *mut GgRecycleBinState) -> GgResult;
    pub fn gg_empty_recycle_bin() -> GgResult;

    pub fn gg_sample_monitor_top_luminance(
        monitor_index: u32,
        strip_height_px: i32,
        out_luminance: *mut f64,
    ) -> GgResult;
    pub fn gg_sample_monitor_top_luminance_zones(
        monitor_index: u32,
        strip_height_px: i32,
        left_width_px: i32,
        right_width_px: i32,
        out_zones: *mut GgTopLuminanceZones,
    ) -> GgResult;
    pub fn gg_set_menu_outside_click_watch(
        enabled: u8,
        exclude_hwnds: *const isize,
        exclude_count: u32,
        cb: GgMenuOutsideClickCallback,
        user_data: *mut c_void,
    ) -> GgResult;
    pub fn gg_query_system_status(out_status: *mut GgSystemStatus) -> GgResult;
    pub fn gg_set_master_volume(level: f32, muted: u8) -> GgResult;
    pub fn gg_set_default_audio_device(device_id_utf8: *const c_char) -> GgResult;
    pub fn gg_set_keyboard_layout(target_hwnd: isize, hkl_value: u64) -> GgResult;
    pub fn gg_set_display_brightness(percent: u8) -> GgResult;
    pub fn gg_media_control(action: u32) -> GgResult;
    pub fn gg_send_shortcut_to_hwnd(
        hwnd: isize,
        ctrl: u8,
        alt: u8,
        shift: u8,
        win: u8,
        vk_code: u16,
    ) -> GgResult;
    pub fn gg_window_command(hwnd: isize, cmd: u32) -> GgResult;
    pub fn gg_enumerate_recent_items(
        out_items: *mut *mut GgRecentItem,
        out_count: *mut u32,
    ) -> GgResult;
    pub fn gg_enumerate_open_explorer_folders(
        focus_hwnd_raw: isize,
        out_items: *mut *mut GgRecentItem,
        out_count: *mut u32,
    ) -> GgResult;
    pub fn gg_free_recent_items(ptr: *mut GgRecentItem);
    pub fn gg_open_system_action(action_utf8: *const c_char, arg_utf8: *const c_char) -> GgResult;

    pub fn gg_start_tray_monitor(cb: GgTrayChangedCallback, user_data: *mut c_void) -> GgResult;
    pub fn gg_stop_tray_monitor();
    pub fn gg_enumerate_tray_icons(
        out_icons: *mut *mut GgTrayIconInfo,
        out_count: *mut u32,
    ) -> GgResult;
    pub fn gg_free_tray_icons(icons: *mut GgTrayIconInfo, count: u32);
    pub fn gg_tray_icon_interact(
        id_utf8: *const c_char,
        action: u32,
        screen_x: i32,
        screen_y: i32,
        rect_left: i32,
        rect_top: i32,
        rect_right: i32,
        rect_bottom: i32,
    ) -> GgResult;
    pub fn gg_tray_refresh_icons() -> GgResult;
}

pub fn cstr_array_to_string(buf: &[c_char]) -> String {
    let ptr = buf.as_ptr();
    // SAFETY: `buf` is a fixed-size C buffer null-terminated by shellcore C ABI.
    unsafe { CStr::from_ptr(ptr) }
        .to_string_lossy()
        .into_owned()
}

pub fn check_result(res: GgResult) -> AppResult<()> {
    if res.code == 0 {
        return Ok(());
    }
    Err(AppError::Native {
        code: res.code,
        message: cstr_array_to_string(&res.message),
    })
}

pub fn to_cstring(s: &str) -> AppResult<CString> {
    CString::new(s).map_err(|_| AppError::Invalid("string contains interior NUL byte".into()))
}

pub fn hide_taskbar_safe(flag_path: &Path) -> AppResult<()> {
    let s = flag_path.to_string_lossy();
    let c = to_cstring(s.as_ref())?;
    // SAFETY: `c` is a valid null-terminated UTF-8 string.
    let res = unsafe { gg_taskbar_set_hidden(1, c.as_ptr()) };
    check_result(res)
}

pub fn restore_taskbar_safe(flag_path: &Path) {
    let s = flag_path.to_string_lossy();
    if let Ok(c) = CString::new(s.as_ref()) {
        // SAFETY: `c` is a valid null-terminated UTF-8 string.
        unsafe {
            let _ = gg_taskbar_restore(c.as_ptr());
        }
    }
}

pub fn get_current_user_sid() -> AppResult<String> {
    let mut buf = [0 as c_char; 256];
    // SAFETY: `buf` is a valid mutable stack buffer of length 256.
    let res = unsafe { gg_get_current_user_sid(buf.as_mut_ptr(), buf.len() as u32) };
    check_result(res)?;
    Ok(cstr_array_to_string(&buf))
}

pub fn get_scheduled_autostart(task_name: &str) -> AppResult<bool> {
    let c_name = to_cstring(task_name)?;
    let mut enabled: u8 = 0;
    // SAFETY: Valid pointers for duration of call.
    let res = unsafe { gg_get_scheduled_autostart(c_name.as_ptr(), &mut enabled) };
    check_result(res)?;
    Ok(enabled != 0)
}

pub fn set_scheduled_autostart(
    task_name: &str,
    user_sid: &str,
    exe: &str,
    args: &str,
    enabled: bool,
) -> AppResult<()> {
    let c_name = to_cstring(task_name)?;
    let c_sid = to_cstring(user_sid)?;
    let c_exe = to_cstring(exe)?;
    let c_args = to_cstring(args)?;
    // SAFETY: Valid NUL-terminated UTF-8 pointers for duration of call.
    let res = unsafe {
        gg_set_scheduled_autostart(
            c_name.as_ptr(),
            c_sid.as_ptr(),
            c_exe.as_ptr(),
            c_args.as_ptr(),
            u8::from(enabled),
        )
    };
    check_result(res)
}

pub fn enable_arso_restart_apps(user_sid: &str) -> AppResult<()> {
    let c_sid = to_cstring(user_sid)?;
    // SAFETY: Valid NUL-terminated UTF-8 pointer for duration of call.
    let res = unsafe { gg_enable_arso_restart_apps(c_sid.as_ptr()) };
    check_result(res)
}

pub fn register_app_restart(args: &str) -> AppResult<()> {
    let c_args = to_cstring(args)?;
    // SAFETY: Valid NUL-terminated UTF-8 pointer for duration of call.
    let res = unsafe { gg_register_app_restart(c_args.as_ptr()) };
    check_result(res)
}

pub fn unregister_app_restart() {
    // SAFETY: Process-global Win32 restart unregistration.
    unsafe {
        gg_unregister_app_restart();
    }
}

pub fn set_process_startup_priority(boost: bool) -> AppResult<()> {
    // SAFETY: Sets current process priority class.
    let res = unsafe { gg_set_process_startup_priority(u8::from(boost)) };
    check_result(res)
}

pub fn run_elevated_self(args: &str) -> AppResult<u32> {
    let c_args = to_cstring(args)?;
    let mut exit_code: u32 = 1;
    // SAFETY: Valid NUL-terminated UTF-8 string and out pointer.
    let res = unsafe { gg_run_elevated_self(c_args.as_ptr(), &mut exit_code) };
    check_result(res)?;
    Ok(exit_code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_result_accepts_zero_and_rejects_nonzero() {
        assert!(check_result(GgResult {
            code: 0,
            message: [0; 256],
        })
        .is_ok());

        let mut msg = [0 as c_char; 256];
        for (i, b) in b"boom".iter().enumerate() {
            msg[i] = *b as c_char;
        }
        let err = check_result(GgResult {
            code: -7,
            message: msg,
        })
        .unwrap_err();
        match err {
            AppError::Native { code, message } => {
                assert_eq!(code, -7);
                assert_eq!(message, "boom");
            }
            other => panic!("unexpected error variant: {other:?}"),
        }
    }

    #[test]
    fn to_cstring_rejects_interior_nul() {
        assert!(to_cstring("C:\\Windows\\System32\\notepad.exe").is_ok());
        assert!(to_cstring("bad\0path").is_err());
    }
}
