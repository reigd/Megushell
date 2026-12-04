use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64};
use std::sync::Mutex;

pub struct AppState {
    pub app_data_dir: PathBuf,
    pub icon_cache_dir: PathBuf,
    pub appbar_reserved: AtomicBool,
    pub dock_appbar_reserved: AtomicBool,
    pub menubar_appbar_monitors: Mutex<HashSet<usize>>,
    pub hook_enabled: AtomicBool,
    pub popover_reveal_seq: AtomicU64,
    pub popover_cloaked: AtomicBool,
    pub pending_dock_menu: Mutex<Option<serde_json::Value>>,
    pub pending_shell_popover: Mutex<Option<serde_json::Value>>,
    pub pending_dock_drag_ghost: Mutex<Option<serde_json::Value>>,
    pub dock_drag_ghost_size_px: AtomicI32,
    pub pending_power_dialog: Mutex<Option<serde_json::Value>>,
}

impl AppState {
    pub fn new(app_data_dir: PathBuf, icon_cache_dir: PathBuf) -> Self {
        Self {
            app_data_dir,
            icon_cache_dir,
            appbar_reserved: AtomicBool::new(false),
            dock_appbar_reserved: AtomicBool::new(false),
            menubar_appbar_monitors: Mutex::new(HashSet::new()),
            hook_enabled: AtomicBool::new(false),
            popover_reveal_seq: AtomicU64::new(0),
            popover_cloaked: AtomicBool::new(false),
            pending_dock_menu: Mutex::new(None),
            pending_shell_popover: Mutex::new(None),
            pending_dock_drag_ghost: Mutex::new(None),
            dock_drag_ghost_size_px: AtomicI32::new(240),
            pending_power_dialog: Mutex::new(None),
        }
    }
}
