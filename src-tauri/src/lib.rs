mod commands;
mod error;
mod ffi;
mod menubar_commands;
mod state;

use state::AppState;
use std::path::PathBuf;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

fn ensure_webview2_memory_flags() {
    let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
    let mut parts: Vec<String> = existing.split_whitespace().map(str::to_string).collect();
    for flag in ["--process-per-site", "--renderer-process-limit=1"] {
        if !parts.iter().any(|p| p == flag) {
            parts.push(flag.to_string());
        }
    }
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", parts.join(" "));
}

fn ensure_main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let built = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::App("index.html?window=main".into()),
    )
    .initialization_script(commands::DISABLE_BROWSER_CONTEXT_MENU_SCRIPT)
    .title("GGShell M0 — Foundations & Spikes")
    .inner_size(1160.0, 820.0)
    .resizable(true)
    .decorations(true)
    .transparent(false)
    .build()?;
    let _ = built.show();
    let _ = built.set_focus();
    Ok(())
}

fn default_app_data_dir() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return PathBuf::from(appdata).join("GGShell");
    }
    std::env::temp_dir().join("GGShell")
}

pub fn restore_taskbar_cli() -> i32 {
    let flag_file = default_app_data_dir().join("taskbar_hidden.flag");
    ffi::restore_taskbar_safe(&flag_file);
    println!("GGShell: taskbar restored and flag cleared.");
    0
}

unsafe extern "C" fn on_native_window_event(
    event_kind: u32,
    hwnd: isize,
    user_data: *mut std::ffi::c_void,
) {
    if user_data.is_null() {
        return;
    }
    let app = &*(user_data as *const tauri::AppHandle);
    let kind_str = match event_kind {
        1 => "foreground",
        2 => "create",
        3 => "destroy",
        4 => "show",
        5 => "hide",
        6 => "namechange",
        7 => "minimizestart",
        8 => "minimizeend",
        9 => "cloaked",
        10 => "uncloaked",
        11 => "flash",
        12 => "layout",
        13 => "input-lang",
        _ => "other",
    };

    #[derive(Clone, serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Payload<'a> {
        kind: &'a str,
        hwnd: isize,
    }

    if matches!(event_kind, 1 | 4 | 6) {
        menubar_commands::notify_window_event_for_recent_folders(hwnd);
    }

    let _ = app.emit(
        "ggshell://window-event",
        Payload {
            kind: kind_str,
            hwnd,
        },
    );
}

static TRACKER_APP_HANDLE: std::sync::OnceLock<Box<tauri::AppHandle>> = std::sync::OnceLock::new();

fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|a| a == flag)
}

