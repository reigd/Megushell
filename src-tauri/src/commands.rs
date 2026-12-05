use crate::error::{AppError, AppResult};
use crate::ffi;
use crate::state::AppState;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::{Deserialize, Serialize};
use std::ffi::CStr;
use std::path::Path;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub(crate) const DISABLE_BROWSER_CONTEXT_MENU_SCRIPT: &str =
    "window.addEventListener('contextmenu', function(e) { e.preventDefault(); }, true);";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemAppearanceDto {
    pub dark_mode: bool,
    pub reduce_transparency: bool,
    pub reduce_motion: bool,
    pub accent_hex: String,
    pub text_scale: f32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorSnapshotDto {
    pub index: usize,
    pub device_path: String,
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
    pub is_primary: bool,
    pub wallpaper_position: u32,
    pub bg_color_rgb: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlurredWallpaperDto {
    pub monitor_index: u32,
    pub width: i32,
    pub height: i32,
    pub elapsed_ms: f64,
    pub data_url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionRectDto {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub radius: i32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackdropBlurSpecDto {
    pub enabled: bool,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub radius: i32,
    pub blur_sigma: f32,
    pub saturation: f32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackdropBlurRectsSpecDto {
    pub enabled: bool,
    pub rects: Vec<RegionRectDto>,
    pub blur_sigma: f32,
    pub saturation: f32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinStateDto {
    pub has_items: bool,
    pub item_count: u64,
    pub total_size_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackedWindowDto {
    pub hwnd: isize,
    pub pid: u32,
    pub title: String,
    pub exe_path: String,
    pub aumid: String,
    pub is_minimized: bool,
    pub is_foreground: bool,
    pub is_flashing: bool,
    pub is_uwp: bool,
    pub icon_data_url: Option<String>,
    pub icon_full_bleed: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullscreenStateDto {
    pub is_fullscreen: bool,
    pub is_maximized: bool,
    pub is_d3d_exclusive: bool,
    pub quns_code: i32,
    pub foreground_hwnd: isize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlaySpikeStatusDto {
    pub overlay_visible: bool,
    pub overlay_hwnd: isize,
    pub window_left: i32,
    pub window_top: i32,
    pub window_width: i32,
    pub window_height: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuKeyEventDto {
    pub vk_code: u32,
    pub scan_code: u32,
    pub is_down: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub win: bool,
    pub char_text: String,
}

pub fn hwnd_from_webview<R: tauri::Runtime>(win: &WebviewWindow<R>) -> AppResult<isize> {
    let handle = win
        .window_handle()
        .map_err(|e| AppError::Invalid(format!("failed to get window handle: {e}")))?;
    match handle.as_raw() {
        RawWindowHandle::Win32(w) => Ok(w.hwnd.get()),
        _ => Err(AppError::Invalid(
            "unsupported window handle platform".into(),
        )),
    }
}

pub(crate) fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = chunk.get(1).copied().unwrap_or(0) as usize;
        let b2 = chunk.get(2).copied().unwrap_or(0) as usize;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[(n >> 18) & 0x3F] as char);
        out.push(TABLE[(n >> 12) & 0x3F] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(n >> 6) & 0x3F] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[n & 0x3F] as char
        } else {
            '='
        });
    }
    out
}

pub fn read_monitors_internal() -> AppResult<Vec<MonitorSnapshotDto>> {
    let mut ptr: *mut ffi::GgMonitorInfo = std::ptr::null_mut();
    let mut count: u32 = 0;
    // SAFETY: `ptr` and `count` are valid out pointers; freed immediately via `gg_free_monitors`.
    let res = unsafe { ffi::gg_get_monitors(&mut ptr, &mut count) };
    ffi::check_result(res)?;

    let mut out = Vec::with_capacity(count as usize);
    if !ptr.is_null() && count > 0 {
        // SAFETY: `ptr` points to `count` initialized `GgMonitorInfo` structs allocated by `shellcore`.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        for (index, m) in slice.iter().enumerate() {
            out.push(MonitorSnapshotDto {
                index,
                device_path: ffi::cstr_array_to_string(&m.device_path),
                left: m.left,
                top: m.top,
                right: m.right,
                bottom: m.bottom,
                work_left: m.work_left,
                work_top: m.work_top,
                work_right: m.work_right,
                work_bottom: m.work_bottom,
                dpi_x: m.dpi_x,
                dpi_y: m.dpi_y,
                is_primary: m.is_primary != 0,
                wallpaper_position: m.wallpaper_position,
                bg_color_rgb: m.bg_color_rgb,
            });
        }
        // SAFETY: `ptr` was allocated by `gg_get_monitors`.
        unsafe { ffi::gg_free_monitors(ptr) };
    }
    Ok(out)
}

pub fn get_system_appearance_sync() -> AppResult<SystemAppearanceDto> {
    let mut raw = ffi::GgSystemAppearance {
        dark_mode: 0,
        reduce_transparency: 0,
        reduce_motion: 0,
        accent_hex: [0; 16],
    };
    // SAFETY: `raw` is stack-allocated and mutable.
    let res = unsafe { ffi::gg_get_system_appearance(&mut raw) };
    ffi::check_result(res)?;
    let mut text_scale: f32 = 1.0;
    // SAFETY: `text_scale` is stack-allocated and mutable.
    let _ = unsafe { ffi::gg_get_text_scale_factor(&mut text_scale) };
    Ok(SystemAppearanceDto {
        dark_mode: raw.dark_mode != 0,
        reduce_transparency: raw.reduce_transparency != 0,
        reduce_motion: raw.reduce_motion != 0,
        accent_hex: ffi::cstr_array_to_string(&raw.accent_hex),
        text_scale: text_scale.clamp(1.0, 2.25),
    })
}

#[tauri::command]
pub async fn get_system_appearance() -> AppResult<SystemAppearanceDto> {
    tauri::async_runtime::spawn_blocking(get_system_appearance_sync)
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn get_monitors() -> AppResult<Vec<MonitorSnapshotDto>> {
    tauri::async_runtime::spawn_blocking(read_monitors_internal)
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

fn capture_blurred_wallpaper_sync(
    monitor_index: u32,
    blur_radius: f32,
) -> AppResult<BlurredWallpaperDto> {
    let clamped = blur_radius.clamp(0.0, 64.0);
    let mut png_ptr: *mut u8 = std::ptr::null_mut();
    let mut len: u32 = 0;
    let mut width: i32 = 0;
    let mut height: i32 = 0;
    let mut elapsed_ms: f64 = 0.0;

    // SAFETY: All out pointers are valid stack locals; buffer freed via `gg_free_buffer`.
    let res = unsafe {
        ffi::gg_capture_blurred_wallpaper_png(
            monitor_index,
            clamped,
            &mut png_ptr,
            &mut len,
            &mut width,
            &mut height,
            &mut elapsed_ms,
        )
    };
    ffi::check_result(res)?;

    let b64 = if !png_ptr.is_null() && len > 0 {
        // SAFETY: `png_ptr` points to `len` bytes allocated by `shellcore`.
        let slice = unsafe { std::slice::from_raw_parts(png_ptr, len as usize) };
        let encoded = encode_base64(slice);
        // SAFETY: `png_ptr` was allocated by `gg_capture_blurred_wallpaper_png`.
        unsafe { ffi::gg_free_buffer(png_ptr.cast()) };
        encoded
    } else {
        String::new()
    };

    schedule_glass_gpu_idle_release();

    Ok(BlurredWallpaperDto {
        monitor_index,
        width,
        height,
        elapsed_ms,
        data_url: format!("data:image/png;base64,{b64}"),
    })
}

#[tauri::command]
pub async fn capture_blurred_wallpaper(
    monitor_index: u32,
    blur_radius: f32,
) -> AppResult<BlurredWallpaperDto> {
    tauri::async_runtime::spawn_blocking(move || {
        capture_blurred_wallpaper_sync(monitor_index, blur_radius)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

static BLUR_IDLE_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn schedule_glass_gpu_idle_release() {
    let gen = BLUR_IDLE_GEN.fetch_add(1, std::sync::atomic::Ordering::AcqRel) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(2500));
        if BLUR_IDLE_GEN.load(std::sync::atomic::Ordering::Acquire) == gen {
            // SAFETY: Drops idle Direct3D11/Direct2D GPU resources while retaining cached PNG.
            let _ = unsafe { ffi::gg_release_glass_gpu() };
        }
    });
}

#[tauri::command]
pub async fn set_window_click_through_rects(
    app: AppHandle,
    window_label: String,
    rects: Vec<RegionRectDto>,
) -> AppResult<()> {
    let win = app
        .get_webview_window(&window_label)
        .ok_or_else(|| AppError::Invalid(format!("unknown window label: {window_label}")))?;
    let hwnd = hwnd_from_webview(&win)?;
    let native_rects: Vec<ffi::GgRegionRect> = rects
        .into_iter()
        .map(|r| ffi::GgRegionRect {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            radius: r.radius,
        })
        .collect();
    let count = u32::try_from(native_rects.len()).unwrap_or(0);
    let label_is_dock = window_label == "dock";

    tauri::async_runtime::spawn_blocking(move || {
        let ptr = if count == 0 {
            std::ptr::null()
        } else {
            native_rects.as_ptr()
        };
        // SAFETY: `hwnd` belongs to an active Tauri window and `ptr` has `count` elements.
        let res = unsafe { ffi::gg_set_window_click_through_rects(hwnd, ptr, count) };
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;

    if label_is_dock && count > 0 {
        static DROP_TARGET_SYNC_EPOCH: std::sync::OnceLock<std::time::Instant> =
            std::sync::OnceLock::new();
        static LAST_DROP_TARGET_SYNC_MS: std::sync::atomic::AtomicU64 =
            std::sync::atomic::AtomicU64::new(0);
        let epoch = DROP_TARGET_SYNC_EPOCH.get_or_init(std::time::Instant::now);
        let now_ms = (epoch.elapsed().as_millis() as u64).saturating_add(1);
        let prev_ms = LAST_DROP_TARGET_SYNC_MS.load(Ordering::Acquire);
        if (prev_ms == 0 || now_ms.saturating_sub(prev_ms) >= 2000)
            && LAST_DROP_TARGET_SYNC_MS
                .compare_exchange(prev_ms, now_ms, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
        {
            let dock_win = win.clone();
            let _ = win.run_on_main_thread(move || {
                let _ = dock_win;
                // SAFETY: `hwnd` belongs to the active Dock window on the main UI thread.
                let _ = unsafe { ffi::gg_sync_webview_drop_targets(hwnd) };
            });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn sync_window_backdrop_blur(
    app: AppHandle,
    window_label: String,
    spec: BackdropBlurSpecDto,
) -> AppResult<()> {
    let win = app
        .get_webview_window(&window_label)
        .ok_or_else(|| AppError::Invalid(format!("unknown window label: {window_label}")))?;
    let hwnd = hwnd_from_webview(&win)?;
    let sigma = if spec.blur_sigma.is_finite() {
        spec.blur_sigma.clamp(0.0, 64.0)
    } else {
        0.0
    };
    let saturation = if spec.saturation.is_finite() {
        spec.saturation.clamp(0.0, 3.0)
    } else {
        1.0
    };
    let enabled = u8::from(spec.enabled);
    let x = spec.x;
    let y = spec.y;
    let w = spec.width.max(0);
    let h = spec.height.max(0);
    let r = spec.radius.max(0);
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: `hwnd` belongs to an active Tauri window; scalars clamped above.
        let res = unsafe {
            ffi::gg_sync_window_backdrop_blur(hwnd, enabled, x, y, w, h, r, sigma, saturation)
        };
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn sync_window_backdrop_blur_rects(
    app: AppHandle,
    window_label: String,
    spec: BackdropBlurRectsSpecDto,
) -> AppResult<()> {
    let win = app
        .get_webview_window(&window_label)
        .ok_or_else(|| AppError::Invalid(format!("unknown window label: {window_label}")))?;
    let hwnd = hwnd_from_webview(&win)?;
    let sigma = if spec.blur_sigma.is_finite() {
        spec.blur_sigma.clamp(0.0, 64.0)
    } else {
        0.0
    };
    let saturation = if spec.saturation.is_finite() {
        spec.saturation.clamp(0.0, 3.0)
    } else {
        1.0
    };
    let native_rects: Vec<ffi::GgRegionRect> = spec
        .rects
        .into_iter()
        .filter(|r| r.width > 0 && r.height > 0)
        .take(32)
        .map(|r| ffi::GgRegionRect {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            radius: r.radius.max(0),
        })
        .collect();
    let count = u32::try_from(native_rects.len()).unwrap_or(0);
    let enabled = u8::from(spec.enabled && count > 0);
    tauri::async_runtime::spawn_blocking(move || {
        let ptr = if count == 0 {
            std::ptr::null()
        } else {
            native_rects.as_ptr()
        };
        // SAFETY: `hwnd` belongs to an active Tauri window; `ptr` points to `count` rects.
        let res = unsafe {
            ffi::gg_sync_window_backdrop_blur_rects(hwnd, enabled, ptr, count, sigma, saturation)
        };
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn toggle_overlay_spike(
    app: AppHandle,
    visible: bool,
    use_dwm_fallback: bool,
) -> AppResult<OverlaySpikeStatusDto> {
    if !visible {
        if let Some(win) = app.get_webview_window("overlay-spike") {
            let _ = win.hide();
        }
        return Ok(OverlaySpikeStatusDto {
            overlay_visible: false,
            overlay_hwnd: 0,
            window_left: 0,
            window_top: 0,
            window_width: 0,
            window_height: 0,
        });
    }

    let win = match app.get_webview_window("overlay-spike") {
        Some(existing) => {
            existing.show()?;
            existing
        }
        None => {
            let built = WebviewWindowBuilder::new(
                &app,
                "overlay-spike",
                WebviewUrl::App("index.html?window=overlay-spike".into()),
            )
            .initialization_script(DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
            .title("GGShell Overlay Spike")
            .inner_size(600.0, 200.0)
            .transparent(true)
            .decorations(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .shadow(false)
            .build()?;

            let hwnd = hwnd_from_webview(&built)?;
            // SAFETY: `hwnd` is the newly built overlay window.
            let res = unsafe { ffi::gg_make_window_non_activating(hwnd, 1) };
            ffi::check_result(res)?;
            built
        }
    };

    let hwnd = hwnd_from_webview(&win)?;
    if use_dwm_fallback {
        // SAFETY: `hwnd` is valid; 3 = DWMSBT_TRANSIENTWINDOW (Acrylic).
        let _ = unsafe { ffi::gg_apply_dwm_backdrop_fallback(hwnd, 3) };
    } else {
        // SAFETY: `hwnd` is valid; 1 = DWMSBT_NONE.
        let _ = unsafe { ffi::gg_apply_dwm_backdrop_fallback(hwnd, 1) };
    }

    let mut left = 0;
    let mut top = 0;
    let mut right = 0;
    let mut bottom = 0;
    // SAFETY: Out pointers are stack-allocated.
    let rc_res = unsafe {
        ffi::gg_get_window_screen_rect(hwnd, &mut left, &mut top, &mut right, &mut bottom)
    };
    ffi::check_result(rc_res)?;

    Ok(OverlaySpikeStatusDto {
        overlay_visible: true,
        overlay_hwnd: hwnd,
        window_left: left,
        window_top: top,
        window_width: right - left,
        window_height: bottom - top,
    })
}

#[tauri::command]
pub fn get_foreground_hwnd() -> isize {
    // SAFETY: Win32 GetForegroundWindow call has no pointer arguments.
    unsafe { ffi::gg_get_foreground_hwnd() }
}

unsafe extern "C" fn on_native_menu_key(
    vk_code: u32,
    scan_code: u32,
    is_down: u8,
    ctrl: u8,
    alt: u8,
    shift: u8,
    win: u8,
    utf8_char: *const std::ffi::c_char,
    user_data: *mut std::ffi::c_void,
) {
    if user_data.is_null() {
        return;
    }
    let handle = &*(user_data as *const AppHandle);
    let char_text = if utf8_char.is_null() {
        String::new()
    } else {
        std::ffi::CStr::from_ptr(utf8_char)
            .to_string_lossy()
            .into_owned()
    };
    let payload = MenuKeyEventDto {
        vk_code,
        scan_code,
        is_down: is_down != 0,
        ctrl: ctrl != 0,
        alt: alt != 0,
        shift: shift != 0,
        win: win != 0,
        char_text,
    };
    use tauri::Emitter;
    let _ = handle.emit("ggshell://menu-key", payload);
}

static MENU_HOOK_APP_HANDLE: std::sync::OnceLock<Box<AppHandle>> = std::sync::OnceLock::new();

pub(crate) fn set_menu_keyboard_hook_mode_internal(
    app: &AppHandle,
    state: &AppState,
    enabled: bool,
    swallow_mode: u8,
) -> AppResult<()> {
    let boxed = MENU_HOOK_APP_HANDLE.get_or_init(|| Box::new(app.clone()));
    let ud = (&**boxed as *const AppHandle) as *mut std::ffi::c_void;
    let res = unsafe {
        ffi::gg_set_menu_keyboard_hook(
            u8::from(enabled),
            if enabled { swallow_mode } else { 0 },
            if enabled {
                Some(on_native_menu_key)
            } else {
                None
            },
            if enabled { ud } else { std::ptr::null_mut() },
        )
    };
    ffi::check_result(res)?;
    state.hook_enabled.store(enabled, Ordering::Release);
    Ok(())
}

#[tauri::command]
pub async fn set_menu_keyboard_hook(
    app: AppHandle,
    enabled: bool,
    swallow_nav_keys: bool,
) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?;
        set_menu_keyboard_hook_mode_internal(
            &app,
            &state,
            enabled,
            if swallow_nav_keys { 1 } else { 0 },
        )
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn set_spike_appbar(
    app: AppHandle,
    enabled: bool,
    height_px: i32,
) -> AppResult<Vec<MonitorSnapshotDto>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?;
        if enabled {
            let clamped_h = height_px.clamp(16, 160);
            let mons = read_monitors_internal()?;
            let primary = mons
                .iter()
                .find(|m| m.is_primary)
                .or_else(|| mons.first())
                .ok_or_else(|| AppError::Invalid("no monitor available".into()))?;
            let mut out_l = 0;
            let mut out_t = 0;
            let mut out_r = 0;
            let mut out_b = 0;
            // SAFETY: Valid pointers and primary monitor bounds.
            let res = unsafe {
                ffi::gg_appbar_set(
                    1,
                    1,
                    primary.left,
                    primary.top,
                    primary.right,
                    primary.top + clamped_h,
                    &mut out_l,
                    &mut out_t,
                    &mut out_r,
                    &mut out_b,
                )
            };
            ffi::check_result(res)?;
            state.appbar_reserved.store(true, Ordering::Release);
        } else {
            // SAFETY: Removes AppBar ID 1 if registered.
            let res = unsafe { ffi::gg_appbar_remove(1) };
            ffi::check_result(res)?;
            state.appbar_reserved.store(false, Ordering::Release);
        }
        read_monitors_internal()
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn get_fullscreen_state(monitor_index: i32) -> AppResult<FullscreenStateDto> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut is_fs = 0u8;
        let mut is_max = 0u8;
        let mut is_d3d = 0u8;
        let mut quns = 0i32;
        let mut fg = 0isize;
        // SAFETY: Stack pointers valid.
        let res = unsafe {
            ffi::gg_query_fullscreen_state_ex(
                monitor_index,
                &mut is_fs,
                &mut is_max,
                &mut is_d3d,
                &mut quns,
                &mut fg,
            )
        };
        ffi::check_result(res)?;
        Ok(FullscreenStateDto {
            is_fullscreen: is_fs != 0,
            is_maximized: is_max != 0,
            is_d3d_exclusive: is_d3d != 0,
            quns_code: quns,
            foreground_hwnd: fg,
        })
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub fn get_taskbar_visibility() -> AppResult<bool> {
    let mut vis = 0u8;
    // SAFETY: `vis` is valid stack variable.
    let res = unsafe { ffi::gg_taskbar_is_visible(&mut vis) };
    ffi::check_result(res)?;
    Ok(vis != 0)
}

fn extract_icon_with_meta_cstr(
    aumid: &str,
    exe_path: &str,
    cache_dir_c: &CStr,
) -> (Option<String>, bool) {
    let (Ok(c_aumid), Ok(c_exe)) = (ffi::to_cstring(aumid), ffi::to_cstring(exe_path)) else {
        return (None, false);
    };
    let mut out_path = [0 as std::ffi::c_char; 512];
    let mut is_full_bleed: u8 = 0;
    // SAFETY: All C pointers valid for duration of call; output buffer capacity matches array length.
    let icon_res = unsafe {
        ffi::gg_extract_icon_png_with_meta(
            c_aumid.as_ptr(),
            c_exe.as_ptr(),
            256,
            cache_dir_c.as_ptr(),
            out_path.as_mut_ptr(),
            out_path.len() as u32,
            &mut is_full_bleed,
        )
    };
    if icon_res.code != 0 {
        return (None, false);
    }
    let png_path = ffi::cstr_array_to_string(&out_path);
    match std::fs::read(&png_path) {
        Ok(bytes) => (
            Some(format!("data:image/png;base64,{}", encode_base64(&bytes))),
            is_full_bleed != 0,
        ),
        Err(_) => (None, false),
    }
}

pub(crate) fn enumerate_windows_sync(
    icon_cache_dir: &Path,
    extract_icons: bool,
) -> AppResult<Vec<TrackedWindowDto>> {
    let mut ptr: *mut ffi::GgWindowInfo = std::ptr::null_mut();
    let mut count: u32 = 0;
    // SAFETY: Valid out pointers; freed via `gg_free_windows`.
    let res = unsafe { ffi::gg_enumerate_windows(&mut ptr, &mut count) };
    ffi::check_result(res)?;

    let _ = std::fs::create_dir_all(icon_cache_dir);
    let cache_dir_c = ffi::to_cstring(&icon_cache_dir.to_string_lossy())?;
    let mut out = Vec::with_capacity(count as usize);

    if !ptr.is_null() && count > 0 {
        // SAFETY: `ptr` contains `count` valid entries.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        for w in slice {
            let title = ffi::cstr_array_to_string(&w.title);
            let exe_path = ffi::cstr_array_to_string(&w.exe_path);
            let aumid = ffi::cstr_array_to_string(&w.aumid);
            let (icon_data_url, icon_full_bleed) = if extract_icons {
                extract_icon_with_meta_cstr(&aumid, &exe_path, &cache_dir_c)
            } else {
                (None, false)
            };

            out.push(TrackedWindowDto {
                hwnd: w.hwnd,
                pid: w.pid,
                title,
                exe_path,
                aumid,
                is_minimized: w.is_minimized != 0,
                is_foreground: w.is_foreground != 0,
                is_flashing: w.is_flashing != 0,
                is_uwp: w.is_uwp != 0,
                icon_data_url,
                icon_full_bleed,
            });
        }
        // SAFETY: `ptr` allocated by `gg_enumerate_windows`.
        unsafe { ffi::gg_free_windows(ptr) };
    }

    Ok(out)
}

#[tauri::command]
pub async fn enumerate_windows(
    state: tauri::State<'_, AppState>,
    extract_icons: bool,
) -> AppResult<Vec<TrackedWindowDto>> {
    let icon_cache_dir = state.icon_cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        enumerate_windows_sync(&icon_cache_dir, extract_icons)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn activate_window(hwnd: isize) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: Native validates `IsWindow(hwnd)`.
        let res = unsafe { ffi::gg_activate_window(hwnd) };
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub fn close_window(hwnd: isize) -> AppResult<()> {
    // SAFETY: Native validates `IsWindow(hwnd)`.
    let res = unsafe { ffi::gg_close_window(hwnd) };
    ffi::check_result(res)
}

// ============================================================================
// M2: Dock Persistence, Pin Seeding, Launches, Popover & Overlay Management
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DockPinRecordDto {
    pub id: String,
    pub label: String,
    pub exe_path: String,
    pub aumid: String,
    pub args: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_data_url: Option<String>,
    #[serde(default)]
    pub icon_full_bleed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DockRecentRecordDto {
    pub id: String,
    pub label: String,
    pub exe_path: String,
    pub aumid: String,
    pub args: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_data_url: Option<String>,
    #[serde(default)]
    pub icon_full_bleed: bool,
    pub last_used_ms: f64,
}

pub const DOCK_CONFIG_VERSION: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DockSettingsStateDto {
    pub icon_size: f64,
    pub magnification_enabled: bool,
    pub magnified_size: f64,
    pub position: String,
    pub minimize_effect: String,
    pub animate_opening_applications: bool,
    pub auto_hide: bool,
    pub show_indicators: bool,
    pub show_suggested_and_recent_apps: bool,
}

impl Default for DockSettingsStateDto {
    fn default() -> Self {
        Self {
            icon_size: 64.0,
            magnification_enabled: true,
            magnified_size: 104.0,
            position: "bottom".to_string(),
            minimize_effect: "scale".to_string(),
            animate_opening_applications: true,
            auto_hide: false,
            show_indicators: true,
            show_suggested_and_recent_apps: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DockPersistedConfigDto {
    pub version: u32,
    pub pinned_apps: Vec<DockPinRecordDto>,
    pub recent_apps: Vec<DockRecentRecordDto>,
    pub settings: DockSettingsStateDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundAppProcessDto {
    pub pid: u32,
    pub exe_path: String,
    pub name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockLaunchTargetDto {
    pub kind: String,
    #[serde(default)]
    pub exe_path: String,
    #[serde(default)]
    pub aumid: String,
    #[serde(default)]
    pub args: String,
    #[serde(default)]
    pub open_files: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockWindowBoundsDto {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorAndModifiersDto {
    pub screen_x: i32,
    pub screen_y: i32,
    pub alt_down: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedIconPreviewDto {
    pub icon_data_url: Option<String>,
    pub icon_full_bleed: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedDropAppDto {
    pub source_path: String,
    pub is_pinnable_app: bool,
    pub id: String,
    pub label: String,
    pub exe_path: String,
    pub aumid: String,
    pub args: String,
    pub icon_data_url: Option<String>,
    pub icon_full_bleed: bool,
}

pub(crate) fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_vec_pretty(value)
        .map_err(|e| AppError::Invalid(format!("failed to serialize json config: {e}")))?;
    let tmp_path = path.with_extension("json.tmp");
    std::fs::write(&tmp_path, json)?;
    std::fs::rename(&tmp_path, path)?;
    Ok(())
}

fn write_dock_config_atomic(path: &Path, config: &DockPersistedConfigDto) -> AppResult<()> {
    write_json_atomic(path, config)
}

fn seed_initial_dock_config(icon_cache_dir: &Path) -> DockPersistedConfigDto {
    let _ = std::fs::create_dir_all(icon_cache_dir);
    let cache_dir_c = ffi::to_cstring(&icon_cache_dir.to_string_lossy()).ok();
    let mut pins = Vec::new();
    let mut ptr: *mut ffi::GgTaskbarPin = std::ptr::null_mut();
    let mut count: u32 = 0;

    // SAFETY: Valid out pointers; freed via `gg_free_taskbar_pins`.
    let res = unsafe { ffi::gg_enumerate_taskbar_pins(&mut ptr, &mut count) };
    if res.code == 0 && !ptr.is_null() && count > 0 {
        // SAFETY: `ptr` holds `count` initialized `GgTaskbarPin` entries.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        for p in slice {
            let exe_path = ffi::cstr_array_to_string(&p.exe_path);
            let aumid = ffi::cstr_array_to_string(&p.aumid);
            let (icon_data_url, icon_full_bleed) = match &cache_dir_c {
                Some(c) => extract_icon_with_meta_cstr(&aumid, &exe_path, c),
                None => (None, false),
            };
            pins.push(DockPinRecordDto {
                id: ffi::cstr_array_to_string(&p.id),
                label: ffi::cstr_array_to_string(&p.label),
                exe_path,
                aumid,
                args: ffi::cstr_array_to_string(&p.args),
                icon_key: None,
                icon_data_url,
                icon_full_bleed,
            });
        }
        // SAFETY: `ptr` was allocated by `gg_enumerate_taskbar_pins`.
        unsafe { ffi::gg_free_taskbar_pins(ptr) };
    }

    DockPersistedConfigDto {
        version: DOCK_CONFIG_VERSION,
        pinned_apps: pins,
        recent_apps: Vec::new(),
        settings: DockSettingsStateDto::default(),
    }
}

fn resolve_steam_helper_owner_exe(exe_path: &str) -> Option<String> {
    let trimmed = exe_path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let file_name = trimmed.rsplit(['\\', '/']).next().unwrap_or("");
    if !file_name.eq_ignore_ascii_case("steamwebhelper.exe") {
        return None;
    }
    let mut dir = Path::new(trimmed).parent();
    for _ in 0..4 {
        let Some(current) = dir else {
            break;
        };
        let candidate = current.join("steam.exe");
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
        dir = current.parent();
    }
    None
}

fn repair_helper_exe_record(
    id: &mut String,
    label: &mut String,
    exe_path: &mut String,
    aumid: &mut String,
    icon_data_url: &mut Option<String>,
) -> bool {
    let Some(canonical) = resolve_steam_helper_owner_exe(exe_path) else {
        return false;
    };
    *exe_path = canonical;
    let label_lower = label.trim().to_ascii_lowercase();
    if label_lower.is_empty()
        || label_lower == "steamwebhelper"
        || label_lower == "steam client webhelper"
    {
        *label = "Steam".to_string();
    }
    aumid.clear();
    *icon_data_url = None;
    let id_lower = id.to_ascii_lowercase();
    if id_lower.starts_with("exe:") && id_lower.ends_with("steamwebhelper.exe") {
        *id = format!("exe:{}", exe_path.replace('/', "\\").to_lowercase());
    }
    true
}

pub(crate) fn normalize_and_migrate_dock_config(parsed: &mut DockPersistedConfigDto) -> bool {
    let mut changed = false;
    parsed.settings.icon_size = parsed.settings.icon_size.clamp(32.0, 128.0);
    parsed.settings.magnified_size = parsed.settings.magnified_size.clamp(32.0, 128.0);
    if parsed.version < DOCK_CONFIG_VERSION {
        parsed.version = DOCK_CONFIG_VERSION;
        parsed.settings.magnification_enabled = true;
        if (parsed.settings.magnified_size - 96.0).abs() < 0.5 {
            parsed.settings.magnified_size = 104.0;
        }
        changed = true;
    }

    let mut repaired_any = false;
    for pin in &mut parsed.pinned_apps {
        if repair_helper_exe_record(
            &mut pin.id,
            &mut pin.label,
            &mut pin.exe_path,
            &mut pin.aumid,
            &mut pin.icon_data_url,
        ) {
            repaired_any = true;
        }
    }
    for rec in &mut parsed.recent_apps {
        if repair_helper_exe_record(
            &mut rec.id,
            &mut rec.label,
            &mut rec.exe_path,
            &mut rec.aumid,
            &mut rec.icon_data_url,
        ) {
            repaired_any = true;
        }
    }

    if repaired_any {
        let mut seen_pins = std::collections::HashSet::new();
        parsed.pinned_apps.retain(|pin| {
            let norm = pin.exe_path.trim().replace('/', "\\").to_lowercase();
            if norm.is_empty() {
                true
            } else {
                seen_pins.insert(norm)
            }
        });
        let mut seen_recents = std::collections::HashSet::new();
        parsed.recent_apps.retain(|rec| {
            let norm = rec.exe_path.trim().replace('/', "\\").to_lowercase();
            if norm.is_empty() {
                true
            } else {
                seen_recents.insert(norm)
            }
        });
        changed = true;
    }

    changed
}

pub(crate) fn read_persisted_dock_settings_fast(app_data_dir: &Path) -> DockSettingsStateDto {
    let config_path = app_data_dir.join("dock.json");
    if config_path.exists() {
        if let Ok(raw) = std::fs::read(&config_path) {
            if let Ok(mut parsed) = serde_json::from_slice::<DockPersistedConfigDto>(&raw) {
                let _ = normalize_and_migrate_dock_config(&mut parsed);
                return parsed.settings;
            }
        }
    }
    DockSettingsStateDto::default()
}

pub(crate) fn compute_dock_overlay_bounds(
    mon: &MonitorSnapshotDto,
    settings: &DockSettingsStateDto,
) -> (i32, i32, i32, i32) {
    let scale = ((mon.dpi_x.max(96) as f64) / 96.0).max(1.0);
    let icon_size = settings.icon_size.clamp(16.0, 128.0);
    let thick_logical = icon_size + 24.0;
    let peak_logical = if settings.magnification_enabled {
        settings.magnified_size.clamp(icon_size, 128.0)
    } else {
        icon_size
    };
    let arch_lift_logical = if settings.magnification_enabled {
        (peak_logical - icon_size).max(0.0) * 0.62
    } else {
        0.0
    };
    let mag_headroom_logical = peak_logical + arch_lift_logical + 80.0;
    let total_depth_px = ((thick_logical + mag_headroom_logical) * scale).round() as i32;

    match settings.position.as_str() {
        "left" => (
            mon.left,
            mon.top,
            total_depth_px.max(64),
            (mon.bottom - mon.top).max(48),
        ),
        "right" => (
            (mon.right - total_depth_px).max(mon.left),
            mon.top,
            total_depth_px.max(64),
            (mon.bottom - mon.top).max(48),
        ),
        _ => (
            mon.left,
            (mon.bottom - total_depth_px).max(mon.top),
            (mon.right - mon.left).max(64),
            total_depth_px.max(48),
        ),
    }
}

fn load_dock_config_sync(
    app_data_dir: &Path,
    icon_cache_dir: &Path,
) -> AppResult<DockPersistedConfigDto> {
    let config_path = app_data_dir.join("dock.json");
    if config_path.exists() {
        if let Ok(raw) = std::fs::read(&config_path) {
            if let Ok(mut parsed) = serde_json::from_slice::<DockPersistedConfigDto>(&raw) {
                let migrated = normalize_and_migrate_dock_config(&mut parsed);
                let _ = std::fs::create_dir_all(icon_cache_dir);
                if let Ok(cache_dir_c) = ffi::to_cstring(&icon_cache_dir.to_string_lossy()) {
                    for pin in &mut parsed.pinned_apps {
                        if pin.icon_data_url.is_none()
                            && pin.icon_key.is_none()
                            && (!pin.exe_path.is_empty() || !pin.aumid.is_empty())
                        {
                            let (url, bleed) = extract_icon_with_meta_cstr(
                                &pin.aumid,
                                &pin.exe_path,
                                &cache_dir_c,
                            );
                            pin.icon_data_url = url;
                            pin.icon_full_bleed = bleed;
                        }
                    }
                    for rec in &mut parsed.recent_apps {
                        if rec.icon_data_url.is_none()
                            && rec.icon_key.is_none()
                            && (!rec.exe_path.is_empty() || !rec.aumid.is_empty())
                        {
                            let (url, bleed) = extract_icon_with_meta_cstr(
                                &rec.aumid,
                                &rec.exe_path,
                                &cache_dir_c,
                            );
                            rec.icon_data_url = url;
                            rec.icon_full_bleed = bleed;
                        }
                    }
                }
                if migrated {
                    let _ = write_dock_config_atomic(&config_path, &parsed);
                }
                return Ok(parsed);
            }
        }
    }

    let seeded = seed_initial_dock_config(icon_cache_dir);
    let _ = write_dock_config_atomic(&config_path, &seeded);
    Ok(seeded)
}

#[tauri::command]
pub async fn load_dock_config(
    state: tauri::State<'_, AppState>,
) -> AppResult<DockPersistedConfigDto> {
    let app_data_dir = state.app_data_dir.clone();
    let icon_cache_dir = state.icon_cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        load_dock_config_sync(&app_data_dir, &icon_cache_dir)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn save_dock_config(
    app: AppHandle,
    config: DockPersistedConfigDto,
) -> AppResult<()> {
    let app_data_dir = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?
        .app_data_dir
        .clone();
    let config_path = app_data_dir.join("dock.json");
    let to_save = config.clone();
    tauri::async_runtime::spawn_blocking(move || write_dock_config_atomic(&config_path, &to_save))
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;
    let _ = app.emit("ggshell://dock-config-changed", config);
    Ok(())
}

pub(crate) fn enumerate_background_apps_sync() -> AppResult<Vec<BackgroundAppProcessDto>> {
    let mut ptr: *mut ffi::GgBackgroundApp = std::ptr::null_mut();
    let mut count: u32 = 0;
    // SAFETY: Valid out pointers; freed via `gg_free_background_apps`.
    let res = unsafe { ffi::gg_enumerate_background_apps(&mut ptr, &mut count) };
    ffi::check_result(res)?;

    let mut out = Vec::with_capacity(count as usize);
    if !ptr.is_null() && count > 0 {
        // SAFETY: `ptr` contains `count` valid entries.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        for app_proc in slice {
            out.push(BackgroundAppProcessDto {
                pid: app_proc.pid,
                exe_path: ffi::cstr_array_to_string(&app_proc.exe_path),
                name: ffi::cstr_array_to_string(&app_proc.name),
            });
        }
        // SAFETY: `ptr` allocated by `gg_enumerate_background_apps`.
        unsafe { ffi::gg_free_background_apps(ptr) };
    }
    Ok(out)
}

#[tauri::command]
pub async fn enumerate_background_apps() -> AppResult<Vec<BackgroundAppProcessDto>> {
    tauri::async_runtime::spawn_blocking(enumerate_background_apps_sync)
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn launch_dock_app(target: DockLaunchTargetDto) -> AppResult<()> {
    let c_kind = ffi::to_cstring(&target.kind)?;
    let c_exe = ffi::to_cstring(&target.exe_path)?;
    let c_aumid = ffi::to_cstring(&target.aumid)?;
    let c_args = ffi::to_cstring(&target.args)?;
    let open_files = target.open_files;

    tauri::async_runtime::spawn_blocking(move || {
        if open_files.is_empty() {
            let c_empty = ffi::to_cstring("")?;
            // SAFETY: Valid null-terminated strings for duration of call.
            let res = unsafe {
                ffi::gg_launch_target(
                    c_kind.as_ptr(),
                    c_exe.as_ptr(),
                    c_aumid.as_ptr(),
                    c_args.as_ptr(),
                    c_empty.as_ptr(),
                )
            };
            ffi::check_result(res)?;
        } else {
            for file_path in &open_files {
                let c_file = ffi::to_cstring(file_path)?;
                // SAFETY: Valid null-terminated strings for duration of call.
                let res = unsafe {
                    ffi::gg_launch_target(
                        c_kind.as_ptr(),
                        c_exe.as_ptr(),
                        c_aumid.as_ptr(),
                        c_args.as_ptr(),
                        c_file.as_ptr(),
                    )
                };
                ffi::check_result(res)?;
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub fn hide_app_windows(hwnds: Vec<isize>) -> AppResult<()> {
    if hwnds.is_empty() {
        return Ok(());
    }
    let count = u32::try_from(hwnds.len()).unwrap_or(0);
    // SAFETY: `hwnds` slice valid for `count` items.
    let res = unsafe { ffi::gg_hide_app_windows(hwnds.as_ptr(), count) };
    ffi::check_result(res)
}

#[tauri::command]
pub fn terminate_app(pids: Vec<u32>, force: bool) -> AppResult<()> {
    if pids.is_empty() {
        return Ok(());
    }
    let count = u32::try_from(pids.len()).unwrap_or(0);
    // SAFETY: `pids` slice valid for `count` items.
    let res = unsafe { ffi::gg_terminate_pids(pids.as_ptr(), count, u8::from(force)) };
    ffi::check_result(res)
}

#[tauri::command]
pub fn show_in_explorer(path: String) -> AppResult<()> {
    let c_path = ffi::to_cstring(&path)?;
    // SAFETY: Valid C string.
    let res = unsafe { ffi::gg_show_in_explorer(c_path.as_ptr()) };
    ffi::check_result(res)
}

fn validate_login_arg(field: &str, value: &str, max_len: usize) -> AppResult<()> {
    if value.len() > max_len {
        return Err(AppError::Invalid(format!(
            "{field} exceeds {max_len} bytes"
        )));
    }
    if value.contains(['\0', '\r', '\n', '"']) {
        return Err(AppError::Invalid(format!(
            "{field} contains disallowed characters"
        )));
    }
    Ok(())
}

#[tauri::command]
pub fn get_open_at_login(app_id: String, _exe_path: String, _aumid: String) -> AppResult<bool> {
    if app_id.trim().is_empty() {
        return Err(AppError::Invalid("app_id must not be empty".into()));
    }
    let c_id = ffi::to_cstring(&app_id)?;
    let mut enabled: u8 = 0;
    // SAFETY: Valid pointers for duration of call.
    let res = unsafe { ffi::gg_get_open_at_login(c_id.as_ptr(), &mut enabled) };
    ffi::check_result(res)?;
    Ok(enabled != 0)
}

#[tauri::command]
pub fn set_open_at_login(
    app_id: String,
    exe_path: String,
    aumid: String,
    args: String,
    enabled: bool,
) -> AppResult<bool> {
    if app_id.trim().is_empty() {
        return Err(AppError::Invalid("app_id must not be empty".into()));
    }
    validate_login_arg("app_id", &app_id, 256)?;
    validate_login_arg("exe_path", &exe_path, 1024)?;
    validate_login_arg("aumid", &aumid, 512)?;
    validate_login_arg("args", &args, 1024)?;

    let c_id = ffi::to_cstring(&app_id)?;
    let c_exe = ffi::to_cstring(&exe_path)?;
    let c_aumid = ffi::to_cstring(&aumid)?;
    let c_args = ffi::to_cstring(&args)?;
    // SAFETY: Valid null-terminated strings for duration of call.
    let res = unsafe {
        ffi::gg_set_open_at_login(
            c_id.as_ptr(),
            c_exe.as_ptr(),
            c_aumid.as_ptr(),
            c_args.as_ptr(),
            u8::from(enabled),
        )
    };
    ffi::check_result(res)?;
    Ok(enabled)
}

const SHELL_AUTOSTART_VALUE_NAME: &str = "GGShell";

#[tauri::command]
pub fn get_shell_autostart() -> AppResult<bool> {
    if matches!(ffi::get_scheduled_autostart(SHELL_AUTOSTART_VALUE_NAME), Ok(true)) {
        return Ok(true);
    }
    let c_name = ffi::to_cstring(SHELL_AUTOSTART_VALUE_NAME)?;
    let mut enabled: u8 = 0;
    // SAFETY: Valid pointers for duration of call.
    let res = unsafe { ffi::gg_get_shell_autostart(c_name.as_ptr(), &mut enabled) };
    ffi::check_result(res)?;
    Ok(enabled != 0)
}

#[tauri::command]
pub fn set_shell_autostart(enabled: bool) -> AppResult<bool> {
    let c_name = ffi::to_cstring(SHELL_AUTOSTART_VALUE_NAME)?;
    if !enabled {
        let c_empty = ffi::to_cstring("")?;
        // SAFETY: Valid null-terminated strings for duration of call.
        let run_res = unsafe {
            ffi::gg_set_shell_autostart(
                c_name.as_ptr(),
                c_empty.as_ptr(),
                c_empty.as_ptr(),
                0,
            )
        };
        ffi::check_result(run_res)?;

        if matches!(ffi::get_scheduled_autostart(SHELL_AUTOSTART_VALUE_NAME), Ok(true)) {
            match ffi::set_scheduled_autostart(SHELL_AUTOSTART_VALUE_NAME, "", "", "", false) {
                Ok(()) => {}
                Err(AppError::Native { code: 5, .. }) => {
                    let _ = ffi::run_elevated_self("--uninstall-autostart");
                }
                Err(err) => return Err(err),
            }
            if matches!(ffi::get_scheduled_autostart(SHELL_AUTOSTART_VALUE_NAME), Ok(true)) {
                return Err(AppError::Invalid(
                    "Administrator approval is required to remove the GGShell scheduled startup task.".into(),
                ));
            }
        }
        return Ok(false);
    }

    let exe = std::env::current_exe()?;
    let raw = exe.to_string_lossy();
    let exe_str = raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string();
    validate_login_arg("current_exe", &exe_str, 1024)?;

    let user_sid = ffi::get_current_user_sid().unwrap_or_default();
    let _ = ffi::enable_arso_restart_apps(&user_sid);

    let scheduled_ok = match ffi::set_scheduled_autostart(
        SHELL_AUTOSTART_VALUE_NAME,
        &user_sid,
        &exe_str,
        "--desktop",
        true,
    ) {
        Ok(()) => true,
        Err(AppError::Native { code: 5, .. }) => {
            let elevated_args = if user_sid.is_empty() {
                format!("--install-autostart --autostart-exe \"{exe_str}\"")
            } else {
                format!(
                    "--install-autostart --autostart-exe \"{exe_str}\" --autostart-user-sid \"{user_sid}\""
                )
            };
            matches!(ffi::run_elevated_self(&elevated_args), Ok(0))
                && matches!(ffi::get_scheduled_autostart(SHELL_AUTOSTART_VALUE_NAME), Ok(true))
        }
        Err(_) => false,
    };

    if scheduled_ok {
        let c_empty = ffi::to_cstring("")?;
        // SAFETY: Remove legacy HKCU Run entry once Task Scheduler task is registered.
        unsafe {
            let _ = ffi::gg_set_shell_autostart(
                c_name.as_ptr(),
                c_empty.as_ptr(),
                c_empty.as_ptr(),
                0,
            );
        }
        return Ok(true);
    }

    let c_exe = ffi::to_cstring(&exe_str)?;
    let c_args = ffi::to_cstring("--desktop")?;
    // SAFETY: Fallback to HKCU Run if UAC elevation for Task Scheduler was declined.
    let res = unsafe {
        ffi::gg_set_shell_autostart(c_name.as_ptr(), c_exe.as_ptr(), c_args.as_ptr(), 1)
    };
    ffi::check_result(res)?;
    Ok(true)
}

#[tauri::command]
pub async fn set_dock_appbar(
    app: AppHandle,
    position: String,
    thickness_px: i32,
    monitor_index: usize,
    enabled: bool,
) -> AppResult<Vec<MonitorSnapshotDto>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?;
        const DOCK_APPBAR_ID: u32 = 2;
        if enabled {
            let edge_code: u32 = match position.as_str() {
                "left" => 0,
                "top" => 1,
                "right" => 2,
                "bottom" => 3,
                other => return Err(AppError::Invalid(format!("invalid dock position: {other}"))),
            };
            let mons = read_monitors_internal()?;
            let mon = mons
                .get(monitor_index)
                .or_else(|| mons.iter().find(|m| m.is_primary))
                .or_else(|| mons.first())
                .ok_or_else(|| AppError::Invalid("no monitor available".into()))?;

            let span = if edge_code == 0 || edge_code == 2 {
                (mon.right - mon.left).max(96)
            } else {
                (mon.bottom - mon.top).max(96)
            };
            let clamped = thickness_px.clamp(24, (span / 3).max(24));
            let (l, t, r, b) = match edge_code {
                0 => (mon.left, mon.top, mon.left + clamped, mon.bottom),
                1 => (mon.left, mon.top, mon.right, mon.top + clamped),
                2 => (mon.right - clamped, mon.top, mon.right, mon.bottom),
                _ => (mon.left, mon.bottom - clamped, mon.right, mon.bottom),
            };
            let mut out_l = 0;
            let mut out_t = 0;
            let mut out_r = 0;
            let mut out_b = 0;
            // SAFETY: Valid pointers and monitor bounds.
            let res = unsafe {
                ffi::gg_appbar_set(
                    DOCK_APPBAR_ID,
                    edge_code,
                    l,
                    t,
                    r,
                    b,
                    &mut out_l,
                    &mut out_t,
                    &mut out_r,
                    &mut out_b,
                )
            };
            ffi::check_result(res)?;
            state.dock_appbar_reserved.store(true, Ordering::Release);
        } else if state.dock_appbar_reserved.swap(false, Ordering::AcqRel) {
            // SAFETY: Removes AppBar ID 2 if registered.
            let res = unsafe { ffi::gg_appbar_remove(DOCK_APPBAR_ID) };
            ffi::check_result(res)?;
        }
        read_monitors_internal()
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

pub fn ensure_dock_overlay_window_internal(
    app: &AppHandle,
    visible: bool,
    left: i32,
    top: i32,
    width: i32,
    height: i32,
) -> AppResult<()> {
    if !visible {
        if let Some(win) = app.get_webview_window("dock") {
            let hwnd = hwnd_from_webview(&win)?;
            // SAFETY: Valid window handle.
            let _ = unsafe { ffi::gg_position_window(hwnd, 0, 0, 1, 1, 0, 0) };
        }
        return Ok(());
    }

    let safe_w = width.max(64);
    let safe_h = height.max(48);

    let win = match app.get_webview_window("dock") {
        Some(existing) => existing,
        None => {
            let scale = read_monitors_internal()
                .ok()
                .and_then(|mons| {
                    mons.iter()
                        .find(|m| {
                            left >= m.left && left < m.right && top >= m.top && top < m.bottom
                        })
                        .or_else(|| mons.iter().find(|m| m.is_primary))
                        .or_else(|| mons.first())
                        .map(|m| (m.dpi_x as f64 / 96.0).max(1.0))
                })
                .unwrap_or(1.0);
            let built = WebviewWindowBuilder::new(
                app,
                "dock",
                WebviewUrl::App("index.html?window=dock".into()),
            )
            .initialization_script(DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
            .title("GGShell Dock")
            .position(left as f64 / scale, top as f64 / scale)
            .inner_size(safe_w as f64 / scale, safe_h as f64 / scale)
            .resizable(false)
            .transparent(true)
            .decorations(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .shadow(false)
            .visible(false)
            .build()?;

            let hwnd = hwnd_from_webview(&built)?;
            // SAFETY: Configure WS_EX_NOACTIVATE + WS_EX_TOOLWINDOW before positioning.
            let res = unsafe { ffi::gg_make_window_non_activating(hwnd, 1) };
            ffi::check_result(res)?;
            built
        }
    };

    let hwnd = hwnd_from_webview(&win)?;
    ensure_game_dock_hotkey_registered(app);
    // SAFETY: Positions non-activating Dock window without stealing focus.
    let res = unsafe { ffi::gg_position_window(hwnd, left, top, safe_w, safe_h, 1, 1) };
    // SAFETY: Ensure WebView2 child HWNDs inherit Wry's OLE drop target.
    let _ = unsafe { ffi::gg_sync_webview_drop_targets(hwnd) };
    ffi::check_result(res)
}

#[tauri::command]
pub async fn ensure_dock_overlay_window(
    app: AppHandle,
    visible: bool,
    bounds: DockWindowBoundsDto,
) -> AppResult<()> {
    ensure_dock_overlay_window_internal(
        &app,
        visible,
        bounds.left.round() as i32,
        bounds.top.round() as i32,
        bounds.width.round() as i32,
        bounds.height.round() as i32,
    )
}

#[tauri::command]
pub fn get_cursor_and_modifiers() -> AppResult<CursorAndModifiersDto> {
    let mut x = 0i32;
    let mut y = 0i32;
    let mut alt = 0u8;
    // SAFETY: Stack pointers valid.
    let res = unsafe { ffi::gg_get_cursor_and_modifiers(&mut x, &mut y, &mut alt) };
    ffi::check_result(res)?;
    Ok(CursorAndModifiersDto {
        screen_x: x,
        screen_y: y,
        alt_down: alt != 0,
    })
}

pub(crate) fn compute_popover_window_rect(
    anchor_x: i32,
    anchor_y: i32,
    position: &str,
    window_count: usize,
    mon: &MonitorSnapshotDto,
) -> (i32, i32, i32, i32) {
    let scale = (mon.dpi_x.max(96) as f64) / 96.0;
    let pop_w = (540.0 * scale).round() as i32;
    let est_h_logical = (280 + window_count.min(8) * 30).clamp(300, 540) as f64 + 64.0;
    let pop_h = (est_h_logical * scale).round() as i32;
    let gap = (10.0 * scale).round() as i32;
    let side_pad = (32.0 * scale).round() as i32;
    let bottom_pad = (36.0 * scale).round() as i32;
    let dock_gap = (12.0 * scale).round() as i32;
    let half_menu = (118.0 * scale).round() as i32;

    let (raw_left, raw_top) = match position {
        "left" => (anchor_x + gap - side_pad, anchor_y - pop_h / 2),
        "right" => (anchor_x - pop_w - gap + side_pad, anchor_y - pop_h / 2),
        _ => (
            anchor_x - half_menu - side_pad,
            anchor_y - pop_h - dock_gap + bottom_pad,
        ),
    };

    let mon_w = (mon.right - mon.left).max(pop_w);
    let mon_h = (mon.bottom - mon.top).max(pop_h);
    let max_left = mon.left + mon_w - pop_w;
    let max_top = mon.top + mon_h - pop_h;

    (
        raw_left.clamp(mon.left, max_left),
        raw_top.clamp(mon.top, max_top),
        pop_w,
        pop_h,
    )
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PopoverOpenAnimDto {
    pub spring_enabled: bool,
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

fn clamp_finite_f32(v: f32, min: f32, max: f32, fallback: f32) -> f32 {
    if v.is_finite() {
        v.clamp(min, max)
    } else {
        fallback
    }
}

impl PopoverOpenAnimDto {
    fn to_ffi(&self) -> ffi::GgBackdropOpenAnim {
        ffi::GgBackdropOpenAnim {
            spring_enabled: u8::from(self.spring_enabled),
            origin_x_norm: clamp_finite_f32(self.origin_x_norm, 0.0, 1.0, 0.5),
            origin_y_norm: clamp_finite_f32(self.origin_y_norm, 0.0, 1.0, 0.0),
            initial_scale_x: clamp_finite_f32(self.initial_scale_x, 0.25, 1.5, 0.8),
            initial_scale_y: clamp_finite_f32(self.initial_scale_y, 0.25, 1.5, 0.7),
            initial_offset_y_px: clamp_finite_f32(self.initial_offset_y_px, -120.0, 120.0, 0.0),
            stiffness_x: clamp_finite_f32(self.stiffness_x, 40.0, 2000.0, 460.0),
            damping_x: clamp_finite_f32(self.damping_x, 2.0, 200.0, 21.5),
            mass_x: clamp_finite_f32(self.mass_x, 0.1, 10.0, 0.82),
            stiffness_y: clamp_finite_f32(self.stiffness_y, 40.0, 2000.0, 410.0),
            damping_y: clamp_finite_f32(self.damping_y, 2.0, 200.0, 18.5),
            mass_y: clamp_finite_f32(self.mass_y, 0.1, 10.0, 0.88),
            opacity_duration_sec: clamp_finite_f32(self.opacity_duration_sec, 0.0, 1.0, 0.13),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PopoverCloseAnimDto {
    pub scale_enabled: bool,
    pub origin_x_norm: f32,
    pub origin_y_norm: f32,
    pub target_scale_x: f32,
    pub target_scale_y: f32,
    pub target_offset_y_px: f32,
    pub duration_sec: f32,
    pub opacity_duration_sec: f32,
}

impl PopoverCloseAnimDto {
    pub(crate) fn to_ffi(&self) -> ffi::GgBackdropCloseAnim {
        ffi::GgBackdropCloseAnim {
            scale_enabled: u8::from(self.scale_enabled),
            origin_x_norm: clamp_finite_f32(self.origin_x_norm, 0.0, 1.0, 0.5),
            origin_y_norm: clamp_finite_f32(self.origin_y_norm, 0.0, 1.0, 0.0),
            target_scale_x: clamp_finite_f32(self.target_scale_x, 0.25, 1.5, 0.8),
            target_scale_y: clamp_finite_f32(self.target_scale_y, 0.25, 1.5, 0.66),
            target_offset_y_px: clamp_finite_f32(self.target_offset_y_px, -120.0, 120.0, -8.0),
            duration_sec: clamp_finite_f32(self.duration_sec, 0.0, 1.0, 0.22),
            opacity_duration_sec: clamp_finite_f32(self.opacity_duration_sec, 0.0, 1.0, 0.19),
        }
    }
}

pub(crate) fn begin_cloaked_popover_transition(state: &AppState, hwnd: isize) -> u64 {
    let seq = state.popover_reveal_seq.fetch_add(1, Ordering::AcqRel) + 1;
    state.popover_cloaked.store(true, Ordering::Release);
    // SAFETY: Clear any prior companion blur and cloak popover before resizing/showing it.
    unsafe {
        let _ = ffi::gg_sync_window_backdrop_blur(hwnd, 0, 0, 0, 0, 0, 0, 0.0, 1.0);
        let _ = ffi::gg_set_window_cloaked(hwnd, 1);
    }
    seq
}

pub(crate) fn try_reveal_popover_for_seq(
    app: &AppHandle,
    state: &AppState,
    seq: u64,
    open_anim: Option<&PopoverOpenAnimDto>,
) -> bool {
    if !should_reveal_popover_for_seq(state, seq) {
        return false;
    }
    if let Some(win) = app.get_webview_window("popover") {
        if let Ok(hwnd) = hwnd_from_webview(&win) {
            let native_anim = open_anim.map(PopoverOpenAnimDto::to_ffi);
            let anim_ptr = native_anim
                .as_ref()
                .map_or(std::ptr::null(), std::ptr::from_ref);
            // SAFETY: Uncloak popover window and trigger synchronized DComp open animation.
            unsafe {
                let _ = ffi::gg_set_window_cloaked(hwnd, 0);
                let _ = ffi::gg_play_window_backdrop_open_animation(hwnd, anim_ptr);
            }
        }
    }
    true
}

fn should_reveal_popover_for_seq(state: &AppState, seq: u64) -> bool {
    if state.popover_reveal_seq.load(Ordering::Acquire) != seq {
        return false;
    }
    state.popover_cloaked.swap(false, Ordering::AcqRel)
}

const POPOVER_REVEAL_FALLBACK_MS: u64 = 1800;

pub(crate) fn spawn_popover_reveal_fallback(app: AppHandle, seq: u64) {
    drop(tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(std::time::Duration::from_millis(POPOVER_REVEAL_FALLBACK_MS));
        if let Some(st) = app.try_state::<AppState>() {
            let _ = try_reveal_popover_for_seq(&app, &st, seq, None);
        }
    }));
}

pub(crate) fn should_finish_popover_prewarm(state: &AppState) -> bool {
    if state.popover_reveal_seq.load(Ordering::Acquire) != 0 {
        return false;
    }
    let Ok(shell_guard) = state.pending_shell_popover.lock() else {
        return false;
    };
    if shell_guard.is_some() {
        return false;
    }
    let Ok(dock_guard) = state.pending_dock_menu.lock() else {
        return false;
    };
    if dock_guard.is_some() {
        return false;
    }
    let Ok(ghost_guard) = state.pending_dock_drag_ghost.lock() else {
        return false;
    };
    ghost_guard.is_none()
}

fn hide_prewarmed_popover_if_idle(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if !should_finish_popover_prewarm(&state) {
        return;
    }
    if let Some(win) = app.get_webview_window("popover") {
        if let Ok(hwnd) = hwnd_from_webview(&win) {
            // SAFETY: Keeps prewarmed popover cloaked and parked 1x1 hidden until first menu open.
            unsafe {
                let _ = ffi::gg_set_window_cloaked(hwnd, 1);
                let _ = ffi::gg_position_window(hwnd, 0, 0, 1, 1, 0, 0);
            }
        }
    }
}

pub(crate) fn prewarm_popover_window(app: &AppHandle) -> AppResult<()> {
    if app.get_webview_window("popover").is_some() {
        return Ok(());
    }
    let win = get_or_create_popover_window(app)?;
    let hwnd = hwnd_from_webview(&win)?;
    let Some(state) = app.try_state::<AppState>() else {
        return Ok(());
    };
    if !should_finish_popover_prewarm(&state) {
        return Ok(());
    }
    // SAFETY: Shows a cloaked, click-through, non-activating 16x16 surface so WebView2 loads and warms
    // its DirectWrite/Skia text pipeline without flashing a visible window or stealing clicks.
    unsafe {
        let _ = ffi::gg_set_window_cloaked(hwnd, 1);
        let _ = ffi::gg_set_window_click_through_rects(hwnd, std::ptr::null(), 0);
        let _ = ffi::gg_position_window(hwnd, 0, 0, 16, 16, 1, 0);
    }
    let app_safety = app.clone();
    drop(tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(std::time::Duration::from_millis(3000));
        hide_prewarmed_popover_if_idle(&app_safety);
    }));
    Ok(())
}

#[tauri::command]
pub async fn finish_popover_prewarm(app: AppHandle) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        hide_prewarmed_popover_if_idle(&app);
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?;
    Ok(())
}

pub(crate) fn hide_and_cloak_popover(app: &AppHandle, state: &AppState) -> AppResult<()> {
    state.popover_reveal_seq.fetch_add(1, Ordering::AcqRel);
    state.popover_cloaked.store(true, Ordering::Release);
    if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
        *guard = None;
    }
    if let Some(win) = app.get_webview_window("popover") {
        let hwnd = hwnd_from_webview(&win)?;
        // SAFETY: Clear live companion blur, cloak before hiding, and hide non-activating popover cleanly.
        unsafe {
            let _ = ffi::gg_sync_window_backdrop_blur(hwnd, 0, 0, 0, 0, 0, 0, 0.0, 1.0);
            let _ = ffi::gg_set_window_cloaked(hwnd, 1);
            let _ = ffi::gg_position_window(hwnd, 0, 0, 1, 1, 0, 0);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn reveal_popover_window(
    app: AppHandle,
    seq: u64,
    open_anim: Option<PopoverOpenAnimDto>,
) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(state) = app.try_state::<AppState>() {
            let _ = try_reveal_popover_for_seq(&app, &state, seq, open_anim.as_ref());
        }
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?;
    Ok(())
}

pub(crate) fn get_or_create_popover_window(app: &AppHandle) -> AppResult<WebviewWindow> {
    match app.get_webview_window("popover") {
        Some(existing) => Ok(existing),
        None => {
            let built = WebviewWindowBuilder::new(
                app,
                "popover",
                WebviewUrl::App("index.html?window=popover".into()),
            )
            .initialization_script(DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
            .title("GGShell Popover")
            .inner_size(472.0, 380.0)
            .resizable(false)
            .transparent(true)
            .decorations(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .shadow(false)
            .visible(false)
            .build()?;

            let hwnd = hwnd_from_webview(&built)?;
            // SAFETY: Non-activating popover never steals focus from active Win32 app; keep cloaked and click-through on creation.
            let res = unsafe { ffi::gg_make_window_non_activating(hwnd, 1) };
            ffi::check_result(res)?;
            unsafe {
                let _ = ffi::gg_set_window_cloaked(hwnd, 1);
                let _ = ffi::gg_set_window_click_through_rects(hwnd, std::ptr::null(), 0);
            }
            Ok(built)
        }
    }
}

#[tauri::command]
pub async fn open_dock_context_menu_popover(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    mut payload: serde_json::Value,
) -> AppResult<()> {
    if let Ok(mut guard) = state.pending_shell_popover.lock() {
        *guard = None;
    }
    if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
        *guard = None;
    }

    let anchor_x = payload
        .get("anchorScreenX")
        .and_then(|v| v.as_f64())
        .unwrap_or(400.0)
        .round() as i32;
    let anchor_y = payload
        .get("anchorScreenY")
        .and_then(|v| v.as_f64())
        .unwrap_or(600.0)
        .round() as i32;
    let position = payload
        .get("position")
        .and_then(|v| v.as_str())
        .unwrap_or("bottom")
        .to_string();
    let win_count = payload
        .get("windows")
        .and_then(|v| v.as_array())
        .map_or(0, Vec::len);

    let mons = read_monitors_internal()?;
    let target_mon = mons
        .iter()
        .find(|m| {
            anchor_x >= m.left && anchor_x < m.right && anchor_y >= m.top && anchor_y <= m.bottom
        })
        .or_else(|| mons.iter().find(|m| m.is_primary))
        .or_else(|| mons.first())
        .ok_or_else(|| AppError::Invalid("no monitor available for popover".into()))?;

    let (left, top, width, height) =
        compute_popover_window_rect(anchor_x, anchor_y, &position, win_count, target_mon);
    let scale = (target_mon.dpi_x.max(96) as f64) / 96.0;
    let win = get_or_create_popover_window(&app)?;
    let hwnd = hwnd_from_webview(&win)?;
    let reveal_seq = begin_cloaked_popover_transition(&state, hwnd);

    if let Some(obj) = payload.as_object_mut() {
        obj.insert(
            "_hostRect".to_string(),
            serde_json::json!({
                "left": left,
                "top": top,
                "width": width,
                "height": height,
                "scale": scale,
            }),
        );
        obj.insert("_revealSeq".to_string(), serde_json::json!(reveal_seq));
        obj.remove("_backdrop");
    }

    if let Ok(mut guard) = state.pending_dock_menu.lock() {
        *guard = Some(payload.clone());
    }

    // SAFETY: Positioned cloaked, non-activating, and topmost above Dock until frontend commits frame.
    let res = unsafe { ffi::gg_position_window(hwnd, left, top, width, height, 1, 1) };
    ffi::check_result(res)?;

    let _ = app.emit("ggshell://dock-context-menu", payload);
    spawn_popover_reveal_fallback(app, reveal_seq);
    Ok(())
}

#[tauri::command]
pub fn get_pending_dock_menu_payload(
    state: tauri::State<'_, AppState>,
) -> Option<serde_json::Value> {
    state
        .pending_dock_menu
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

#[tauri::command]
pub async fn close_popover_window(
    app: AppHandle,
    expected_seq: Option<u64>,
) -> AppResult<()> {
    if let Some(state) = app.try_state::<AppState>() {
        if let Some(seq) = expected_seq {
            if state.popover_reveal_seq.load(Ordering::Acquire) != seq {
                return Ok(());
            }
        }
        if let Ok(mut guard) = state.pending_dock_menu.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = state.pending_shell_popover.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
            *guard = None;
        }
    }
    let app_worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(state) = app_worker.try_state::<AppState>() {
            hide_and_cloak_popover(&app_worker, &state)?;
        }
        Ok::<_, AppError>(())
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;
    let _ = app.emit("ggshell://shell-popover-closed", ());
    Ok(())
}

#[tauri::command]
pub async fn open_dock_drag_ghost(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    mut payload: serde_json::Value,
) -> AppResult<u64> {
    let screen_x = payload
        .get("screenX")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
        .round() as i32;
    let screen_y = payload
        .get("screenY")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
        .round() as i32;
    let scale = payload
        .get("scale")
        .and_then(|v| v.as_f64())
        .unwrap_or(1.0)
        .clamp(1.0, 4.0);
    let ghost_size_px = (240.0 * scale).round().clamp(160.0, 960.0) as i32;

    if let Ok(mut guard) = state.pending_dock_menu.lock() {
        *guard = None;
    }
    if let Ok(mut guard) = state.pending_shell_popover.lock() {
        *guard = None;
    }

    let win = get_or_create_popover_window(&app)?;
    let hwnd = hwnd_from_webview(&win)?;
    let seq = begin_cloaked_popover_transition(&state, hwnd);
    state
        .dock_drag_ghost_size_px
        .store(ghost_size_px, Ordering::Release);

    // SAFETY: Keep reusable popover window 100% click-through and cloaked while pre-positioning at ghost size.
    unsafe {
        let _ = ffi::gg_set_window_click_through_rects(hwnd, std::ptr::null(), 0);
        let res = ffi::gg_position_window(
            hwnd,
            screen_x - ghost_size_px / 2,
            screen_y - ghost_size_px / 2,
            ghost_size_px,
            ghost_size_px,
            1,
            1,
        );
        ffi::check_result(res)?;
    }

    if let Some(obj) = payload.as_object_mut() {
        obj.insert("seq".to_string(), serde_json::json!(seq));
    }
    if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
        *guard = Some(payload.clone());
    }

    let _ = app.emit("ggshell://dock-drag-ghost", payload);
    Ok(seq)
}

#[tauri::command]
pub fn get_pending_dock_drag_ghost(
    state: tauri::State<'_, AppState>,
) -> Option<serde_json::Value> {
    state
        .pending_dock_drag_ghost
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

#[tauri::command]
pub fn notify_dock_drag_ghost_ready(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    seq: u64,
) -> AppResult<()> {
    if state.popover_reveal_seq.load(Ordering::Acquire) == seq {
        let _ = app.emit("ggshell://dock-drag-ghost-ready", seq);
    }
    Ok(())
}

#[tauri::command]
pub async fn set_dock_drag_ghost_visible(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    seq: u64,
    visible: bool,
    screen_x: i32,
    screen_y: i32,
) -> AppResult<()> {
    if state.popover_reveal_seq.load(Ordering::Acquire) != seq {
        return Ok(());
    }
    let Some(win) = app.get_webview_window("popover") else {
        return Ok(());
    };
    let hwnd = hwnd_from_webview(&win)?;
    let size = state
        .dock_drag_ghost_size_px
        .load(Ordering::Acquire)
        .max(160);
    let app_handle = app.clone();
    let _ = win.run_on_main_thread(move || {
        let Some(st) = app_handle.try_state::<AppState>() else {
            return;
        };
        if st.popover_reveal_seq.load(Ordering::Acquire) != seq {
            return;
        }
        st.popover_cloaked.store(!visible, Ordering::Release);
        // SAFETY: Atomic passthrough + move + cloak/uncloak on UI thread for valid popover HWND.
        unsafe {
            if visible {
                let _ = ffi::gg_set_window_click_through_rects(hwnd, std::ptr::null(), 0);
                let _ = ffi::gg_position_window(
                    hwnd,
                    screen_x - size / 2,
                    screen_y - size / 2,
                    size,
                    size,
                    1,
                    1,
                );
                let _ = ffi::gg_set_window_cloaked(hwnd, 0);
            } else {
                let _ = ffi::gg_set_window_cloaked(hwnd, 1);
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn move_dock_drag_ghost(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    seq: u64,
    screen_x: i32,
    screen_y: i32,
) -> AppResult<()> {
    if state.popover_reveal_seq.load(Ordering::Acquire) != seq {
        return Ok(());
    }
    let Some(win) = app.get_webview_window("popover") else {
        return Ok(());
    };
    let hwnd = hwnd_from_webview(&win)?;
    let size = state
        .dock_drag_ghost_size_px
        .load(Ordering::Acquire)
        .max(160);
    let app_handle = app.clone();
    let _ = win.run_on_main_thread(move || {
        let Some(st) = app_handle.try_state::<AppState>() else {
            return;
        };
        if st.popover_reveal_seq.load(Ordering::Acquire) != seq {
            return;
        }
        // SAFETY: Constant-size HWND move on UI thread; no WM_SIZE / WebView2 surface reallocation.
        unsafe {
            let _ = ffi::gg_position_window(
                hwnd,
                screen_x - size / 2,
                screen_y - size / 2,
                size,
                size,
                1,
                1,
            );
        }
    });
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DockDragGhostUpdateDto {
    seq: u64,
    show_remove: bool,
    remove_pill_below: bool,
    poof: bool,
}

#[tauri::command]
pub fn update_dock_drag_ghost(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    seq: u64,
    show_remove: bool,
    remove_pill_below: bool,
    poof: bool,
) -> AppResult<()> {
    if state.popover_reveal_seq.load(Ordering::Acquire) != seq {
        return Ok(());
    }
    if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
        if let Some(obj) = guard.as_mut().and_then(|v| v.as_object_mut()) {
            let same_seq = obj.get("seq").and_then(|v| v.as_u64()) == Some(seq);
            if same_seq {
                obj.insert("showRemove".to_string(), serde_json::json!(show_remove));
                obj.insert(
                    "removePillBelow".to_string(),
                    serde_json::json!(remove_pill_below),
                );
                obj.insert("poof".to_string(), serde_json::json!(poof));
            }
        }
    }
    let _ = app.emit(
        "ggshell://dock-drag-ghost-update",
        DockDragGhostUpdateDto {
            seq,
            show_remove,
            remove_pill_below,
            poof,
        },
    );
    Ok(())
}

#[tauri::command]
pub async fn close_dock_drag_ghost(
    app: AppHandle,
    expected_seq: Option<u64>,
) -> AppResult<()> {
    if let Some(state) = app.try_state::<AppState>() {
        if let Some(seq) = expected_seq {
            if state.popover_reveal_seq.load(Ordering::Acquire) != seq {
                return Ok(());
            }
        }
        if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
            *guard = None;
        }
    }
    let _ = app.emit("ggshell://dock-drag-ghost-closed", expected_seq);
    let app_worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(state) = app_worker.try_state::<AppState>() {
            if let Some(seq) = expected_seq {
                if state.popover_reveal_seq.load(Ordering::Acquire) != seq {
                    return Ok(());
                }
            }
            hide_and_cloak_popover(&app_worker, &state)?;
        }
        Ok::<_, AppError>(())
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;
    Ok(())
}

#[tauri::command]
pub fn dispatch_dock_menu_action(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    action: serde_json::Value,
) -> AppResult<()> {
    if let Ok(mut guard) = state.pending_dock_menu.lock() {
        *guard = None;
    }
    let _ = app.emit("ggshell://dock-menu-action", action);
    Ok(())
}

pub(crate) fn query_recycle_bin_state_internal() -> AppResult<RecycleBinStateDto> {
    let mut raw = ffi::GgRecycleBinState::default();
    // SAFETY: `raw` is stack-allocated and valid for the duration of the FFI call.
    let res = unsafe { ffi::gg_query_recycle_bin_state(&mut raw) };
    ffi::check_result(res)?;
    Ok(RecycleBinStateDto {
        has_items: raw.has_items != 0,
        item_count: raw.item_count,
        total_size_bytes: raw.total_size_bytes,
    })
}

#[tauri::command]
pub async fn get_recycle_bin_state() -> AppResult<RecycleBinStateDto> {
    tauri::async_runtime::spawn_blocking(query_recycle_bin_state_internal)
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn empty_recycle_bin(app: AppHandle) -> AppResult<RecycleBinStateDto> {
    let state = tauri::async_runtime::spawn_blocking(|| -> AppResult<RecycleBinStateDto> {
        // SAFETY: Runs on blocking thread with STA COM init; opens native Windows confirmation UI.
        let res = unsafe { ffi::gg_empty_recycle_bin() };
        ffi::check_result(res)?;
        query_recycle_bin_state_internal()
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;
    let _ = app.emit("ggshell://recycle-bin-changed", state);
    Ok(state)
}

fn resolve_icon_preview_sync(
    icon_cache_dir: &Path,
    exe_path: &str,
    aumid: &str,
) -> AppResult<ResolvedIconPreviewDto> {
    let _ = std::fs::create_dir_all(icon_cache_dir);
    let cache_dir_c = ffi::to_cstring(&icon_cache_dir.to_string_lossy())?;
    let (icon_data_url, icon_full_bleed) =
        extract_icon_with_meta_cstr(aumid, exe_path, &cache_dir_c);
    Ok(ResolvedIconPreviewDto {
        icon_data_url,
        icon_full_bleed,
    })
}

#[tauri::command]
pub async fn resolve_icon_preview(
    state: tauri::State<'_, AppState>,
    exe_path: String,
    aumid: String,
) -> AppResult<ResolvedIconPreviewDto> {
    let icon_cache_dir = state.icon_cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        resolve_icon_preview_sync(&icon_cache_dir, &exe_path, &aumid)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

fn ends_with_ignore_ascii_case(s: &str, suffix: &str) -> bool {
    s.len() >= suffix.len()
        && s.get(s.len() - suffix.len()..)
            .is_some_and(|tail| tail.eq_ignore_ascii_case(suffix))
}

pub(crate) fn inspect_drop_paths_sync(
    icon_cache_dir: &Path,
    paths: Vec<String>,
) -> AppResult<Vec<ResolvedDropAppDto>> {
    let _ = std::fs::create_dir_all(icon_cache_dir);
    let cache_dir_c = ffi::to_cstring(&icon_cache_dir.to_string_lossy())?;
    let mut results = Vec::new();

    for raw_path in paths.into_iter().take(16) {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() || trimmed.contains('\0') {
            continue;
        }
        let Ok(c_path) = ffi::to_cstring(trimmed) else {
            continue;
        };
        let mut raw = ffi::GgResolvedDropApp {
            is_pinnable_app: 0,
            id: [0; 64],
            label: [0; 260],
            exe_path: [0; 520],
            aumid: [0; 260],
            args: [0; 520],
            icon_source_path: [0; 520],
        };
        // SAFETY: `c_path` is a valid C string and `raw` is a valid stack out-struct.
        let res = unsafe { ffi::gg_inspect_drop_path(c_path.as_ptr(), &mut raw) };
        if res.code != 0 || raw.is_pinnable_app == 0 {
            results.push(ResolvedDropAppDto {
                source_path: raw_path,
                is_pinnable_app: false,
                id: String::new(),
                label: String::new(),
                exe_path: String::new(),
                aumid: String::new(),
                args: String::new(),
                icon_data_url: None,
                icon_full_bleed: false,
            });
            continue;
        }

        let id = ffi::cstr_array_to_string(&raw.id);
        let label = ffi::cstr_array_to_string(&raw.label);
        let exe_path = ffi::cstr_array_to_string(&raw.exe_path);
        let aumid = ffi::cstr_array_to_string(&raw.aumid);
        let args = ffi::cstr_array_to_string(&raw.args);
        let icon_source_path = ffi::cstr_array_to_string(&raw.icon_source_path);

        let (mut icon_data_url, mut icon_full_bleed) = if !icon_source_path.is_empty()
            && (ends_with_ignore_ascii_case(&icon_source_path, ".lnk")
                || ends_with_ignore_ascii_case(&icon_source_path, ".url"))
        {
            extract_icon_with_meta_cstr("", &icon_source_path, &cache_dir_c)
        } else {
            (None, false)
        };
        if icon_data_url.is_none() {
            (icon_data_url, icon_full_bleed) =
                extract_icon_with_meta_cstr(&aumid, &exe_path, &cache_dir_c);
        }

        results.push(ResolvedDropAppDto {
            source_path: raw_path,
            is_pinnable_app: true,
            id,
            label,
            exe_path,
            aumid,
            args,
            icon_data_url,
            icon_full_bleed,
        });
    }

    Ok(results)
}

static GAME_DOCK_APP_HANDLE: std::sync::OnceLock<Box<AppHandle>> = std::sync::OnceLock::new();
static GAME_DOCK_HOTKEY_REGISTERED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

unsafe extern "C" fn on_native_game_dock_state_changed(
    active: u8,
    user_data: *mut std::ffi::c_void,
) {
    if user_data.is_null() {
        return;
    }
    let handle = &*(user_data as *const AppHandle);
    let _ = handle.emit("ggshell://game-dock-overlay-changed", active != 0);
}

unsafe extern "C" fn on_native_game_dock_hotkey(user_data: *mut std::ffi::c_void) {
    if user_data.is_null() {
        return;
    }
    let handle = &*(user_data as *const AppHandle);
    let dock_hwnd = handle
        .get_webview_window("dock")
        .and_then(|win| hwnd_from_webview(&win).ok())
        .unwrap_or(0);
    let has_menubar = handle
        .webview_windows()
        .keys()
        .any(|label| label.starts_with("menubar-"));
    if dock_hwnd == 0 && !has_menubar {
        return;
    }

    let mut active = 0u8;
    let mut saved_hwnd = 0isize;
    // SAFETY: Stack pointers are valid.
    let _ = unsafe { ffi::gg_get_game_dock_overlay_state(&mut active, &mut saved_hwnd) };
    if active != 0 {
        if let Some(st) = handle.try_state::<AppState>() {
            let _ = hide_and_cloak_popover(handle, &st);
        }
        // SAFETY: `dock_hwnd` is either the active Dock HWND or 0 when MenuBar runs standalone.
        let _ = unsafe { ffi::gg_set_game_dock_overlay(0, dock_hwnd, 1) };
    } else {
        // SAFETY: `dock_hwnd` is either the active Dock HWND or 0 when MenuBar runs standalone.
        let _ = unsafe { ffi::gg_set_game_dock_overlay(1, dock_hwnd, 0) };
    }
}

pub fn ensure_game_dock_hotkey_registered(app: &AppHandle) {
    if GAME_DOCK_HOTKEY_REGISTERED.swap(true, Ordering::AcqRel) {
        return;
    }
    let boxed = GAME_DOCK_APP_HANDLE.get_or_init(|| Box::new(app.clone()));
    let ud = (&**boxed as *const AppHandle) as *mut std::ffi::c_void;
    // SAFETY: `ud` points to a leaked `'static` Box<AppHandle>.
    unsafe {
        let _ = ffi::gg_set_game_dock_overlay_state_callback(
            Some(on_native_game_dock_state_changed),
            ud,
        );
        let res = ffi::gg_set_game_dock_hotkey(1, Some(on_native_game_dock_hotkey), ud);
        if res.code != 0 {
            GAME_DOCK_HOTKEY_REGISTERED.store(false, Ordering::Release);
        }
    }
}

#[tauri::command]
pub async fn set_game_dock_overlay(
    app: AppHandle,
    active: bool,
    restore_game_focus: bool,
) -> AppResult<bool> {
    let dock_hwnd = app
        .get_webview_window("dock")
        .and_then(|win| hwnd_from_webview(&win).ok())
        .unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || {
        if !active {
            if let Some(state) = app.try_state::<AppState>() {
                let _ = hide_and_cloak_popover(&app, &state);
            }
        }
        // SAFETY: `dock_hwnd` is either a valid HWND or 0, and pointers are handled safely in shellcore.
        let res = unsafe {
            ffi::gg_set_game_dock_overlay(
                u8::from(active),
                dock_hwnd,
                u8::from(restore_game_focus),
            )
        };
        ffi::check_result(res)?;
        get_game_dock_overlay_state()
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub fn get_game_dock_overlay_state() -> AppResult<bool> {
    let mut active = 0u8;
    let mut saved_hwnd = 0isize;
    // SAFETY: Output pointers reference stack locals.
    let res = unsafe { ffi::gg_get_game_dock_overlay_state(&mut active, &mut saved_hwnd) };
    ffi::check_result(res)?;
    Ok(active != 0)
}

#[tauri::command]
pub async fn inspect_drop_paths(
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
) -> AppResult<Vec<ResolvedDropAppDto>> {
    let icon_cache_dir = state.icon_cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || inspect_drop_paths_sync(&icon_cache_dir, paths))
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_monitor(dpi_x: u32) -> MonitorSnapshotDto {
        MonitorSnapshotDto {
            index: 0,
            device_path: "DISPLAY1".into(),
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
            work_left: 0,
            work_top: 0,
            work_right: 1920,
            work_bottom: 1080,
            dpi_x,
            dpi_y: dpi_x,
            is_primary: true,
            wallpaper_position: 4,
            bg_color_rgb: 0,
        }
    }

    #[test]
    fn atomic_dock_config_write_and_overwrite_roundtrip() {
        let dir = std::env::temp_dir().join(format!("ggshell-cmd-test-{}", std::process::id()));
        let path = dir.join("dock.json");
        let cfg = DockPersistedConfigDto {
            version: 1,
            pinned_apps: vec![DockPinRecordDto {
                id: "pin-1".into(),
                label: "Terminal".into(),
                exe_path: "C:\\Windows\\wt.exe".into(),
                aumid: String::new(),
                args: String::new(),
                icon_key: None,
                icon_data_url: None,
                icon_full_bleed: true,
            }],
            recent_apps: vec![DockRecentRecordDto {
                id: "rec-1".into(),
                label: "Notepad".into(),
                exe_path: "C:\\Windows\\notepad.exe".into(),
                aumid: String::new(),
                args: String::new(),
                icon_key: None,
                icon_data_url: None,
                icon_full_bleed: false,
                last_used_ms: 1700000000000.0,
            }],
            settings: DockSettingsStateDto::default(),
        };

        write_dock_config_atomic(&path, &cfg).expect("initial write succeeds");
        let bytes = std::fs::read(&path).expect("config readable");
        let parsed: DockPersistedConfigDto =
            serde_json::from_slice(&bytes).expect("config deserializes");
        assert_eq!(parsed, cfg);

        let mut updated = cfg.clone();
        updated.settings.position = "left".into();
        updated.settings.icon_size = 48.0;
        write_dock_config_atomic(&path, &updated).expect("atomic overwrite succeeds");
        let parsed2: DockPersistedConfigDto =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(parsed2, updated);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn compute_popover_window_rect_clamps_inside_monitor_and_scales_dpi() {
        let mon100 = sample_monitor(96);
        let (l, t, w, h) = compute_popover_window_rect(10, 1070, "bottom", 2, &mon100);
        assert!(l >= 0);
        assert!(t >= 0);
        assert!(l + w <= mon100.right);
        assert!(t + h <= mon100.bottom);

        let mon200 = sample_monitor(192);
        let (_l2, _t2, w2, h2) = compute_popover_window_rect(900, 900, "bottom", 0, &mon200);
        assert_eq!(w2, w * 2);
        assert!(h2 >= 600);

        let mon_sec = MonitorSnapshotDto {
            index: 1,
            left: 1920,
            top: 0,
            right: 5760,
            bottom: 2160,
            work_left: 1920,
            work_top: 0,
            work_right: 5760,
            work_bottom: 2160,
            is_primary: false,
            ..sample_monitor(144)
        };
        let (sl, st, sw, sh) = compute_popover_window_rect(5750, 2140, "bottom", 3, &mon_sec);
        assert!(sl >= mon_sec.left);
        assert!(st >= mon_sec.top);
        assert!(sl + sw <= mon_sec.right);
        assert!(st + sh <= mon_sec.bottom);
    }

    #[test]
    fn dock_config_v1_migrates_to_v2_and_preserves_v2_user_toggle() {
        let mut legacy = DockPersistedConfigDto {
            version: 1,
            pinned_apps: Vec::new(),
            recent_apps: Vec::new(),
            settings: DockSettingsStateDto {
                icon_size: 64.0,
                magnification_enabled: false,
                magnified_size: 96.0,
                ..DockSettingsStateDto::default()
            },
        };
        assert!(normalize_and_migrate_dock_config(&mut legacy));
        assert_eq!(legacy.version, DOCK_CONFIG_VERSION);
        assert!(legacy.settings.magnification_enabled);
        assert!((legacy.settings.magnified_size - 104.0).abs() < 0.01);

        let mut explicit_off = DockPersistedConfigDto {
            version: DOCK_CONFIG_VERSION,
            pinned_apps: Vec::new(),
            recent_apps: Vec::new(),
            settings: DockSettingsStateDto {
                icon_size: 56.0,
                magnification_enabled: false,
                magnified_size: 112.0,
                ..DockSettingsStateDto::default()
            },
        };
        assert!(!normalize_and_migrate_dock_config(&mut explicit_off));
        assert!(!explicit_off.settings.magnification_enabled);
        assert!((explicit_off.settings.magnified_size - 112.0).abs() < 0.01);
    }

    #[test]
    fn compute_dock_overlay_bounds_matches_frontend_arch_lift_math() {
        let mon100 = sample_monitor(96);
        let defaults = DockSettingsStateDto::default();
        let (l, t, w, h) = compute_dock_overlay_bounds(&mon100, &defaults);
        // 64 + 24 + 104 + (40 * 0.62 = 24.8) + 80 = 296.8 -> 297 px
        assert_eq!((l, t, w, h), (0, 1080 - 297, 1920, 297));

        let mon200 = MonitorSnapshotDto {
            right: 3840,
            bottom: 2160,
            work_right: 3840,
            work_bottom: 2160,
            ..sample_monitor(192)
        };
        let (l2, t2, w2, h2) = compute_dock_overlay_bounds(&mon200, &defaults);
        assert_eq!((l2, t2, w2, h2), (0, 2160 - 594, 3840, 594));
    }

    #[test]
    fn native_win32_dock_helpers_execute_cleanly() {
        let icon_dir =
            std::env::temp_dir().join(format!("ggshell-icons-test-{}", std::process::id()));
        let seeded = seed_initial_dock_config(&icon_dir);
        assert_eq!(seeded.version, DOCK_CONFIG_VERSION);
        for pin in &seeded.pinned_apps {
            assert!(!pin.label.is_empty());
            if let Some(url) = &pin.icon_data_url {
                assert!(url.starts_with("data:image/png;base64,"));
            }
        }
        let bg = enumerate_background_apps_sync().expect("background enumeration works");
        let _bg_count = bg.len();
        let cursor = get_cursor_and_modifiers().expect("cursor query works");
        assert!(cursor.screen_x > -32768 && cursor.screen_y > -32768);
        eprintln!(
            "live Win32 dock test: {} taskbar pins seeded, {} background procs, cursor=({}, {})",
            seeded.pinned_apps.len(),
            _bg_count,
            cursor.screen_x,
            cursor.screen_y
        );
        let _ = std::fs::remove_dir_all(&icon_dir);
    }

    #[test]
    fn login_arg_validation_blocks_injection_characters() {
        assert!(validate_login_arg("app_id", "notepad", 256).is_ok());
        assert!(validate_login_arg("exe_path", r#"C:\App\tool.exe"#, 1024).is_ok());
        assert!(validate_login_arg("exe_path", r#"C:\App\"bad.exe"#, 1024).is_err());
        assert!(validate_login_arg("args", "--desktop\n--evil", 1024).is_err());
        assert!(validate_login_arg("args", "--desktop\0", 1024).is_err());
        assert!(validate_login_arg("app_id", &"x".repeat(300), 256).is_err());
    }

    #[test]
    fn inspect_drop_paths_resolves_notepad_and_rejects_text_files() {
        let dir =
            std::env::temp_dir().join(format!("ggshell-drop-inspect-test-{}", std::process::id()));
        let icon_dir = dir.join("icons");
        let _ = std::fs::create_dir_all(&icon_dir);
        let txt_path = dir.join("readme.txt");
        std::fs::write(&txt_path, "sample").expect("write sample txt");

        let res = inspect_drop_paths_sync(
            &icon_dir,
            vec![
                r"C:\Windows\System32\notepad.exe".to_string(),
                txt_path.to_string_lossy().into_owned(),
            ],
        )
        .expect("inspect_drop_paths_sync succeeds");

        assert_eq!(res.len(), 2);
        assert!(res[0].is_pinnable_app);
        assert_eq!(res[0].label, "Notepad");
        assert_eq!(res[0].exe_path, r"C:\Windows\System32\notepad.exe");
        assert!(res[0]
            .icon_data_url
            .as_deref()
            .is_some_and(|u| u.starts_with("data:image/png;base64,")));

        assert!(!res[1].is_pinnable_app);
        assert!(res[1].icon_data_url.is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn popover_reveal_seq_rejects_stale_sequences_and_allows_latest_once() {
        let dir = std::env::temp_dir();
        let state = AppState::new(dir.clone(), dir);

        state.popover_reveal_seq.store(1, Ordering::Release);
        state.popover_cloaked.store(true, Ordering::Release);
        let seq2 = state.popover_reveal_seq.fetch_add(1, Ordering::AcqRel) + 1;
        state.popover_cloaked.store(true, Ordering::Release);

        assert_eq!(seq2, 2);
        assert!(!should_reveal_popover_for_seq(&state, 1));
        assert!(state.popover_cloaked.load(Ordering::Acquire));

        assert!(should_reveal_popover_for_seq(&state, seq2));
        assert!(!state.popover_cloaked.load(Ordering::Acquire));
        assert!(!should_reveal_popover_for_seq(&state, seq2));
    }

    #[test]
    fn popover_prewarm_finish_guard_blocks_once_popover_opens() {
        let dir = std::env::temp_dir();
        let state = AppState::new(dir.clone(), dir);

        assert!(should_finish_popover_prewarm(&state));

        if let Ok(mut guard) = state.pending_shell_popover.lock() {
            *guard = Some(serde_json::json!({ "kind": "menubar-menu" }));
        }
        assert!(!should_finish_popover_prewarm(&state));
        if let Ok(mut guard) = state.pending_shell_popover.lock() {
            *guard = None;
        }
        assert!(should_finish_popover_prewarm(&state));

        if let Ok(mut guard) = state.pending_dock_menu.lock() {
            *guard = Some(serde_json::json!({ "slotId": "finder" }));
        }
        assert!(!should_finish_popover_prewarm(&state));
        if let Ok(mut guard) = state.pending_dock_menu.lock() {
            *guard = None;
        }

        if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
            *guard = Some(serde_json::json!({ "seq": 1 }));
        }
        assert!(!should_finish_popover_prewarm(&state));
        if let Ok(mut guard) = state.pending_dock_drag_ghost.lock() {
            *guard = None;
        }

        state.popover_reveal_seq.store(1, Ordering::Release);
        assert!(!should_finish_popover_prewarm(&state));
    }

    #[test]
    fn dock_config_migration_repairs_steamwebhelper_pins_and_recents() {
        let dir = std::env::temp_dir().join(format!("ggshell-steam-mig-{}", std::process::id()));
        let steam_dir = dir.join("Steam");
        let cef_dir = steam_dir.join("bin").join("cef").join("cef.win64");
        std::fs::create_dir_all(&cef_dir).expect("create temp steam dirs");
        let steam_exe = steam_dir.join("steam.exe");
        let helper_exe = cef_dir.join("steamwebhelper.exe");
        std::fs::write(&steam_exe, b"MZ").expect("write dummy steam.exe");
        std::fs::write(&helper_exe, b"MZ").expect("write dummy steamwebhelper.exe");

        let steam_str = steam_exe.to_string_lossy().into_owned();
        let helper_str = helper_exe.to_string_lossy().into_owned();
        let helper_id = format!("exe:{}", helper_str.replace('/', "\\").to_lowercase());

        let mut cfg = DockPersistedConfigDto {
            version: DOCK_CONFIG_VERSION,
            pinned_apps: vec![
                DockPinRecordDto {
                    id: helper_id.clone(),
                    label: "Steamwebhelper".into(),
                    exe_path: helper_str.clone(),
                    aumid: "legacy.aumid".into(),
                    args: String::new(),
                    icon_key: None,
                    icon_data_url: Some("data:image/png;base64,OLD".into()),
                    icon_full_bleed: true,
                },
                DockPinRecordDto {
                    id: format!("exe:{}", steam_str.replace('/', "\\").to_lowercase()),
                    label: "Steam".into(),
                    exe_path: steam_str.clone(),
                    aumid: String::new(),
                    args: String::new(),
                    icon_key: None,
                    icon_data_url: Some("data:image/png;base64,STEAM".into()),
                    icon_full_bleed: true,
                },
            ],
            recent_apps: vec![DockRecentRecordDto {
                id: helper_id,
                label: "Steam Client WebHelper".into(),
                exe_path: helper_str,
                aumid: String::new(),
                args: String::new(),
                icon_key: None,
                icon_data_url: Some("data:image/png;base64,OLDREC".into()),
                icon_full_bleed: true,
                last_used_ms: 1700000000000.0,
            }],
            settings: DockSettingsStateDto::default(),
        };

        assert!(normalize_and_migrate_dock_config(&mut cfg));
        assert_eq!(cfg.pinned_apps.len(), 1);
        assert_eq!(cfg.pinned_apps[0].exe_path, steam_str);
        assert_eq!(cfg.pinned_apps[0].label, "Steam");
        assert!(cfg.pinned_apps[0].aumid.is_empty());
        assert!(cfg.pinned_apps[0].icon_data_url.is_none());

        assert_eq!(cfg.recent_apps.len(), 1);
        assert_eq!(cfg.recent_apps[0].exe_path, steam_str);
        assert_eq!(cfg.recent_apps[0].label, "Steam");
        assert!(cfg.recent_apps[0].icon_data_url.is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
