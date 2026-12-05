use crate::commands::{
    begin_cloaked_popover_transition, encode_base64, get_or_create_popover_window,
    hide_and_cloak_popover, hwnd_from_webview, read_monitors_internal,
    set_menu_keyboard_hook_mode_internal, spawn_popover_reveal_fallback, write_json_atomic,
    MonitorSnapshotDto, PopoverCloseAnimDto, DISABLE_BROWSER_CONTEXT_MENU_SCRIPT,
};
use crate::error::{AppError, AppResult};
use crate::ffi;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const MENUBAR_APPBAR_BASE_ID: u32 = 100;
const ALLOWED_STATUS_ITEMS: [&str; 7] = [
    "bluetooth",
    "display",
    "input-source",
    "sound",
    "battery",
    "network",
    "spotlight",
];

fn default_true() -> bool {
    true
}

fn default_language() -> String {
    "en".to_string()
}

fn default_status_item_order() -> Vec<String> {
    ALLOWED_STATUS_ITEMS
        .iter()
        .map(|s| (*s).to_string())
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShellSettingsDto {
    pub version: u32,
    pub liquid_glass: f64,
    pub theme_preference: String,
    pub reduce_transparency: bool,
    pub reduce_motion: bool,
    pub show_menu_bar_background: bool,
    #[serde(default)]
    pub use_custom_menu_bar_logo: bool,
    #[serde(default)]
    pub show_menu_bar_hover_pill: bool,
    #[serde(default = "default_true")]
    pub use_red_black_settings_theme: bool,
    pub menu_bar_autohide: String,
    pub show_clock_seconds: bool,
    pub clock_use_24h: bool,
    pub show_clock_date: bool,
    pub show_day_of_week: bool,
    #[serde(default)]
    pub flash_clock_separators: bool,
    #[serde(default = "default_true")]
    pub show_clock_am_pm: bool,
    pub show_wifi: bool,
    pub show_battery: bool,
    pub show_battery_percent: bool,
    pub show_sound: bool,
    #[serde(default = "default_true")]
    pub show_input_source: bool,
    #[serde(default)]
    pub show_bluetooth: bool,
    #[serde(default)]
    pub show_display: bool,
    #[serde(default = "default_true")]
    pub show_spotlight: bool,
    #[serde(default = "default_true")]
    pub show_control_center: bool,
    #[serde(default = "default_true")]
    pub show_tray_icons: bool,
    #[serde(default)]
    pub collapse_tray_icons: bool,
    #[serde(default)]
    pub hidden_tray_icons: Vec<String>,
    #[serde(default = "default_status_item_order")]
    pub status_item_order: Vec<String>,
    pub wallpaper_id: String,
    #[serde(default = "default_language")]
    pub language: String,
}

impl Default for ShellSettingsDto {
    fn default() -> Self {
        Self {
            version: 1,
            liquid_glass: 0.5,
            theme_preference: "auto".to_string(),
            reduce_transparency: false,
            reduce_motion: false,
            show_menu_bar_background: false,
            use_custom_menu_bar_logo: false,
            show_menu_bar_hover_pill: false,
            use_red_black_settings_theme: true,
            menu_bar_autohide: "fullscreen".to_string(),
            show_clock_seconds: false,
            clock_use_24h: false,
            show_clock_date: true,
            show_day_of_week: true,
            flash_clock_separators: false,
            show_clock_am_pm: true,
            show_wifi: true,
            show_battery: true,
            show_battery_percent: false,
            show_sound: true,
            show_input_source: true,
            show_bluetooth: false,
            show_display: false,
            show_spotlight: true,
            show_control_center: true,
            show_tray_icons: true,
            collapse_tray_icons: false,
            hidden_tray_icons: Vec::new(),
            status_item_order: default_status_item_order(),
            wallpaper_id: "golden-gate-sunlit".to_string(),
            language: default_language(),
        }
    }
}

pub fn normalize_shell_settings(mut cfg: ShellSettingsDto) -> ShellSettingsDto {
    cfg.version = 1;
    cfg.liquid_glass = if cfg.liquid_glass.is_finite() {
        cfg.liquid_glass.clamp(0.0, 1.0)
    } else {
        0.5
    };
    cfg.theme_preference = match cfg.theme_preference.as_str() {
        "auto" | "light" | "dark" => cfg.theme_preference,
        _ => "auto".to_string(),
    };
    cfg.menu_bar_autohide = match cfg.menu_bar_autohide.as_str() {
        "never" | "desktop" | "fullscreen" | "always" => cfg.menu_bar_autohide,
        _ => "fullscreen".to_string(),
    };
    let mut normalized_order: Vec<String> = Vec::with_capacity(ALLOWED_STATUS_ITEMS.len());
    for item in &cfg.status_item_order {
        if ALLOWED_STATUS_ITEMS.contains(&item.as_str()) && !normalized_order.contains(item) {
            normalized_order.push(item.clone());
        }
    }
    for default_item in ALLOWED_STATUS_ITEMS {
        if !normalized_order
            .iter()
            .any(|existing| existing == default_item)
        {
            normalized_order.push(default_item.to_string());
        }
    }
    cfg.status_item_order = normalized_order;
    const MAX_HIDDEN_TRAY_ICONS: usize = 256;
    let mut normalized_hidden_tray: Vec<String> = Vec::new();
    for raw in &cfg.hidden_tray_icons {
        let key = raw.trim().to_ascii_lowercase();
        if key.is_empty() || normalized_hidden_tray.iter().any(|existing| existing == &key) {
            continue;
        }
        normalized_hidden_tray.push(key);
        if normalized_hidden_tray.len() >= MAX_HIDDEN_TRAY_ICONS {
            break;
        }
    }
    cfg.hidden_tray_icons = normalized_hidden_tray;
    if cfg.wallpaper_id.trim().is_empty() {
        cfg.wallpaper_id = "golden-gate-sunlit".to_string();
    }
    cfg.language = match cfg.language.as_str() {
        "en" | "uk" | "ru" => cfg.language,
        _ => default_language(),
    };
    cfg
}

fn default_audio_volume() -> f32 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceDto {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    #[serde(default)]
    pub is_muted: bool,
    #[serde(default = "default_audio_volume")]
    pub volume: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InputSourceDto {
    pub hkl: String,
    pub code: String,
    pub name: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothDeviceDto {
    pub name: String,
    pub connected: bool,
    pub address: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaStatusDto {
    pub active: bool,
    pub playing: bool,
    pub title: String,
    pub artist: String,
    pub app: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatusDto {
    pub has_battery: bool,
    pub on_ac_power: bool,
    pub is_charging: bool,
    pub battery_percent: u8,
    pub battery_seconds_remaining: Option<i32>,
    pub network_kind: String,
    pub wifi_signal: u8,
    pub network_name: String,
    pub ipv4: String,
    pub volume_level: f32,
    pub volume_muted: bool,
    pub audio_devices: Vec<AudioDeviceDto>,
    pub username: String,
    pub os_prefers_24h: bool,
    pub input_source_code: String,
    pub input_source_name: String,
    pub input_sources: Vec<InputSourceDto>,
    pub bluetooth_available: bool,
    pub bluetooth_enabled: bool,
    pub bluetooth_devices: Vec<BluetoothDeviceDto>,
    pub brightness_supported: bool,
    pub brightness_percent: u8,
    pub media: MediaStatusDto,
    pub nearby_share_mode: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentItemDto {
    pub label: String,
    pub path: String,
    pub is_app: bool,
    pub is_folder: bool,
    pub modified_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutsideClickPayload {
    pub screen_x: i32,
    pub screen_y: i32,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShellPopoverHostRect {
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
    pub scale: f64,
}

fn read_or_seed_shell_settings(settings_path: &Path) -> ShellSettingsDto {
    if settings_path.exists() {
        if let Ok(raw) = std::fs::read(settings_path) {
            let raw_slice = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&raw);
            if let Ok(parsed) = serde_json::from_slice::<ShellSettingsDto>(raw_slice) {
                return normalize_shell_settings(parsed);
            }
        }
    }

    let mut defaults = ShellSettingsDto::default();
    if let Ok(status) = query_system_status_sync() {
        defaults.clock_use_24h = status.os_prefers_24h;
    }
    let normalized = normalize_shell_settings(defaults);
    let _ = write_json_atomic(settings_path, &normalized);
    normalized
}

fn get_shell_settings_sync(app_data_dir: &Path) -> ShellSettingsDto {
    let settings_path = app_data_dir.join("settings.json");
    read_or_seed_shell_settings(&settings_path)
}

#[tauri::command]
pub async fn get_shell_settings(state: tauri::State<'_, AppState>) -> AppResult<ShellSettingsDto> {
    let app_data_dir = state.app_data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || get_shell_settings_sync(&app_data_dir))
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))
}

#[tauri::command]
pub async fn save_shell_settings(
    app: AppHandle,
    settings: ShellSettingsDto,
) -> AppResult<ShellSettingsDto> {
    let app_data_dir = app
        .try_state::<AppState>()
        .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?
        .app_data_dir
        .clone();
    let normalized = normalize_shell_settings(settings);
    let settings_path = app_data_dir.join("settings.json");
    let to_save = normalized.clone();
    tauri::async_runtime::spawn_blocking(move || write_json_atomic(&settings_path, &to_save))
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;
    let _ = app.emit("ggshell://shell-settings-changed", normalized.clone());
    Ok(normalized)
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorTopLuminanceZonesDto {
    pub overall: f64,
    pub left: f64,
    pub right: f64,
}

pub(crate) fn sample_monitor_top_luminance_sync(
    monitor_index: u32,
    strip_height_px: i32,
) -> AppResult<f64> {
    let clamped = strip_height_px.clamp(4, 120);
    let mut lum: f64 = 0.25;
    // SAFETY: Valid output pointer; native validates `monitor_index`.
    let res = unsafe { ffi::gg_sample_monitor_top_luminance(monitor_index, clamped, &mut lum) };
    ffi::check_result(res)?;
    Ok(lum.clamp(0.0, 1.0))
}

#[tauri::command]
pub async fn sample_monitor_top_luminance(
    monitor_index: u32,
    strip_height_px: i32,
) -> AppResult<f64> {
    tauri::async_runtime::spawn_blocking(move || {
        sample_monitor_top_luminance_sync(monitor_index, strip_height_px)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

pub(crate) fn sample_monitor_top_luminance_zones_sync(
    monitor_index: u32,
    strip_height_px: i32,
    left_width_px: i32,
    right_width_px: i32,
) -> AppResult<MonitorTopLuminanceZonesDto> {
    let clamped_strip = strip_height_px.clamp(4, 120);
    let clamped_left = left_width_px.clamp(0, 8192);
    let clamped_right = right_width_px.clamp(0, 8192);
    let mut zones = ffi::GgTopLuminanceZones {
        overall: 0.25,
        left: 0.25,
        right: 0.25,
    };
    // SAFETY: Valid output pointer; native validates `monitor_index`.
    let res = unsafe {
        ffi::gg_sample_monitor_top_luminance_zones(
            monitor_index,
            clamped_strip,
            clamped_left,
            clamped_right,
            &mut zones,
        )
    };
    ffi::check_result(res)?;
    Ok(MonitorTopLuminanceZonesDto {
        overall: zones.overall.clamp(0.0, 1.0),
        left: zones.left.clamp(0.0, 1.0),
        right: zones.right.clamp(0.0, 1.0),
    })
}

#[tauri::command]
pub async fn sample_monitor_top_luminance_zones(
    monitor_index: u32,
    strip_height_px: i32,
    left_width_px: Option<i32>,
    right_width_px: Option<i32>,
) -> AppResult<MonitorTopLuminanceZonesDto> {
    let lw = left_width_px.unwrap_or(0);
    let rw = right_width_px.unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || {
        sample_monitor_top_luminance_zones_sync(monitor_index, strip_height_px, lw, rw)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

const SYSTEM_STATUS_CACHE_TTL: std::time::Duration = std::time::Duration::from_millis(250);

static SYSTEM_STATUS_CACHE: OnceLock<Mutex<Option<(std::time::Instant, SystemStatusDto)>>> =
    OnceLock::new();
static SYSTEM_STATUS_FLIGHT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

pub(crate) fn invalidate_system_status_cache() {
    if let Some(cache) = SYSTEM_STATUS_CACHE.get() {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        *guard = None;
    }
}

fn query_system_status_with_cache_slot<F>(
    flight_lock: &Mutex<()>,
    cache_slot: &Mutex<Option<(std::time::Instant, SystemStatusDto)>>,
    ttl: std::time::Duration,
    fetch: F,
) -> AppResult<SystemStatusDto>
where
    F: FnOnce() -> AppResult<SystemStatusDto>,
{
    let _flight = flight_lock.lock().unwrap_or_else(|e| e.into_inner());

    {
        let guard = cache_slot.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((fetched_at, ref cached)) = *guard {
            if fetched_at.elapsed() < ttl {
                return Ok(cached.clone());
            }
        }
    }

    let fresh = fetch()?;
    {
        let mut guard = cache_slot.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some((std::time::Instant::now(), fresh.clone()));
    }
    Ok(fresh)
}

pub(crate) fn query_system_status_sync() -> AppResult<SystemStatusDto> {
    let flight_lock = SYSTEM_STATUS_FLIGHT_LOCK.get_or_init(|| Mutex::new(()));
    let cache = SYSTEM_STATUS_CACHE.get_or_init(|| Mutex::new(None));
    query_system_status_with_cache_slot(flight_lock, cache, SYSTEM_STATUS_CACHE_TTL, || {
        // SAFETY: Plain C-compatible struct initialized to zero before filling.
        let mut raw: ffi::GgSystemStatus = unsafe { std::mem::zeroed() };
        // SAFETY: Valid mutable pointer to `GgSystemStatus`.
        let res = unsafe { ffi::gg_query_system_status(&mut raw) };
        ffi::check_result(res)?;

        let net_kind = match raw.network_kind {
            1 => "wifi",
            2 => "ethernet",
            _ => "offline",
        }
        .to_string();

        let devices_json = ffi::cstr_array_to_string(&raw.audio_devices_json);
        let audio_devices: Vec<AudioDeviceDto> =
            serde_json::from_str(&devices_json).unwrap_or_default();

        let input_json = ffi::cstr_array_to_string(&raw.input_sources_json);
        let input_sources: Vec<InputSourceDto> =
            serde_json::from_str(&input_json).unwrap_or_default();

        let bt_json = ffi::cstr_array_to_string(&raw.bluetooth_devices_json);
        let bluetooth_devices: Vec<BluetoothDeviceDto> =
            serde_json::from_str(&bt_json).unwrap_or_default();

        let remaining = if raw.battery_seconds_remaining >= 0 {
            Some(raw.battery_seconds_remaining)
        } else {
            None
        };

        Ok(SystemStatusDto {
            has_battery: raw.has_battery != 0,
            on_ac_power: raw.on_ac_power != 0,
            is_charging: raw.is_charging != 0,
            battery_percent: raw.battery_percent.min(100),
            battery_seconds_remaining: remaining,
            network_kind: net_kind,
            wifi_signal: raw.wifi_signal.min(100),
            network_name: ffi::cstr_array_to_string(&raw.network_name),
            ipv4: ffi::cstr_array_to_string(&raw.ipv4),
            volume_level: raw.volume_level.clamp(0.0, 1.0),
            volume_muted: raw.volume_muted != 0,
            audio_devices,
            username: ffi::cstr_array_to_string(&raw.username),
            os_prefers_24h: raw.os_prefers_24h != 0,
            input_source_code: ffi::cstr_array_to_string(&raw.input_source_code),
            input_source_name: ffi::cstr_array_to_string(&raw.input_source_name),
            input_sources,
            bluetooth_available: raw.bluetooth_available != 0,
            bluetooth_enabled: raw.bluetooth_enabled != 0,
            bluetooth_devices,
            brightness_supported: raw.brightness_supported != 0,
            brightness_percent: raw.brightness_percent.min(100),
            media: MediaStatusDto {
                active: raw.media_active != 0,
                playing: raw.media_playing != 0,
                title: ffi::cstr_array_to_string(&raw.media_title),
                artist: ffi::cstr_array_to_string(&raw.media_artist),
                app: ffi::cstr_array_to_string(&raw.media_app),
            },
            nearby_share_mode: raw.nearby_share_mode.min(2),
        })
    })
}

#[tauri::command]
pub async fn query_system_status() -> AppResult<SystemStatusDto> {
    tauri::async_runtime::spawn_blocking(query_system_status_sync)
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn set_master_volume(level: f32, muted: bool) -> AppResult<()> {
    let clamped = if level.is_finite() {
        level.clamp(0.0, 1.0)
    } else {
        0.5
    };
    invalidate_system_status_cache();
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: COM endpoint volume call inside native shellcore.
        let res = unsafe { ffi::gg_set_master_volume(clamped, u8::from(muted)) };
        invalidate_system_status_cache();
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn set_default_audio_device(device_id: String) -> AppResult<()> {
    let c_id = ffi::to_cstring(&device_id)?;
    invalidate_system_status_cache();
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: Valid NUL-terminated UTF-8 string passed to shellcore.
        let res = unsafe { ffi::gg_set_default_audio_device(c_id.as_ptr()) };
        invalidate_system_status_cache();
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn set_keyboard_layout(app: AppHandle, target_hwnd: isize, hkl: String) -> AppResult<()> {
    let trimmed = hkl.trim();
    let hkl_val = if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        u64::from_str_radix(hex, 16)
    } else {
        trimmed.parse::<u64>()
    }
    .map_err(|_| AppError::Invalid(format!("invalid HKL value: {hkl}")))?;

    invalidate_system_status_cache();
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: Validated non-zero HKL value passed to shellcore.
        let res = unsafe { ffi::gg_set_keyboard_layout(target_hwnd, hkl_val) };
        invalidate_system_status_cache();
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;

    #[derive(Clone, serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Payload {
        kind: &'static str,
        hwnd: isize,
    }

    let _ = app.emit(
        "ggshell://window-event",
        Payload {
            kind: "input-lang",
            hwnd: target_hwnd,
        },
    );

    let app_follow = app.clone();
    drop(tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(std::time::Duration::from_millis(80));
        let _ = app_follow.emit(
            "ggshell://window-event",
            Payload {
                kind: "input-lang",
                hwnd: target_hwnd,
            },
        );
    }));

    Ok(())
}

struct BrightnessWorkerState {
    pending: Option<u8>,
    shutdown: bool,
}

struct BrightnessCoalescer {
    shared: Arc<(Mutex<BrightnessWorkerState>, Condvar)>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl BrightnessCoalescer {
    fn with_applier<F>(mut applier: F) -> Self
    where
        F: FnMut(u8) + Send + 'static,
    {
        let shared = Arc::new((
            Mutex::new(BrightnessWorkerState {
                pending: None,
                shutdown: false,
            }),
            Condvar::new(),
        ));
        let worker_shared = Arc::clone(&shared);
        let worker = std::thread::Builder::new()
            .name("ggshell-brightness".to_string())
            .spawn(move || {
                let (lock, cv) = &*worker_shared;
                loop {
                    let next_percent = {
                        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
                        while guard.pending.is_none() && !guard.shutdown {
                            guard = cv.wait(guard).unwrap_or_else(|e| e.into_inner());
                        }
                        if guard.shutdown && guard.pending.is_none() {
                            break;
                        }
                        guard.pending.take()
                    };
                    if let Some(pct) = next_percent {
                        applier(pct);
                    }
                }
            })
            .ok();
        Self { shared, worker }
    }

    fn enqueue(&self, percent: u8) {
        let clamped = percent.min(100);
        let (lock, cv) = &*self.shared;
        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        guard.pending = Some(clamped);
        cv.notify_one();
    }
}

impl Drop for BrightnessCoalescer {
    fn drop(&mut self) {
        {
            let (lock, cv) = &*self.shared;
            let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            guard.shutdown = true;
            cv.notify_all();
        }
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
    }
}

fn brightness_coalescer() -> &'static BrightnessCoalescer {
    static WORKER: OnceLock<BrightnessCoalescer> = OnceLock::new();
    WORKER.get_or_init(|| {
        BrightnessCoalescer::with_applier(|percent| {
            // SAFETY: Clamped brightness percentage passed sequentially to shellcore.
            let res = unsafe { ffi::gg_set_display_brightness(percent) };
            if let Err(err) = ffi::check_result(res) {
                eprintln!("[menubar] set_display_brightness({percent}) failed: {err}");
            }
        })
    })
}

#[tauri::command]
pub async fn set_display_brightness(percent: u8) -> AppResult<()> {
    invalidate_system_status_cache();
    brightness_coalescer().enqueue(percent.min(100));
    Ok(())
}

#[tauri::command]
pub async fn media_control(action: String) -> AppResult<()> {
    let code: u32 = match action.as_str() {
        "toggle" => 0,
        "next" => 1,
        "previous" => 2,
        other => {
            return Err(AppError::Invalid(format!(
                "unsupported media control action: {other}"
            )))
        }
    };
    invalidate_system_status_cache();
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: Validated media action code passed to shellcore.
        let res = unsafe { ffi::gg_media_control(code) };
        invalidate_system_status_cache();
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

const RECENT_FOLDERS_CAP: usize = 16;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StoredRecentFolder {
    pub path: String,
    pub visited_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecentFolderStore {
    pub folders: Vec<StoredRecentFolder>,
}

impl RecentFolderStore {
    pub(crate) fn normalize_folder_path(raw: &str) -> Option<String> {
        let mut s = raw.trim().to_string();
        if s.is_empty() {
            return None;
        }
        while s.len() > 3 && (s.ends_with('\\') || s.ends_with('/')) {
            s.pop();
        }
        let bytes = s.as_bytes();
        if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            s.push('\\');
        }
        Some(s)
    }

    pub(crate) fn folder_leaf_label(path: &str) -> String {
        let trimmed = path.trim_end_matches(['\\', '/']);
        if trimmed.is_empty() {
            return path.to_string();
        }
        trimmed
            .rsplit(['\\', '/'])
            .find(|seg| !seg.is_empty())
            .unwrap_or(trimmed)
            .to_string()
    }

    pub(crate) fn record_paths(
        &mut self,
        paths: &[String],
        now_ms: i64,
        promote_existing: bool,
    ) -> bool {
        let mut changed = false;
        for (idx, raw) in paths.iter().enumerate() {
            let Some(norm) = Self::normalize_folder_path(raw) else {
                continue;
            };
            let norm_low = norm.to_lowercase();
            let stamp = now_ms.saturating_sub(idx as i64);
            if let Some(pos) = self
                .folders
                .iter()
                .position(|entry| entry.path.to_lowercase() == norm_low)
            {
                if promote_existing {
                    let already_front = pos == 0;
                    let recent_enough =
                        stamp.saturating_sub(self.folders[pos].visited_ms) < 5_000;
                    if !already_front || !recent_enough {
                        self.folders[pos].visited_ms = stamp.max(self.folders[pos].visited_ms);
                        changed = true;
                    }
                }
            } else {
                let effective_stamp = if promote_existing {
                    stamp
                } else {
                    self.folders
                        .last()
                        .map(|last| last.visited_ms.saturating_sub(1).min(stamp))
                        .unwrap_or(stamp)
                };
                self.folders.push(StoredRecentFolder {
                    path: norm,
                    visited_ms: effective_stamp,
                });
                changed = true;
            }
        }
        if changed {
            self.folders
                .sort_by_key(|entry| std::cmp::Reverse(entry.visited_ms));
            if self.folders.len() > RECENT_FOLDERS_CAP {
                self.folders.truncate(RECENT_FOLDERS_CAP);
            }
        }
        changed
    }

    pub(crate) fn load_from_disk(file: &Path) -> Self {
        let Ok(raw) = std::fs::read_to_string(file) else {
            return Self::default();
        };
        let mut parsed = serde_json::from_str::<Self>(&raw).unwrap_or_default();
        parsed
            .folders
            .sort_by_key(|entry| std::cmp::Reverse(entry.visited_ms));
        if parsed.folders.len() > RECENT_FOLDERS_CAP {
            parsed.folders.truncate(RECENT_FOLDERS_CAP);
        }
        parsed
    }

    pub(crate) fn save_atomic(&self, file: &Path) -> AppResult<()> {
        write_json_atomic(file, self)
    }
}

struct RecentFolderTracker {
    store: Mutex<RecentFolderStore>,
    file_path: std::path::PathBuf,
    sender: std::sync::mpsc::SyncSender<isize>,
}

static RECENT_FOLDER_TRACKER: OnceLock<RecentFolderTracker> = OnceLock::new();

fn current_unix_ms_rust() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn query_open_explorer_folders_sync(focus_hwnd_raw: isize) -> AppResult<Vec<String>> {
    let mut ptr: *mut ffi::GgRecentItem = std::ptr::null_mut();
    let mut count: u32 = 0;
    // SAFETY: Out pointers valid; array freed below via `gg_free_recent_items`.
    let res = unsafe {
        ffi::gg_enumerate_open_explorer_folders(focus_hwnd_raw, &mut ptr, &mut count)
    };
    ffi::check_result(res)?;

    let mut out = Vec::with_capacity(count as usize);
    if !ptr.is_null() && count > 0 {
        // SAFETY: `ptr` holds `count` entries allocated by `shellcore`.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        for item in slice {
            let p = ffi::cstr_array_to_string(&item.path);
            if !p.is_empty() {
                out.push(p);
            }
        }
        // SAFETY: Matches allocation from `gg_enumerate_open_explorer_folders`.
        unsafe { ffi::gg_free_recent_items(ptr) };
    }
    Ok(out)
}

fn record_explorer_folders_into_tracker(
    tracker: &RecentFolderTracker,
    paths: &[String],
    promote_existing: bool,
) {
    if paths.is_empty() {
        return;
    }
    let now_ms = current_unix_ms_rust();
    let snapshot_to_save = {
        let mut guard = tracker.store.lock().unwrap_or_else(|e| e.into_inner());
        if guard.record_paths(paths, now_ms, promote_existing) {
            Some(guard.clone())
        } else {
            None
        }
    };
    if let Some(snapshot) = snapshot_to_save {
        let _ = snapshot.save_atomic(&tracker.file_path);
    }
}

pub(crate) fn init_recent_folder_tracker(app_data_dir: std::path::PathBuf) {
    if RECENT_FOLDER_TRACKER.get().is_some() {
        return;
    }
    let file_path = app_data_dir.join("recent-folders.json");
    let store = RecentFolderStore::load_from_disk(&file_path);
    let (tx, rx) = std::sync::mpsc::sync_channel::<isize>(32);
    let tracker = RecentFolderTracker {
        store: Mutex::new(store),
        file_path,
        sender: tx,
    };
    if RECENT_FOLDER_TRACKER.set(tracker).is_err() {
        return;
    }

    let _ = std::thread::Builder::new()
        .name("ggshell-recent-folders".into())
        .spawn(move || {
            if let Some(t) = RECENT_FOLDER_TRACKER.get() {
                if let Ok(all_open) = query_open_explorer_folders_sync(0) {
                    record_explorer_folders_into_tracker(t, &all_open, false);
                }
                if let Ok(fg_open) = query_open_explorer_folders_sync(-1) {
                    record_explorer_folders_into_tracker(t, &fg_open, true);
                }
            }
            while let Ok(first_hwnd) = rx.recv() {
                std::thread::sleep(std::time::Duration::from_millis(90));
                let mut latest_hwnd = first_hwnd;
                while let Ok(next_hwnd) = rx.try_recv() {
                    if next_hwnd != 0 {
                        latest_hwnd = next_hwnd;
                    }
                }
                if latest_hwnd == 0 {
                    continue;
                }
                if let Some(t) = RECENT_FOLDER_TRACKER.get() {
                    if let Ok(paths) = query_open_explorer_folders_sync(latest_hwnd) {
                        record_explorer_folders_into_tracker(t, &paths, true);
                    }
                }
            }
        });
}

pub(crate) fn notify_window_event_for_recent_folders(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    if let Some(tracker) = RECENT_FOLDER_TRACKER.get() {
        let _ = tracker.sender.try_send(hwnd);
    }
}

fn read_os_recent_items_sync() -> AppResult<Vec<RecentItemDto>> {
    let mut ptr: *mut ffi::GgRecentItem = std::ptr::null_mut();
    let mut count: u32 = 0;
    // SAFETY: Out pointers valid; array freed below via `gg_free_recent_items`.
    let res = unsafe { ffi::gg_enumerate_recent_items(&mut ptr, &mut count) };
    ffi::check_result(res)?;

    let mut out = Vec::with_capacity(count as usize);
    if !ptr.is_null() && count > 0 {
        // SAFETY: `ptr` holds `count` entries allocated by `shellcore`.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        for item in slice {
            let path = ffi::cstr_array_to_string(&item.path);
            let is_folder = std::path::Path::new(&path).is_dir();
            out.push(RecentItemDto {
                label: ffi::cstr_array_to_string(&item.label),
                path,
                is_app: item.is_app != 0,
                is_folder,
                modified_ms: item.modified_ms,
            });
        }
        // SAFETY: Matches allocation from `gg_enumerate_recent_items`.
        unsafe { ffi::gg_free_recent_items(ptr) };
    }
    Ok(out)
}

pub(crate) fn enumerate_recent_items_sync() -> AppResult<Vec<RecentItemDto>> {
    if let Some(tracker) = RECENT_FOLDER_TRACKER.get() {
        if let Ok(fg_paths) = query_open_explorer_folders_sync(-1) {
            record_explorer_folders_into_tracker(tracker, &fg_paths, true);
        }
        if let Ok(all_paths) = query_open_explorer_folders_sync(0) {
            record_explorer_folders_into_tracker(tracker, &all_paths, false);
        }
    }

    let os_items = read_os_recent_items_sync()?;
    let tracked_folders: Vec<StoredRecentFolder> = if let Some(tracker) = RECENT_FOLDER_TRACKER.get() {
        let guard = tracker.store.lock().unwrap_or_else(|e| e.into_inner());
        guard.folders.clone()
    } else {
        let now_ms = current_unix_ms_rust();
        query_open_explorer_folders_sync(0)
            .unwrap_or_default()
            .into_iter()
            .enumerate()
            .map(|(idx, path)| StoredRecentFolder {
                path,
                visited_ms: now_ms.saturating_sub(idx as i64),
            })
            .collect()
    };

    let mut merged: Vec<RecentItemDto> = Vec::with_capacity(os_items.len() + tracked_folders.len());
    let mut index_by_norm: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();

    for folder in tracked_folders {
        let Some(norm) = RecentFolderStore::normalize_folder_path(&folder.path) else {
            continue;
        };
        if !std::path::Path::new(&norm).is_dir() {
            continue;
        }
        let key = norm.to_lowercase();
        if let Some(&idx) = index_by_norm.get(&key) {
            if folder.visited_ms > merged[idx].modified_ms {
                merged[idx].modified_ms = folder.visited_ms;
            }
            merged[idx].is_folder = true;
            continue;
        }
        index_by_norm.insert(key, merged.len());
        merged.push(RecentItemDto {
            label: RecentFolderStore::folder_leaf_label(&norm),
            path: norm,
            is_app: false,
            is_folder: true,
            modified_ms: folder.visited_ms,
        });
    }

    for item in os_items {
        let key = RecentFolderStore::normalize_folder_path(&item.path)
            .unwrap_or_else(|| item.path.clone())
            .to_lowercase();
        if let Some(&idx) = index_by_norm.get(&key) {
            if item.modified_ms > merged[idx].modified_ms {
                merged[idx].modified_ms = item.modified_ms;
            }
            if item.is_folder {
                merged[idx].is_folder = true;
            }
            continue;
        }
        index_by_norm.insert(key, merged.len());
        merged.push(item);
    }

    merged.sort_by_key(|item| std::cmp::Reverse(item.modified_ms));
    Ok(merged)
}

#[tauri::command]
pub async fn enumerate_recent_items() -> AppResult<Vec<RecentItemDto>> {
    tauri::async_runtime::spawn_blocking(enumerate_recent_items_sync)
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn send_app_shortcut(
    target_hwnd: isize,
    ctrl: bool,
    alt: bool,
    shift: bool,
    win: bool,
    vk_code: u16,
) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: Native validates target HWND and filters injected hook input.
        let res = unsafe {
            ffi::gg_send_shortcut_to_hwnd(
                target_hwnd,
                u8::from(ctrl),
                u8::from(alt),
                u8::from(shift),
                u8::from(win),
                vk_code,
            )
        };
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn execute_window_command(hwnd: isize, command: String) -> AppResult<()> {
    let code: u32 = match command.as_str() {
        "minimize" => 0,
        "zoom" => 1,
        "bring-all" => 2,
        "show-all" => 3,
        "tile-fill" => 4,
        "tile-center" => 5,
        "tile-left" => 6,
        "tile-right" => 7,
        "tile-top" => 8,
        "tile-bottom" => 9,
        "tile-top-left" => 10,
        "tile-top-right" => 11,
        "tile-bottom-left" => 12,
        "tile-bottom-right" => 13,
        other => {
            return Err(AppError::Invalid(format!(
                "unsupported window command: {other}"
            )))
        }
    };
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: Native validates target HWND (not required for `show-all`).
        let res = unsafe { ffi::gg_window_command(hwnd, code) };
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub async fn open_system_action(
    app: AppHandle,
    action: String,
    arg: Option<String>,
) -> AppResult<()> {
    let allowed = matches!(
        action.as_str(),
        "about-pc"
            | "system-info"
            | "system-settings"
            | "store"
            | "network-settings"
            | "power-settings"
            | "sound-settings"
            | "bluetooth-settings"
            | "display-settings"
            | "keyboard-settings"
            | "datetime-settings"
            | "nearby-share"
            | "task-view"
            | "screen-mirroring"
            | "focus-settings"
            | "empty-trash"
            | "show-desktop"
            | "open-folder"
            | "open-path"
            | "app-properties"
            | "reveal-in-explorer"
            | "lock"
            | "sleep"
            | "logoff"
            | "restart"
            | "shutdown"
    );
    if !allowed {
        return Err(AppError::Invalid(format!(
            "unsupported system action: {action}"
        )));
    }
    if action == "open-folder" {
        let valid_folder = matches!(
            arg.as_deref(),
            Some(
                "home"
                    | "desktop"
                    | "documents"
                    | "downloads"
                    | "recents"
                    | "applications"
                    | "utilities"
                    | "computer"
                    | "network"
                    | "trash"
            )
        );
        if !valid_folder {
            return Err(AppError::Invalid(format!(
                "unsupported folder key: {:?}",
                arg
            )));
        }
    }
    if matches!(action.as_str(), "app-properties" | "reveal-in-explorer") {
        let path_ok = arg
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some_and(|p| std::path::Path::new(p).exists());
        if !path_ok {
            return Err(AppError::Invalid(format!(
                "existing path required for {action}: {:?}",
                arg
            )));
        }
    }
    if action == "empty-trash" {
        return crate::commands::empty_recycle_bin(app).await.map(|_| ());
    }
    let c_action = ffi::to_cstring(&action)?;
    let arg_str = arg.unwrap_or_default();
    let c_arg = ffi::to_cstring(&arg_str)?;
    let arg_ptr = if arg_str.is_empty() {
        std::ptr::null()
    } else {
        c_arg.as_ptr()
    };
    // SAFETY: Valid NUL-terminated UTF-8 pointers against allowlisted action names.
    let res = unsafe { ffi::gg_open_system_action(c_action.as_ptr(), arg_ptr) };
    ffi::check_result(res)
}

#[tauri::command]
pub async fn set_menubar_appbar(
    app: AppHandle,
    monitor_index: usize,
    thickness_px: i32,
    enabled: bool,
) -> AppResult<Vec<MonitorSnapshotDto>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?;
        let appbar_id = MENUBAR_APPBAR_BASE_ID + (monitor_index as u32);
        if enabled {
            let mons = read_monitors_internal()?;
            let mon = mons
                .get(monitor_index)
                .ok_or_else(|| AppError::Invalid(format!("invalid monitor index: {monitor_index}")))?;
            let mon_h = (mon.bottom - mon.top).max(64);
            let clamped = thickness_px.clamp(16, (mon_h / 6).max(24));

            let mut out_l = 0;
            let mut out_t = 0;
            let mut out_r = 0;
            let mut out_b = 0;
            // SAFETY: `edge = 1` (`ABE_TOP`), valid out pointers, monitor-bounded rect.
            let res = unsafe {
                ffi::gg_appbar_set(
                    appbar_id,
                    1,
                    mon.left,
                    mon.top,
                    mon.right,
                    mon.top + clamped,
                    &mut out_l,
                    &mut out_t,
                    &mut out_r,
                    &mut out_b,
                )
            };
            ffi::check_result(res)?;
            if let Ok(mut guard) = state.menubar_appbar_monitors.lock() {
                guard.insert(monitor_index);
            }
        } else {
            let should_remove = state
                .menubar_appbar_monitors
                .lock()
                .ok()
                .is_some_and(|mut g| g.remove(&monitor_index));
            if should_remove {
                // SAFETY: Removes previously registered top AppBar ID.
                let res = unsafe { ffi::gg_appbar_remove(appbar_id) };
                ffi::check_result(res)?;
            }
        }
        read_monitors_internal()
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

pub fn ensure_menubar_overlay_windows_internal(
    app: &AppHandle,
    visible: bool,
    bar_height_logical: f64,
) -> AppResult<Vec<usize>> {
    let mons = read_monitors_internal()?;
    let mut active_indices = Vec::new();
    let clamped_h = bar_height_logical.clamp(24.0, 48.0);

    for mon in &mons {
        let label = format!("menubar-{}", mon.index);
        if !visible {
            if let Some(win) = app.get_webview_window(&label) {
                let hwnd = hwnd_from_webview(&win)?;
                // SAFETY: Valid window handle hidden without destroying webview.
                let _ = unsafe { ffi::gg_position_window(hwnd, mon.left, mon.top, 64, 4, 0, 0) };
            }
            continue;
        }

        let win = match app.get_webview_window(&label) {
            Some(existing) => existing,
            None => {
                let url = format!("index.html?window=menubar&monitor={}", mon.index);
                let built = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
                    .initialization_script(DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
                    .title(format!("GGShell Menu Bar ({})", mon.index))
                    .inner_size(800.0, clamped_h)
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
                // SAFETY: Non-activating tool window prevents focus stealing.
                let res = unsafe { ffi::gg_make_window_non_activating(hwnd, 1) };
                ffi::check_result(res)?;
                built
            }
        };

        let scale = (mon.dpi_x.max(96) as f64) / 96.0;
        let width = (mon.right - mon.left).max(64);
        let height = (clamped_h * scale).round() as i32;
        let hwnd = hwnd_from_webview(&win)?;
        // SAFETY: Positioned non-activating across the top edge of `mon`.
        let res = unsafe { ffi::gg_position_window(hwnd, mon.left, mon.top, width, height, 1, 1) };
        ffi::check_result(res)?;
        active_indices.push(mon.index);
    }

    if visible {
        crate::commands::ensure_game_dock_hotkey_registered(app);
        ensure_tray_monitor_started(app);
    }

    Ok(active_indices)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayIconDto {
    pub id: String,
    pub owner_hwnd: isize,
    pub uid: u32,
    pub pid: u32,
    pub tooltip: String,
    pub app_name: String,
    pub exe_path: String,
    pub icon_data_url: Option<String>,
}

static TRAY_APP_HANDLE: OnceLock<Box<AppHandle>> = OnceLock::new();
static TRAY_MONITOR_STARTED: AtomicBool = AtomicBool::new(false);

unsafe extern "C" fn on_native_tray_changed(generation: u64, user_data: *mut std::ffi::c_void) {
    if user_data.is_null() {
        return;
    }
    let handle = &*(user_data as *const AppHandle);
    let _ = handle.emit("ggshell://tray-icons-changed", generation);
}

pub fn ensure_tray_monitor_started(app: &AppHandle) {
    if TRAY_MONITOR_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    let boxed = TRAY_APP_HANDLE.get_or_init(|| Box::new(app.clone()));
    let ud = (&**boxed as *const AppHandle) as *mut std::ffi::c_void;
    // SAFETY: `ud` points to `'static` leaked `Box<AppHandle>`.
    let res = unsafe { ffi::gg_start_tray_monitor(Some(on_native_tray_changed), ud) };
    if res.code != 0 {
        TRAY_MONITOR_STARTED.store(false, Ordering::Release);
    }
}

fn enumerate_tray_icons_sync() -> AppResult<Vec<TrayIconDto>> {
    let mut ptr: *mut ffi::GgTrayIconInfo = std::ptr::null_mut();
    let mut count: u32 = 0;
    // SAFETY: Valid out pointers; always freed via `gg_free_tray_icons` when `ptr` is non-null.
    let res = unsafe { ffi::gg_enumerate_tray_icons(&mut ptr, &mut count) };
    if res.code != 0 {
        if !ptr.is_null() {
            // SAFETY: Allocated by `gg_enumerate_tray_icons`.
            unsafe { ffi::gg_free_tray_icons(ptr, count) };
        }
        return ffi::check_result(res).map(|_| Vec::new());
    }

    let mut out = Vec::with_capacity(count as usize);
    if !ptr.is_null() && count > 0 {
        // SAFETY: `ptr` points to `count` initialized `GgTrayIconInfo` entries.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        for item in slice {
            let icon_data_url = if !item.icon_png.is_null() && item.icon_png_len > 0 {
                // SAFETY: `icon_png` is valid for `icon_png_len` bytes until `gg_free_tray_icons`.
                let bytes = unsafe {
                    std::slice::from_raw_parts(item.icon_png, item.icon_png_len as usize)
                };
                Some(format!("data:image/png;base64,{}", encode_base64(bytes)))
            } else {
                None
            };
            out.push(TrayIconDto {
                id: ffi::cstr_array_to_string(&item.id),
                owner_hwnd: item.owner_hwnd,
                uid: item.uid,
                pid: item.pid,
                tooltip: ffi::cstr_array_to_string(&item.tooltip),
                app_name: ffi::cstr_array_to_string(&item.app_name),
                exe_path: ffi::cstr_array_to_string(&item.exe_path),
                icon_data_url,
            });
        }
    }
    if !ptr.is_null() {
        // SAFETY: Allocated by `gg_enumerate_tray_icons`.
        unsafe { ffi::gg_free_tray_icons(ptr, count) };
    }
    Ok(out)
}

#[tauri::command]
pub async fn enumerate_tray_icons() -> AppResult<Vec<TrayIconDto>> {
    tauri::async_runtime::spawn_blocking(enumerate_tray_icons_sync)
        .await
        .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn interact_tray_icon(
    id: String,
    action: String,
    screen_x: i32,
    screen_y: i32,
    rect_left: i32,
    rect_top: i32,
    rect_right: i32,
    rect_bottom: i32,
) -> AppResult<()> {
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return Err(AppError::Invalid("tray icon id cannot be empty".into()));
    }
    let action_code: u32 = match action.as_str() {
        "left" => 0,
        "double-left" => 1,
        "right" => 2,
        "middle" => 3,
        other => {
            return Err(AppError::Invalid(format!(
                "invalid tray icon action: {other}"
            )))
        }
    };
    let c_id = ffi::to_cstring(trimmed)?;
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: `c_id` is valid null-terminated UTF-8.
        let res = unsafe {
            ffi::gg_tray_icon_interact(
                c_id.as_ptr(),
                action_code,
                screen_x,
                screen_y,
                rect_left,
                rect_top,
                rect_right,
                rect_bottom,
            )
        };
        ffi::check_result(res)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

#[tauri::command]
pub fn refresh_tray_icons() -> AppResult<()> {
    // SAFETY: Posts refresh message to tray monitor thread if running.
    let res = unsafe { ffi::gg_tray_refresh_icons() };
    ffi::check_result(res)
}

#[tauri::command]
pub async fn ensure_menubar_overlay_windows(
    app: AppHandle,
    visible: bool,
    bar_height_logical: Option<f64>,
) -> AppResult<Vec<usize>> {
    ensure_menubar_overlay_windows_internal(&app, visible, bar_height_logical.unwrap_or(24.0))
}

unsafe extern "C" fn on_native_outside_click(
    screen_x: i32,
    screen_y: i32,
    user_data: *mut std::ffi::c_void,
) {
    if user_data.is_null() {
        return;
    }
    let handle = &*(user_data as *const AppHandle);
    let _ = handle.emit(
        "ggshell://menu-outside-click",
        OutsideClickPayload { screen_x, screen_y },
    );
}

static OUTSIDE_CLICK_APP_HANDLE: OnceLock<Box<AppHandle>> = OnceLock::new();

fn update_outside_click_watch(app: &AppHandle, enabled: bool) -> AppResult<()> {
    if !enabled {
        // SAFETY: Disables native outside-click watch cleanly.
        let res = unsafe {
            ffi::gg_set_menu_outside_click_watch(0, std::ptr::null(), 0, None, std::ptr::null_mut())
        };
        return ffi::check_result(res);
    }

    let boxed = OUTSIDE_CLICK_APP_HANDLE.get_or_init(|| Box::new(app.clone()));
    let ud = (&**boxed as *const AppHandle) as *mut std::ffi::c_void;

    let mut exclude_hwnds = Vec::new();
    for (label, win) in app.webview_windows() {
        if label == "popover" || label == "dock" || label.starts_with("menubar-") {
            if let Ok(hwnd) = hwnd_from_webview(&win) {
                exclude_hwnds.push(hwnd);
            }
        }
    }

    let count = u32::try_from(exclude_hwnds.len()).unwrap_or(0);
    let ptr = if count == 0 {
        std::ptr::null()
    } else {
        exclude_hwnds.as_ptr()
    };

    // SAFETY: `ud` points to `'static` leaked `Box<AppHandle>`, `ptr` valid for `count` items.
    let res = unsafe {
        ffi::gg_set_menu_outside_click_watch(1, ptr, count, Some(on_native_outside_click), ud)
    };
    ffi::check_result(res)
}

#[tauri::command]
pub async fn set_menu_interaction_watch(
    app: AppHandle,
    enabled: bool,
    swallow_all_typing: bool,
) -> AppResult<()> {
    let swallow_mode = if swallow_all_typing { 2 } else { 1 };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?;
        set_menu_keyboard_hook_mode_internal(&app, &state, enabled, swallow_mode)?;
        update_outside_click_watch(&app, enabled)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?
}

pub fn compute_shell_popover_host_rect(
    kind: &str,
    anchor_x: i32,
    anchor_bottom: i32,
    anchor_right: i32,
    mon: &MonitorSnapshotDto,
) -> ShellPopoverHostRect {
    let scale = (mon.dpi_x.max(96) as f64) / 96.0;
    let mon_w = (mon.right - mon.left).max(160);
    let mon_h = (mon.bottom - mon.top).max(160);

    let (logical_w, logical_h, raw_left, raw_top) = if kind == "menubar-menu" {
        let w = 840.0;
        let h = 680.0;
        let left_offset = (280.0 * scale).round() as i32;
        (w, h, anchor_x - left_offset, anchor_bottom)
    } else if kind == "spotlight" {
        let pad_x = 28.0;
        let pad_bottom = 48.0;
        let padded_w = 560.0 + pad_x * 2.0;
        let padded_h = 468.0 + pad_bottom;
        let host_w_est = ((padded_w * scale).round() as i32).min(mon_w).max(64);
        (
            padded_w,
            padded_h,
            mon.left + (mon_w - host_w_est) / 2,
            anchor_bottom + (12.0 * scale).round() as i32,
        )
    } else {
        let (w, h) = match kind {
            "calendar" => (324.0, 424.0),
            "network" => (324.0, 174.0),
            "battery" => (284.0, 250.0),
            "sound" => (324.0, 366.0),
            "display" => (292.0, 190.0),
            "bluetooth" => (296.0, 320.0),
            "input-source" => (324.0, 274.0),
            "tray-drawer" => (256.0, 224.0),
            "overflow" => (264.0, 120.0),
            "control-center" => (324.0, 720.0),
            _ => (340.0, 340.0),
        };
        let pad_x = 28.0;
        let pad_bottom = 48.0;
        let padded_w = w + pad_x * 2.0;
        let padded_h = h + pad_bottom;
        let px_padded_w = (padded_w * scale).round() as i32;
        (
            padded_w,
            padded_h,
            anchor_right - px_padded_w
                + (pad_x * scale).round() as i32
                + (8.0 * scale).round() as i32,
            anchor_bottom,
        )
    };

    let host_w = ((logical_w * scale).round() as i32).min(mon_w).max(64);
    let host_h = ((logical_h * scale).round() as i32).min(mon_h).max(64);

    let max_left = mon.left + (mon_w - host_w).max(0);
    let max_top = mon.top + (mon_h - host_h).max(0);
    let left = raw_left.clamp(mon.left, max_left);
    let top = raw_top.clamp(mon.top, max_top);

    ShellPopoverHostRect {
        left,
        top,
        width: host_w,
        height: host_h,
        scale,
    }
}

#[tauri::command]
pub async fn open_shell_popover(
    app: AppHandle,
    mut payload: serde_json::Value,
) -> AppResult<ShellPopoverHostRect> {
    let kind = payload
        .get("kind")
        .and_then(|v| v.as_str())
        .unwrap_or("menubar-menu")
        .to_string();
    let anchor_x = payload
        .get("anchorScreenX")
        .and_then(|v| v.as_f64())
        .unwrap_or(24.0)
        .round() as i32;
    let anchor_right = payload
        .get("anchorScreenRight")
        .and_then(|v| v.as_f64())
        .unwrap_or(anchor_x as f64 + 120.0)
        .round() as i32;
    let anchor_bottom = payload
        .get("anchorScreenBottom")
        .and_then(|v| v.as_f64())
        .unwrap_or(24.0)
        .round() as i32;
    let requested_mon_idx = payload.get("monitorIndex").and_then(|v| v.as_u64());

    let win = get_or_create_popover_window(&app)?;
    let hwnd = hwnd_from_webview(&win)?;

    let app_for_worker = app.clone();
    let (host_rect, reveal_seq) = tauri::async_runtime::spawn_blocking(move || {
        let state = app_for_worker
            .try_state::<AppState>()
            .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?;
        let mons = read_monitors_internal()?;
        let requested_mon =
            requested_mon_idx.and_then(|idx| mons.iter().find(|m| m.index == idx as usize));
        let target_mon = requested_mon
            .or_else(|| {
                mons.iter().find(|m| {
                    anchor_x >= m.left
                        && anchor_x <= m.right
                        && anchor_bottom >= m.top
                        && anchor_bottom <= m.bottom
                })
            })
            .or_else(|| mons.iter().find(|m| m.is_primary))
            .or_else(|| mons.first())
            .ok_or_else(|| AppError::Invalid("no monitor available for shell popover".into()))?;

        let host_rect =
            compute_shell_popover_host_rect(&kind, anchor_x, anchor_bottom, anchor_right, target_mon);
        let reveal_seq = begin_cloaked_popover_transition(&state, hwnd);

        // SAFETY: Positioned cloaked, non-activating, and topmost until frontend commits the new popover frame.
        let res = unsafe {
            ffi::gg_position_window(
                hwnd,
                host_rect.left,
                host_rect.top,
                host_rect.width,
                host_rect.height,
                1,
                1,
            )
        };
        ffi::check_result(res)?;
        Ok::<_, AppError>((host_rect, reveal_seq))
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;

    if let Some(obj) = payload.as_object_mut() {
        obj.insert(
            "_hostRect".to_string(),
            serde_json::to_value(host_rect).unwrap_or(serde_json::Value::Null),
        );
        obj.insert("_revealSeq".to_string(), serde_json::json!(reveal_seq));
        obj.remove("_backdrop");
    }

    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut dock_guard) = state.pending_dock_menu.lock() {
            *dock_guard = None;
        }
        if let Ok(mut ghost_guard) = state.pending_dock_drag_ghost.lock() {
            *ghost_guard = None;
        }
        if let Ok(mut guard) = state.pending_shell_popover.lock() {
            *guard = Some(payload.clone());
        }
    }

    let _ = app.emit("ggshell://shell-popover", payload);
    spawn_popover_reveal_fallback(app, reveal_seq);
    Ok(host_rect)
}

#[tauri::command]
pub fn get_pending_shell_popover(state: tauri::State<'_, AppState>) -> Option<serde_json::Value> {
    state
        .pending_shell_popover
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

#[tauri::command]
pub async fn begin_close_shell_popover(
    app: AppHandle,
    seq: Option<u64>,
    close_anim: Option<PopoverCloseAnimDto>,
) -> AppResult<()> {
    if let Some(state) = app.try_state::<AppState>() {
        if let Some(expected) = seq {
            if state
                .popover_reveal_seq
                .load(std::sync::atomic::Ordering::Acquire)
                != expected
            {
                return Ok(());
            }
        }
        if let Ok(mut guard) = state.pending_shell_popover.lock() {
            *guard = None;
        }
        if let Ok(mut dock_guard) = state.pending_dock_menu.lock() {
            *dock_guard = None;
        }
        if let Ok(mut ghost_guard) = state.pending_dock_drag_ghost.lock() {
            *ghost_guard = None;
        }
    }
    let _ = app.emit("ggshell://shell-popover-closing", ());

    tauri::async_runtime::spawn_blocking(move || {
        if let Some(state) = app.try_state::<AppState>() {
            let _ = set_menu_keyboard_hook_mode_internal(&app, &state, false, 0);
        }
        let _ = update_outside_click_watch(&app, false);
        if let Some(win) = app.get_webview_window("popover") {
            if let Ok(hwnd) = hwnd_from_webview(&win) {
                let native_anim = close_anim.as_ref().map(PopoverCloseAnimDto::to_ffi);
                let anim_ptr = native_anim
                    .as_ref()
                    .map_or(std::ptr::null(), std::ptr::from_ref);
                // SAFETY: Plays synchronized DirectComposition shrink/fade animation on companion blur HWND.
                unsafe {
                    let _ = ffi::gg_play_window_backdrop_close_animation(hwnd, anim_ptr);
                }
            }
        }
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))?;
    Ok(())
}

#[tauri::command]
pub async fn request_close_shell_popover(app: AppHandle) -> AppResult<()> {
    let seq = app
        .try_state::<AppState>()
        .map_or(0, |st| {
            st.popover_reveal_seq
                .load(std::sync::atomic::Ordering::Acquire)
        });
    let _ = app.emit("ggshell://shell-popover-close-request", seq);

    let app_hooks = app.clone();
    drop(tauri::async_runtime::spawn_blocking(move || {
        if let Some(state) = app_hooks.try_state::<AppState>() {
            let _ = set_menu_keyboard_hook_mode_internal(&app_hooks, &state, false, 0);
        }
        let _ = update_outside_click_watch(&app_hooks, false);

        std::thread::sleep(std::time::Duration::from_millis(360));
        if let Some(st) = app_hooks.try_state::<AppState>() {
            if st
                .popover_reveal_seq
                .load(std::sync::atomic::Ordering::Acquire)
                == seq
                && !st
                    .popover_cloaked
                    .load(std::sync::atomic::Ordering::Acquire)
            {
                if let Ok(mut guard) = st.pending_shell_popover.lock() {
                    *guard = None;
                }
                if let Ok(mut dock_guard) = st.pending_dock_menu.lock() {
                    *dock_guard = None;
                }
                if let Ok(mut ghost_guard) = st.pending_dock_drag_ghost.lock() {
                    *ghost_guard = None;
                }
                let _ = hide_and_cloak_popover(&app_hooks, &st);
                let _ = app_hooks.emit("ggshell://shell-popover-closed", ());
            }
        }
    }));
    Ok(())
}

#[tauri::command]
pub async fn close_shell_popover(
    app: AppHandle,
    expected_seq: Option<u64>,
) -> AppResult<()> {
    if let Some(state) = app.try_state::<AppState>() {
        if let Some(seq) = expected_seq {
            if state
                .popover_reveal_seq
                .load(std::sync::atomic::Ordering::Acquire)
                != seq
            {
                return Ok(());
            }
        }
        if let Ok(mut guard) = state.pending_shell_popover.lock() {
            *guard = None;
        }
        if let Ok(mut dock_guard) = state.pending_dock_menu.lock() {
            *dock_guard = None;
        }
        if let Ok(mut ghost_guard) = state.pending_dock_drag_ghost.lock() {
            *ghost_guard = None;
        }
    }
    let app_worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app_worker
            .try_state::<AppState>()
            .ok_or_else(|| AppError::Invalid("app state unavailable".into()))?;
        let _ = set_menu_keyboard_hook_mode_internal(&app_worker, &state, false, 0);
        let _ = update_outside_click_watch(&app_worker, false);
        hide_and_cloak_popover(&app_worker, &state)
    })
    .await
    .map_err(|e| AppError::Invalid(format!("worker join failed: {e}")))??;
    let _ = app.emit("ggshell://shell-popover-closed", ());
    Ok(())
}

#[tauri::command]
pub async fn open_settings_window(app: AppHandle, pane: Option<String>) -> AppResult<()> {
    let target_pane = match pane.as_deref() {
        Some("dock") => "dock",
        Some("menubar") => "menubar",
        Some("tray") => "tray",
        Some("customization") => "customization",
        Some("language") => "language",
        _ => "appearance",
    };

    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = app.emit("ggshell://settings-pane", target_pane);
        return Ok(());
    }

    let url = format!("index.html?window=settings&pane={target_pane}");
    let win = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App(url.into()))
        .initialization_script(DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
        .title("System Settings")
        .inner_size(940.0, 680.0)
        .min_inner_size(780.0, 520.0)
        .transparent(true)
        .decorations(false)
        .shadow(true)
        .center()
        .visible(true)
        .build()?;
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
pub async fn open_force_quit_window(app: AppHandle) -> AppResult<()> {
    if let Some(win) = app.get_webview_window("force-quit") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        &app,
        "force-quit",
        WebviewUrl::App("index.html?window=force-quit".into()),
    )
    .initialization_script(DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
    .title("Force Quit Applications")
    .inner_size(420.0, 390.0)
    .resizable(false)
    .transparent(true)
    .decorations(false)
    .always_on_top(true)
    .shadow(true)
    .center()
    .visible(true)
    .build()?;
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
pub async fn open_power_dialog_window(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    kind: String,
    username: Option<String>,
) -> AppResult<()> {
    let valid_kind = match kind.as_str() {
        "restart" | "shutdown" | "logoff" => kind,
        other => {
            return Err(AppError::Invalid(format!(
                "invalid power dialog kind: {other}"
            )))
        }
    };
    let payload = serde_json::json!({
        "kind": valid_kind,
        "username": username.unwrap_or_else(|| "User".to_string()),
    });
    if let Ok(mut guard) = state.pending_power_dialog.lock() {
        *guard = Some(payload.clone());
    }

    if let Some(win) = app.get_webview_window("power-dialog") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = app.emit("ggshell://power-dialog", payload);
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        &app,
        "power-dialog",
        WebviewUrl::App("index.html?window=power-dialog".into()),
    )
    .initialization_script(DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
    .title("GGShell Power Confirmation")
    .inner_size(450.0, 210.0)
    .resizable(false)
    .transparent(true)
    .decorations(false)
    .always_on_top(true)
    .shadow(true)
    .center()
    .visible(true)
    .build()?;
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
pub fn get_pending_power_dialog(state: tauri::State<'_, AppState>) -> Option<serde_json::Value> {
    state
        .pending_power_dialog
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

#[tauri::command]
pub fn close_aux_window(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    label: String,
) -> AppResult<()> {
    let allowed = matches!(label.as_str(), "settings" | "force-quit" | "power-dialog");
    if !allowed {
        return Err(AppError::Invalid(format!(
            "refusing to close non-aux window: {label}"
        )));
    }
    if label == "power-dialog" {
        if let Ok(mut guard) = state.pending_power_dialog.lock() {
            *guard = None;
        }
    }
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
pub fn minimize_aux_window(app: AppHandle, label: String) -> AppResult<()> {
    let allowed = matches!(label.as_str(), "settings" | "force-quit" | "power-dialog");
    if !allowed {
        return Err(AppError::Invalid(format!(
            "refusing to minimize non-aux window: {label}"
        )));
    }
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.minimize();
    }
    Ok(())
}

#[tauri::command]
pub fn quit_ggshell(app: AppHandle, state: tauri::State<'_, AppState>) -> AppResult<()> {
    let _ = set_menu_keyboard_hook_mode_internal(&app, &state, false, 0);
    let _ = update_outside_click_watch(&app, false);
    // SAFETY: Release AppBars and native hooks explicitly before restoring taskbar and exiting cleanly with code 0.
    unsafe {
        ffi::gg_stop_window_tracker();
        ffi::gg_stop_tray_monitor();
        ffi::gg_appbar_remove_all();
    }
    let flag_file = state.app_data_dir.join("taskbar_hidden.flag");
    ffi::restore_taskbar_safe(&flag_file);
    app.exit(0);
    Ok(())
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
    fn shell_settings_normalizes_bounds_and_roundtrips_atomically() {
        let dirty = ShellSettingsDto {
            version: 99,
            liquid_glass: 2.5,
            theme_preference: "neon".into(),
            menu_bar_autohide: "sometimes".into(),
            wallpaper_id: "   ".into(),
            language: "de".into(),
            ..ShellSettingsDto::default()
        };
        let norm = normalize_shell_settings(dirty);
        assert_eq!(norm.version, 1);
        assert_eq!(norm.liquid_glass, 1.0);
        assert_eq!(norm.theme_preference, "auto");
        assert_eq!(norm.menu_bar_autohide, "fullscreen");
        assert_eq!(norm.wallpaper_id, "golden-gate-sunlit");
        assert_eq!(norm.language, "en");

        let dir =
            std::env::temp_dir().join(format!("ggshell-settings-test-{}", std::process::id()));
        let path = dir.join("settings.json");
        write_json_atomic(&path, &norm).expect("atomic settings write succeeds");
        let loaded = read_or_seed_shell_settings(&path);
        assert_eq!(loaded, norm);

        for lang in ["uk", "ru"] {
            let localized = normalize_shell_settings(ShellSettingsDto {
                language: lang.into(),
                ..ShellSettingsDto::default()
            });
            assert_eq!(localized.language, lang);
            write_json_atomic(&path, &localized).expect("localized settings write succeeds");
            let reloaded = read_or_seed_shell_settings(&path);
            assert_eq!(reloaded.language, lang);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn compute_shell_popover_host_rect_clamps_to_monitor_edges_and_scales_dpi() {
        let mon100 = sample_monitor(96);
        let r_apple = compute_shell_popover_host_rect("menubar-menu", 8, 24, 38, &mon100);
        assert_eq!(r_apple.left, 0);
        assert_eq!(r_apple.top, 24);
        assert!(r_apple.left + r_apple.width <= mon100.right);

        let r_right = compute_shell_popover_host_rect("battery", 1880, 24, 1916, &mon100);
        assert!(r_right.left >= 0);
        assert_eq!(r_right.top, 24);
        assert!(r_right.left + r_right.width <= mon100.right);

        let mon200 = sample_monitor(192);
        let r_200 = compute_shell_popover_host_rect("calendar", 1700, 48, 1900, &mon200);
        assert_eq!(r_200.scale, 2.0);
        assert_eq!(r_200.top, 48);
        assert!(r_200.width > r_right.width);

        let mon_sec_150 = MonitorSnapshotDto {
            index: 1,
            left: 1920,
            top: 120,
            right: 4480,
            bottom: 1560,
            work_left: 1920,
            work_top: 120,
            work_right: 4480,
            work_bottom: 1560,
            is_primary: false,
            ..sample_monitor(144)
        };
        let r_sec = compute_shell_popover_host_rect("sound", 4460, 156, 4480, &mon_sec_150);
        assert_eq!(r_sec.scale, 1.5);
        assert!(r_sec.left >= mon_sec_150.left);
        assert!(r_sec.left + r_sec.width <= mon_sec_150.right);
        assert!(r_sec.top >= mon_sec_150.top);
        assert!(r_sec.top + r_sec.height <= mon_sec_150.bottom);

        let r_cc = compute_shell_popover_host_rect("control-center", 1800, 24, 1840, &mon100);
        assert!(r_cc.left >= mon100.left);
        assert!(r_cc.left + r_cc.width <= mon100.right);
        assert_eq!(r_cc.top, 24);

        let r_spot = compute_shell_popover_host_rect("spotlight", 1760, 24, 1790, &mon100);
        assert_eq!(r_spot.left, (mon100.right - r_spot.width) / 2);
        assert_eq!(r_spot.top, 36);
        assert!(r_spot.left + r_spot.width <= mon100.right);
    }

    #[test]
    fn legacy_settings_json_preserves_values_and_defaults_new_flags_true() {
        let legacy_json = r#"{
          "version": 1,
          "liquidGlass": 0.0,
          "themePreference": "light",
          "reduceTransparency": false,
          "reduceMotion": false,
          "showMenuBarBackground": false,
          "menuBarAutohide": "never",
          "showClockSeconds": false,
          "clockUse24h": true,
          "showClockDate": true,
          "showDayOfWeek": true,
          "showWifi": true,
          "showBattery": true,
          "showBatteryPercent": false,
          "showSound": true,
          "wallpaperId": "golden-gate-sunlit"
        }"#;
        let parsed: ShellSettingsDto =
            serde_json::from_str(legacy_json).expect("legacy settings json parses cleanly");
        assert_eq!(parsed.liquid_glass, 0.0);
        assert_eq!(parsed.theme_preference, "light");
        assert_eq!(parsed.menu_bar_autohide, "never");
        assert!(!parsed.use_custom_menu_bar_logo);
        assert!(!parsed.show_menu_bar_hover_pill);
        assert!(parsed.use_red_black_settings_theme);
        assert!(parsed.show_spotlight);
        assert!(parsed.show_control_center);
        assert_eq!(parsed.language, "en");

        let custom_logo_json = legacy_json.replace(
            r#""showMenuBarBackground": false,"#,
            r#""showMenuBarBackground": false, "useCustomMenuBarLogo": true, "showMenuBarHoverPill": true, "useRedBlackSettingsTheme": false, "language": "uk","#,
        );
        let parsed_custom: ShellSettingsDto = serde_json::from_str(&custom_logo_json)
            .expect("custom logo settings json parses cleanly");
        assert!(parsed_custom.use_custom_menu_bar_logo);
        assert!(parsed_custom.show_menu_bar_hover_pill);
        assert!(!parsed_custom.use_red_black_settings_theme);
        assert_eq!(parsed_custom.language, "uk");
        assert!(parsed_custom.show_input_source);
        assert!(!parsed_custom.show_bluetooth);
        assert!(!parsed_custom.show_display);
        assert!(parsed_custom.show_clock_am_pm);
        assert!(!parsed_custom.flash_clock_separators);
        assert_eq!(parsed_custom.status_item_order, default_status_item_order());

        let dirty_order = ShellSettingsDto {
            status_item_order: vec![
                "sound".into(),
                "unknown-item".into(),
                "sound".into(),
                "battery".into(),
            ],
            ..ShellSettingsDto::default()
        };
        let norm_order = normalize_shell_settings(dirty_order);
        assert_eq!(
            norm_order.status_item_order,
            vec![
                "sound",
                "battery",
                "bluetooth",
                "display",
                "input-source",
                "network",
                "spotlight"
            ]
        );

        let partial_audio_json = r#"[{"id":"dev-1","name":"Speakers","isDefault":true}]"#;
        let parsed_audio: Vec<AudioDeviceDto> =
            serde_json::from_str(partial_audio_json).expect("partial audio json parses cleanly");
        assert_eq!(parsed_audio.len(), 1);
        assert!(!parsed_audio[0].is_muted);
        assert_eq!(parsed_audio[0].volume, 1.0);
    }

    #[test]
    fn shell_settings_hidden_tray_icons_normalize_and_default() {
        let minimal_json = r#"{
          "version": 1,
          "liquidGlass": 0.5,
          "themePreference": "auto",
          "reduceTransparency": false,
          "reduceMotion": false,
          "showMenuBarBackground": false,
          "menuBarAutohide": "fullscreen",
          "showClockSeconds": false,
          "clockUse24h": false,
          "showClockDate": true,
          "showDayOfWeek": true,
          "showWifi": true,
          "showBattery": true,
          "showBatteryPercent": false,
          "showSound": true,
          "wallpaperId": "golden-gate-sunlit"
        }"#;
        let parsed: ShellSettingsDto =
            serde_json::from_str(minimal_json).expect("settings without hiddenTrayIcons parses");
        assert!(parsed.hidden_tray_icons.is_empty());

        let mut list: Vec<String> = vec![
            "  EXE:C:\\Apps\\Steam\\steam.exe#1  ".into(),
            "".into(),
            "   ".into(),
            "exe:c:\\apps\\steam\\steam.exe#1".into(),
            "G:{AAA-BBB}".into(),
        ];
        for i in 0..270 {
            list.push(format!("name:app-{i}#1"));
        }
        let dirty = ShellSettingsDto {
            hidden_tray_icons: list,
            ..ShellSettingsDto::default()
        };
        let norm = normalize_shell_settings(dirty);
        assert_eq!(norm.hidden_tray_icons.len(), 256);
        assert_eq!(norm.hidden_tray_icons[0], "exe:c:\\apps\\steam\\steam.exe#1");
        assert_eq!(norm.hidden_tray_icons[1], "g:{aaa-bbb}");
    }

    #[test]
    fn native_win32_menubar_queries_work_safely() {
        let status = query_system_status_sync().expect("system status query succeeds");
        assert!(!status.username.is_empty());
        assert!(status.battery_percent <= 100);
        assert!(!status.input_source_code.is_empty());
        assert!(status.brightness_percent <= 100);
        assert!(matches!(
            status.network_kind.as_str(),
            "offline" | "wifi" | "ethernet"
        ));

        let lum = sample_monitor_top_luminance_sync(0, 24).expect("top luminance query succeeds");
        assert!((0.0..=1.0).contains(&lum));

        let zones = sample_monitor_top_luminance_zones_sync(0, 24, 320, 320)
            .expect("top luminance zones query succeeds");
        assert!((0.0..=1.0).contains(&zones.overall));
        assert!((0.0..=1.0).contains(&zones.left));
        assert!((0.0..=1.0).contains(&zones.right));

        let recent = enumerate_recent_items_sync().expect("recent items query succeeds");
        assert!(recent.len() <= 26);

        let mut open_ptr: *mut ffi::GgRecentItem = std::ptr::null_mut();
        let mut open_count: u32 = 0;
        // SAFETY: Out pointers valid; freed immediately when non-null.
        let open_res =
            unsafe { ffi::gg_enumerate_open_explorer_folders(0, &mut open_ptr, &mut open_count) };
        ffi::check_result(open_res).expect("open explorer folders query succeeds");
        if !open_ptr.is_null() {
            // SAFETY: Allocated by `gg_enumerate_open_explorer_folders`.
            unsafe { ffi::gg_free_recent_items(open_ptr) };
        }
    }

    #[test]
    fn recent_folder_store_normalizes_promotes_caps_and_roundtrips() {
        let mut store = RecentFolderStore::default();
        assert_eq!(
            RecentFolderStore::normalize_folder_path("  D:\\Iso\\  ").as_deref(),
            Some("D:\\Iso")
        );
        assert_eq!(
            RecentFolderStore::normalize_folder_path("C:\\").as_deref(),
            Some("C:\\")
        );
        assert_eq!(
            RecentFolderStore::normalize_folder_path("C:").as_deref(),
            Some("C:\\")
        );
        assert_eq!(RecentFolderStore::folder_leaf_label("D:\\Iso"), "Iso");
        assert_eq!(RecentFolderStore::folder_leaf_label("C:\\"), "C:");

        assert!(store.record_paths(
            &["C:\\Work\\".into(), "D:\\Iso\\".into()],
            10_000,
            true
        ));
        assert_eq!(store.folders.len(), 2);
        assert_eq!(store.folders[0].path, "C:\\Work");
        assert_eq!(store.folders[1].path, "D:\\Iso");

        // Re-visiting same front folder within 5s should not trigger redundant disk write.
        assert!(!store.record_paths(&["c:\\work".into()], 11_000, true));

        // Background scan (`promote_existing = false`) preserves MRU order for known folders.
        assert!(store.record_paths(
            &["D:\\Iso".into(), "E:\\Games\\".into()],
            12_000,
            false
        ));
        assert_eq!(store.folders[0].path, "C:\\Work");
        assert_eq!(store.folders[2].path, "E:\\Games");

        // Promoting an older folder moves it to the top.
        assert!(store.record_paths(&["d:\\iso\\".into()], 20_000, true));
        assert_eq!(store.folders[0].path, "D:\\Iso");

        // Cap at RECENT_FOLDERS_CAP (16).
        let many: Vec<String> = (0..25).map(|i| format!("C:\\Folder{i}")).collect();
        assert!(store.record_paths(&many, 30_000, true));
        assert_eq!(store.folders.len(), RECENT_FOLDERS_CAP);

        let dir = std::env::temp_dir().join(format!(
            "ggshell-recent-folders-test-{}",
            std::process::id()
        ));
        let _ = std::fs::create_dir_all(&dir);
        let file = dir.join("recent-folders.json");
        store.save_atomic(&file).expect("save recent folders");
        let loaded = RecentFolderStore::load_from_disk(&file);
        assert_eq!(loaded.folders, store.folders);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn brightness_coalescer_drops_stale_intermediate_values_and_preserves_latest() {
        let (first_started_tx, first_started_rx) = std::sync::mpsc::channel::<()>();
        let (release_first_tx, release_first_rx) = std::sync::mpsc::channel::<()>();
        let (done_tx, done_rx) = std::sync::mpsc::channel::<u8>();
        let applied = Arc::new(Mutex::new(Vec::<u8>::new()));
        let applied_clone = Arc::clone(&applied);

        let mut call_idx = 0usize;
        let release_rx = Mutex::new(release_first_rx);
        let coalescer = BrightnessCoalescer::with_applier(move |pct| {
            if call_idx == 0 {
                let _ = first_started_tx.send(());
                let rx = release_rx.lock().unwrap_or_else(|e| e.into_inner());
                let _ = rx.recv_timeout(std::time::Duration::from_secs(2));
            }
            call_idx += 1;
            applied_clone
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(pct);
            let _ = done_tx.send(pct);
        });

        coalescer.enqueue(10);
        first_started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("first brightness apply starts promptly");

        // Rapid drag updates while hardware apply #1 is blocked: only latest (90) must survive.
        for v in [20u8, 35, 50, 75, 90] {
            coalescer.enqueue(v);
        }

        release_first_tx
            .send(())
            .expect("release first brightness apply");

        let first = done_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("first apply finishes");
        let second = done_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("coalesced latest apply finishes");
        assert_eq!(first, 10);
        assert_eq!(second, 90);
        assert!(done_rx
            .recv_timeout(std::time::Duration::from_millis(60))
            .is_err());

        drop(coalescer);
        let recorded = applied.lock().unwrap_or_else(|e| e.into_inner()).clone();
        assert_eq!(recorded, vec![10, 90]);
    }

    fn dummy_status(battery_percent: u8) -> SystemStatusDto {
        SystemStatusDto {
            has_battery: true,
            on_ac_power: true,
            is_charging: false,
            battery_percent,
            battery_seconds_remaining: None,
            network_kind: "wifi".to_string(),
            wifi_signal: 90,
            network_name: "TestNet".to_string(),
            ipv4: "127.0.0.1".to_string(),
            volume_level: 0.5,
            volume_muted: false,
            audio_devices: vec![],
            username: "tester".to_string(),
            os_prefers_24h: true,
            input_source_code: "EN".to_string(),
            input_source_name: "English".to_string(),
            input_sources: vec![],
            bluetooth_available: false,
            bluetooth_enabled: false,
            bluetooth_devices: vec![],
            brightness_supported: false,
            brightness_percent: 100,
            media: MediaStatusDto {
                active: false,
                playing: false,
                title: String::new(),
                artist: String::new(),
                app: String::new(),
            },
            nearby_share_mode: 0,
        }
    }

    #[test]
    fn system_status_cache_coalesces_within_ttl_and_refreshes_after_invalidate() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let flight = Mutex::new(());
        let cache = Mutex::new(None);
        let calls = AtomicUsize::new(0);

        let first = query_system_status_with_cache_slot(
            &flight,
            &cache,
            std::time::Duration::from_secs(5),
            || {
                let n = calls.fetch_add(1, Ordering::AcqRel) + 1;
                Ok(dummy_status(n as u8))
            },
        )
        .expect("first fetch succeeds");
        let second = query_system_status_with_cache_slot(
            &flight,
            &cache,
            std::time::Duration::from_secs(5),
            || {
                let n = calls.fetch_add(1, Ordering::AcqRel) + 1;
                Ok(dummy_status(n as u8))
            },
        )
        .expect("cached fetch succeeds");

        assert_eq!(calls.load(Ordering::Acquire), 1);
        assert_eq!(first.battery_percent, 1);
        assert_eq!(second.battery_percent, 1);

        {
            let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
            *guard = None;
        }
        let third = query_system_status_with_cache_slot(
            &flight,
            &cache,
            std::time::Duration::from_secs(5),
            || {
                let n = calls.fetch_add(1, Ordering::AcqRel) + 1;
                Ok(dummy_status(n as u8))
            },
        )
        .expect("post-invalidation fetch succeeds");
        assert_eq!(calls.load(Ordering::Acquire), 2);
        assert_eq!(third.battery_percent, 2);
    }
}