fn extract_settings_pane_arg(args: &[String]) -> Option<String> {
    args.iter()
        .position(|a| a == "--settings")
        .and_then(|idx| args.get(idx + 1))
        .and_then(|next| match next.as_str() {
            "appearance" | "dock" | "menubar" | "tray" | "customization" | "language" => {
                Some(next.clone())
            }
            _ => None,
        })
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LaunchIntent {
    open_sandbox: bool,
    start_dock: bool,
    start_menubar: bool,
    open_settings: Option<Option<String>>,
    hide_taskbar: bool,
    restore_taskbar: bool,
}

fn resolve_launch_intent(
    args: &[String],
    is_debug: bool,
    env_hide_taskbar: bool,
    env_start_dock: bool,
    env_start_menubar: bool,
) -> LaunchIntent {
    let explicit_sandbox = has_flag(args, "--sandbox");
    let desktop_or_shell = has_flag(args, "--desktop") || has_flag(args, "--shell-mode");
    let dock_only = has_flag(args, "--dock-only");
    let menubar_only = has_flag(args, "--menubar-only");
    let has_dock_flag = dock_only || has_flag(args, "--dock");
    let has_menubar_flag = menubar_only || has_flag(args, "--menubar");
    let has_settings = has_flag(args, "--settings");

    let no_explicit_mode = !explicit_sandbox
        && !desktop_or_shell
        && !has_dock_flag
        && !has_menubar_flag
        && !has_settings
        && !env_start_dock
        && !env_start_menubar;

    // Release builds default to live Desktop mode when invoked with no arguments;
    // debug builds keep opening the M0-M4 Sandbox harness unless Desktop is requested.
    let implicit_release_desktop = no_explicit_mode && !is_debug;
    let implicit_debug_sandbox = no_explicit_mode && is_debug;

    let start_dock =
        desktop_or_shell || has_dock_flag || env_start_dock || implicit_release_desktop;
    let start_menubar =
        desktop_or_shell || has_menubar_flag || env_start_menubar || implicit_release_desktop;
    let open_sandbox = explicit_sandbox || implicit_debug_sandbox;
    let open_settings = if has_settings {
        Some(extract_settings_pane_arg(args))
    } else {
        None
    };

    // Release Desktop/Dock/MenuBar runs automatically hide the native Windows taskbar unless
    // `--no-hide-taskbar` / `--keep-taskbar` is passed; debug/dev runs stay opt-in and
    // standalone sandbox/settings runs never hide it.
    let explicit_no_hide = has_flag(args, "--no-hide-taskbar") || has_flag(args, "--keep-taskbar");
    let wants_desktop_overlays =
        desktop_or_shell || has_dock_flag || has_menubar_flag || implicit_release_desktop;
    let hide_taskbar = !explicit_sandbox
        && !explicit_no_hide
        && (has_flag(args, "--hide-taskbar")
            || (env_hide_taskbar && wants_desktop_overlays)
            || (!is_debug && wants_desktop_overlays));

    LaunchIntent {
        open_sandbox,
        start_dock,
        start_menubar,
        open_settings,
        hide_taskbar,
        restore_taskbar: has_flag(args, "--restore-taskbar"),
    }
}

fn resolve_secondary_launch_action(
    args: &[String],
    is_debug: bool,
    has_running_overlays: bool,
) -> LaunchIntent {
    if has_flag(args, "--restore-taskbar") {
        return LaunchIntent {
            open_sandbox: false,
            start_dock: false,
            start_menubar: false,
            open_settings: None,
            hide_taskbar: false,
            restore_taskbar: true,
        };
    }

    let explicit_sandbox = has_flag(args, "--sandbox");
    let desktop_or_shell = has_flag(args, "--desktop") || has_flag(args, "--shell-mode");
    let dock_flag = has_flag(args, "--dock") || has_flag(args, "--dock-only");
    let menubar_flag = has_flag(args, "--menubar") || has_flag(args, "--menubar-only");
    let settings_flag = has_flag(args, "--settings");
    let explicit_no_hide = has_flag(args, "--no-hide-taskbar") || has_flag(args, "--keep-taskbar");

    let no_explicit_mode =
        !explicit_sandbox && !desktop_or_shell && !dock_flag && !menubar_flag && !settings_flag;

    let open_settings = if settings_flag {
        Some(extract_settings_pane_arg(args))
    } else if no_explicit_mode && has_running_overlays {
        Some(Some("appearance".to_string()))
    } else {
        None
    };

    let starting_desktop_overlays = desktop_or_shell
        || dock_flag
        || menubar_flag
        || (no_explicit_mode && !is_debug && !has_running_overlays);
    let hide_taskbar = !explicit_sandbox
        && !explicit_no_hide
        && starting_desktop_overlays
        && (has_flag(args, "--hide-taskbar") || !is_debug);

    LaunchIntent {
        open_sandbox: explicit_sandbox || (no_explicit_mode && is_debug && !has_running_overlays),
        start_dock: desktop_or_shell
            || dock_flag
            || (no_explicit_mode && !is_debug && !has_running_overlays),
        start_menubar: desktop_or_shell
            || menubar_flag
            || (no_explicit_mode && !is_debug && !has_running_overlays),
        open_settings,
        hide_taskbar,
        restore_taskbar: false,
    }
}

fn apply_launch_intent(app: &tauri::AppHandle, intent: &LaunchIntent, flag_file: &std::path::Path) {
    if intent.restore_taskbar {
        ffi::restore_taskbar_safe(flag_file);
        return;
    }

    if intent.hide_taskbar {
        let _ = ffi::hide_taskbar_safe(flag_file);
    }

    if intent.open_sandbox {
        let _ = ensure_main_window(app);
    }

    if intent.start_dock {
        if let Some(existing) = app.get_webview_window("dock") {
            let _ = existing.show();
        } else if let Ok(mons) = commands::read_monitors_internal() {
            if let Some(primary) = mons.iter().find(|m| m.is_primary).or_else(|| mons.first()) {
                let dock_settings = {
                    let state = app.state::<AppState>();
                    commands::read_persisted_dock_settings_fast(&state.app_data_dir)
                };
                let (left, top, width, height) =
                    commands::compute_dock_overlay_bounds(primary, &dock_settings);
                let _ = commands::ensure_dock_overlay_window_internal(
                    app, true, left, top, width, height,
                );
            }
        }
    }

    if intent.start_menubar {
        let _ = menubar_commands::ensure_menubar_overlay_windows_internal(app, true, 24.0);
    }

    if let Some(pane) = &intent.open_settings {
        let handle = app.clone();
        let pane_cloned = pane.clone();
        tauri::async_runtime::spawn(async move {
            let _ = menubar_commands::open_settings_window(handle, pane_cloned).await;
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .try_init();

    // SAFETY: Initializes Per-Monitor DPI v2 process context in shellcore.
    unsafe {
        let _ = ffi::gg_core_init();
    }
    ensure_webview2_memory_flags();

    let data_dir = default_app_data_dir();
    let flag_file = data_dir.join("taskbar_hidden.flag");
    let icon_cache_dir = data_dir.join("icons");
    let _ = std::fs::create_dir_all(&data_dir);

    let panic_flag_file = flag_file.clone();
    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        // SAFETY: Best-effort cleanup on panic so AppBars and taskbar are never left locked.
        unsafe {
            ffi::gg_set_game_dock_hotkey(0, None, std::ptr::null_mut());
            ffi::gg_set_game_dock_overlay(0, 0, 0);
            ffi::gg_stop_tray_monitor();
            ffi::gg_appbar_remove_all();
        }
        ffi::restore_taskbar_safe(&panic_flag_file);
        unsafe {
            ffi::gg_core_shutdown();
        }
        prev_hook(info);
    }));

    let app_state = AppState::new(data_dir, icon_cache_dir);
    let single_instance_flag = flag_file.clone();
    let setup_flag = flag_file.clone();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(
            move |app, args, _cwd| {
                let has_running_overlays = app.get_webview_window("dock").is_some()
                    || app.get_webview_window("menubar-0").is_some();
                let action = resolve_secondary_launch_action(
                    &args,
                    cfg!(debug_assertions),
                    has_running_overlays,
                );
                apply_launch_intent(app, &action, &single_instance_flag);
            },
        ))
        .manage(app_state)
        .setup(move |app| {
            let tracker_dir = app.state::<AppState>().app_data_dir.clone();
            menubar_commands::init_recent_folder_tracker(tracker_dir);

            let boxed = TRACKER_APP_HANDLE.get_or_init(|| Box::new(app.handle().clone()));
            let ud = (&**boxed as *const tauri::AppHandle) as *mut std::ffi::c_void;
            // SAFETY: `ud` points to a leaked `'static` Box<AppHandle>.
            unsafe {
                let _ = ffi::gg_start_window_tracker(Some(on_native_window_event), ud);
            }

            let args: Vec<String> = std::env::args().collect();
            let intent = resolve_launch_intent(
                &args,
                cfg!(debug_assertions),
                std::env::var("GGSHELL_HIDE_TASKBAR").as_deref() == Ok("1"),
                std::env::var("GGSHELL_START_DOCK").as_deref() == Ok("1"),
                std::env::var("GGSHELL_START_MENUBAR").as_deref() == Ok("1"),
            );
            // Recover taskbar automatically only inside the primary instance when this run does not hide it.
            if setup_flag.exists() && !intent.hide_taskbar {
                ffi::restore_taskbar_safe(&setup_flag);
            }
            apply_launch_intent(app.handle(), &intent, &setup_flag);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_system_appearance,
            commands::get_monitors,
            commands::capture_blurred_wallpaper,
            commands::set_window_click_through_rects,
            commands::sync_window_backdrop_blur,
            commands::sync_window_backdrop_blur_rects,
            commands::toggle_overlay_spike,
            commands::get_foreground_hwnd,
            commands::set_menu_keyboard_hook,
            commands::set_spike_appbar,
            commands::get_fullscreen_state,
            commands::get_taskbar_visibility,
            commands::enumerate_windows,
            commands::activate_window,
            commands::close_window,
            commands::load_dock_config,
            commands::save_dock_config,
            commands::enumerate_background_apps,
            commands::launch_dock_app,
            commands::hide_app_windows,
            commands::terminate_app,
            commands::show_in_explorer,
            commands::get_open_at_login,
            commands::set_open_at_login,
            commands::get_shell_autostart,
            commands::set_shell_autostart,
            commands::set_dock_appbar,
            commands::ensure_dock_overlay_window,
            commands::get_cursor_and_modifiers,
            commands::open_dock_context_menu_popover,
            commands::get_pending_dock_menu_payload,
            commands::close_popover_window,
            commands::reveal_popover_window,
            commands::dispatch_dock_menu_action,
            commands::open_dock_drag_ghost,
            commands::get_pending_dock_drag_ghost,
            commands::notify_dock_drag_ghost_ready,
            commands::set_dock_drag_ghost_visible,
            commands::move_dock_drag_ghost,
            commands::update_dock_drag_ghost,
            commands::close_dock_drag_ghost,
            commands::get_recycle_bin_state,
            commands::empty_recycle_bin,
            commands::resolve_icon_preview,
            commands::inspect_drop_paths,
            commands::set_game_dock_overlay,
            commands::get_game_dock_overlay_state,
            menubar_commands::get_shell_settings,
            menubar_commands::save_shell_settings,
            menubar_commands::sample_monitor_top_luminance,
            menubar_commands::sample_monitor_top_luminance_zones,
            menubar_commands::query_system_status,
            menubar_commands::set_master_volume,
            menubar_commands::set_default_audio_device,
            menubar_commands::set_keyboard_layout,
            menubar_commands::set_display_brightness,
            menubar_commands::media_control,
            menubar_commands::enumerate_recent_items,
            menubar_commands::send_app_shortcut,
            menubar_commands::execute_window_command,
            menubar_commands::open_system_action,
            menubar_commands::set_menubar_appbar,
            menubar_commands::ensure_menubar_overlay_windows,
            menubar_commands::set_menu_interaction_watch,
            menubar_commands::open_shell_popover,
            menubar_commands::get_pending_shell_popover,
            menubar_commands::begin_close_shell_popover,
            menubar_commands::request_close_shell_popover,
            menubar_commands::close_shell_popover,
            menubar_commands::open_settings_window,
            menubar_commands::open_force_quit_window,
            menubar_commands::open_power_dialog_window,
            menubar_commands::get_pending_power_dialog,
            menubar_commands::close_aux_window,
            menubar_commands::minimize_aux_window,
            menubar_commands::quit_ggshell,
            menubar_commands::enumerate_tray_icons,
            menubar_commands::interact_tray_icon,
            menubar_commands::refresh_tray_icons,
        ]);

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building GGShell Tauri application");

    let exit_flag = flag_file;
    app.run(move |_handle, event| {
        if let tauri::RunEvent::Exit = event {
            // SAFETY: Release native hooks and AppBars before restoring the taskbar and shutting down core.
            unsafe {
                ffi::gg_set_game_dock_hotkey(0, None, std::ptr::null_mut());
                ffi::gg_set_game_dock_overlay(0, 0, 0);
                ffi::gg_stop_window_tracker();
                ffi::gg_stop_tray_monitor();
                ffi::gg_appbar_remove_all();
            }
            ffi::restore_taskbar_safe(&exit_flag);
            // SAFETY: Clean shutdown of taskbar watcher and glass GPU runtime.
            unsafe {
                ffi::gg_core_shutdown();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|x| (*x).to_string()).collect()
    }

    #[test]
    fn primary_launch_intent_defaults_safely_by_build_mode_and_respects_flags() {
        let release_default =
            resolve_launch_intent(&s(&["ggshell.exe"]), false, false, false, false);
        assert!(release_default.start_dock);
        assert!(release_default.start_menubar);
        assert!(!release_default.open_sandbox);
        assert!(release_default.hide_taskbar);

        let release_keep_taskbar = resolve_launch_intent(
            &s(&["ggshell.exe", "--no-hide-taskbar"]),
            false,
            false,
            false,
            false,
        );
        assert!(release_keep_taskbar.start_dock);
        assert!(release_keep_taskbar.start_menubar);
        assert!(!release_keep_taskbar.hide_taskbar);

        let debug_default = resolve_launch_intent(&s(&["ggshell.exe"]), true, false, false, false);
        assert!(debug_default.open_sandbox);
        assert!(!debug_default.start_dock);
        assert!(!debug_default.start_menubar);
        assert!(!debug_default.hide_taskbar);

        let sandbox_override =
            resolve_launch_intent(&s(&["ggshell.exe", "--sandbox"]), false, true, false, false);
        assert!(sandbox_override.open_sandbox);
        assert!(!sandbox_override.hide_taskbar);

        let opt_in_hide = resolve_launch_intent(
            &s(&["ggshell.exe", "--desktop", "--hide-taskbar"]),
            true,
            false,
            false,
            false,
        );
        assert!(opt_in_hide.start_dock && opt_in_hide.start_menubar);
        assert!(opt_in_hide.hide_taskbar);

        let settings_pane = resolve_launch_intent(
            &s(&["ggshell.exe", "--settings", "dock"]),
            false,
            false,
            false,
            false,
        );
        assert_eq!(settings_pane.open_settings, Some(Some("dock".to_string())));
        assert!(!settings_pane.start_dock);
        assert!(!settings_pane.open_sandbox);
        assert!(!settings_pane.hide_taskbar);
    }

    #[test]
    fn secondary_single_instance_routing_avoids_sandbox_clutter() {
        let second_click_running =
            resolve_secondary_launch_action(&s(&["ggshell.exe"]), false, true);
        assert_eq!(
            second_click_running.open_settings,
            Some(Some("appearance".to_string()))
        );
        assert!(!second_click_running.open_sandbox);
        assert!(!second_click_running.hide_taskbar);

        let restore =
            resolve_secondary_launch_action(&s(&["ggshell.exe", "--restore-taskbar"]), false, true);
        assert!(restore.restore_taskbar);
        assert!(!restore.hide_taskbar);

        let settings = resolve_secondary_launch_action(
            &s(&["ggshell.exe", "--settings", "menubar"]),
            false,
            true,
        );
        assert_eq!(settings.open_settings, Some(Some("menubar".to_string())));
        assert!(!settings.hide_taskbar);

        let dock = resolve_secondary_launch_action(&s(&["ggshell.exe", "--dock"]), false, false);
        assert!(dock.start_dock);
        assert!(!dock.open_sandbox);
        assert!(dock.hide_taskbar);

        let dock_keep_tb = resolve_secondary_launch_action(
            &s(&["ggshell.exe", "--dock", "--no-hide-taskbar"]),
            false,
            false,
        );
        assert!(dock_keep_tb.start_dock);
        assert!(!dock_keep_tb.hide_taskbar);
    }
}
