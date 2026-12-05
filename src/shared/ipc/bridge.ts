import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { createMockNativeBridge } from "./mockNative";
import type {
  BackdropBlurRectsSpec,
  BackdropBlurSpec,
  BackendError,
  BackgroundAppProcess,
  BlurredWallpaperResult,
  CursorAndModifiers,
  DockContextMenuPayload,
  DockDragGhostPayload,
  DockDragGhostUpdate,
  DockLaunchTarget,
  DockMenuActionEvent,
  DockPersistedConfig,
  DockPosition,
  DockWindowBounds,
  FullscreenState,
  MenuKeyEvent,
  MonitorSnapshot,
  MonitorTopLuminanceZones,
  NativeBridge,
  NativeFileDropEvent,
  OutsideClickEvent,
  OverlaySpikeStatus,
  PopoverCloseAnimSpec,
  PopoverOpenAnimSpec,
  PowerDialogKind,
  PowerDialogPayload,
  RecentItemEntry,
  RecycleBinState,
  RegionRect,
  ResolvedDropApp,
  ResolvedIconPreview,
  SettingsPaneId,
  ShellPopoverHostRect,
  ShellPopoverPayload,
  ShellSettings,
  SystemActionKind,
  SystemAppearance,
  SystemStatusSnapshot,
  TrackedWindow,
  TrayIconAction,
  TrayIconEntry,
  TrayIconScreenRect,
  WindowCommandKind,
  WindowTrackerEvent,
} from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && typeof window.__TAURI_INTERNALS__ !== "undefined";
}

async function callCommand<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    const formatted: BackendError =
      typeof err === "object" && err !== null && "code" in err && "message" in err
        ? (err as BackendError)
        : { code: "invoke_error", message: String(err) };
    throw formatted;
  }
}

function createTauriNativeBridge(): NativeBridge {
  return {
    isNative: true,
    getSystemAppearance: () => callCommand<SystemAppearance>("get_system_appearance"),
    getMonitors: () => callCommand<MonitorSnapshot[]>("get_monitors"),
    captureBlurredWallpaper: (monitorIndex: number, blurRadius: number) =>
      callCommand<BlurredWallpaperResult>("capture_blurred_wallpaper", { monitorIndex, blurRadius }),
    setWindowClickThroughRects: (windowLabel: string, rects: RegionRect[]) =>
      callCommand<void>("set_window_click_through_rects", { windowLabel, rects }),
    syncWindowBackdropBlur: (windowLabel: string, spec: BackdropBlurSpec) =>
      callCommand<void>("sync_window_backdrop_blur", { windowLabel, spec }),
    syncWindowBackdropBlurRects: (windowLabel: string, spec: BackdropBlurRectsSpec) =>
      callCommand<void>("sync_window_backdrop_blur_rects", { windowLabel, spec }),
    toggleOverlaySpike: (visible: boolean, useDwmFallback: boolean) =>
      callCommand<OverlaySpikeStatus>("toggle_overlay_spike", { visible, useDwmFallback }),
    getForegroundHwnd: () => callCommand<number>("get_foreground_hwnd"),
    setMenuKeyboardHook: (enabled: boolean, swallowNavKeys: boolean) =>
      callCommand<void>("set_menu_keyboard_hook", { enabled, swallowNavKeys }),
    setSpikeAppBar: (enabled: boolean, heightPx: number) =>
      callCommand<MonitorSnapshot[]>("set_spike_appbar", { enabled, heightPx }),
    getFullscreenState: (monitorIndex: number) =>
      callCommand<FullscreenState>("get_fullscreen_state", { monitorIndex }),
    getTaskbarVisibility: () => callCommand<boolean>("get_taskbar_visibility"),
    enumerateWindows: (extractIcons: boolean) =>
      callCommand<TrackedWindow[]>("enumerate_windows", { extractIcons }),
    activateWindow: (hwnd: number) => callCommand<void>("activate_window", { hwnd }),
    closeWindow: (hwnd: number) => callCommand<void>("close_window", { hwnd }),
    onMenuKey: async (cb: (ev: MenuKeyEvent) => void) => {
      return await listen<MenuKeyEvent>("ggshell://menu-key", (event) => cb(event.payload));
    },
    onWindowEvent: async (cb: (ev: WindowTrackerEvent) => void) => {
      return await listen<WindowTrackerEvent>("ggshell://window-event", (event) => cb(event.payload));
    },

    // M2 Dock commands
    loadDockConfig: () => callCommand<DockPersistedConfig>("load_dock_config"),
    saveDockConfig: (config: DockPersistedConfig) => callCommand<void>("save_dock_config", { config }),
    onDockConfigChanged: async (cb: (config: DockPersistedConfig) => void) => {
      return await listen<DockPersistedConfig>("ggshell://dock-config-changed", (event) =>
        cb(event.payload)
      );
    },
    enumerateBackgroundApps: () => callCommand<BackgroundAppProcess[]>("enumerate_background_apps"),
    launchDockApp: (target: DockLaunchTarget) => callCommand<void>("launch_dock_app", { target }),
    hideAppWindows: (hwnds: number[]) => callCommand<void>("hide_app_windows", { hwnds }),
    terminateApp: (pids: number[], force: boolean) =>
      callCommand<void>("terminate_app", { pids, force }),
    showInExplorer: (path: string) => callCommand<void>("show_in_explorer", { path }),
    getOpenAtLogin: (appId: string, exePath: string, aumid: string) =>
      callCommand<boolean>("get_open_at_login", { appId, exePath, aumid }),
    setOpenAtLogin: (
      appId: string,
      exePath: string,
      aumid: string,
      args: string,
      enabled: boolean
    ) =>
      callCommand<boolean>("set_open_at_login", {
        appId,
        exePath,
        aumid,
        args,
        enabled,
      }),
    getShellAutostart: () => callCommand<boolean>("get_shell_autostart"),
    setShellAutostart: (enabled: boolean) =>
      callCommand<boolean>("set_shell_autostart", { enabled }),
    setDockAppBar: (
      position: DockPosition,
      thicknessPx: number,
      monitorIndex: number,
      enabled: boolean
    ) =>
      callCommand<MonitorSnapshot[]>("set_dock_appbar", {
        position,
        thicknessPx,
        monitorIndex,
        enabled,
      }),
    ensureDockOverlayWindow: (visible: boolean, bounds: DockWindowBounds) =>
      callCommand<void>("ensure_dock_overlay_window", { visible, bounds }),
    getCursorAndModifiers: () => callCommand<CursorAndModifiers>("get_cursor_and_modifiers"),
    setGameDockOverlay: (active: boolean, restoreGameFocus = false) =>
      callCommand<boolean>("set_game_dock_overlay", { active, restoreGameFocus }),
    getGameDockOverlayState: () => callCommand<boolean>("get_game_dock_overlay_state"),
    onGameDockOverlayChanged: async (cb: (active: boolean) => void) => {
      return await listen<boolean>("ggshell://game-dock-overlay-changed", (event) => cb(event.payload));
    },
    openDockContextMenuPopover: (payload: DockContextMenuPayload) =>
      callCommand<void>("open_dock_context_menu_popover", { payload }),
    getPendingDockMenuPayload: () =>
      callCommand<DockContextMenuPayload | null>("get_pending_dock_menu_payload"),
    closePopoverWindow: (expectedSeq?: number) =>
      callCommand<void>("close_popover_window", { expectedSeq: expectedSeq ?? null }),
    revealPopoverWindow: (seq: number, openAnim?: PopoverOpenAnimSpec) =>
      callCommand<void>("reveal_popover_window", { seq, openAnim: openAnim ?? null }),
    finishPopoverPrewarm: () => callCommand<void>("finish_popover_prewarm"),
    dispatchDockMenuAction: (action: DockMenuActionEvent) =>
      callCommand<void>("dispatch_dock_menu_action", { action }),
    onDockContextMenuPayload: async (cb: (payload: DockContextMenuPayload) => void) => {
      return await listen<DockContextMenuPayload>("ggshell://dock-context-menu", (event) =>
        cb(event.payload)
      );
    },
    onDockMenuAction: async (cb: (action: DockMenuActionEvent) => void) => {
      return await listen<DockMenuActionEvent>("ggshell://dock-menu-action", (event) =>
        cb(event.payload)
      );
    },
    openDockDragGhost: (payload: DockDragGhostPayload) =>
      callCommand<number>("open_dock_drag_ghost", { payload }),
    getPendingDockDragGhost: () =>
      callCommand<DockDragGhostPayload | null>("get_pending_dock_drag_ghost"),
    notifyDockDragGhostReady: (seq: number) =>
      callCommand<void>("notify_dock_drag_ghost_ready", { seq }),
    setDockDragGhostVisible: (
      seq: number,
      visible: boolean,
      screenX: number,
      screenY: number
    ) =>
      callCommand<void>("set_dock_drag_ghost_visible", {
        seq,
        visible,
        screenX,
        screenY,
      }),
    moveDockDragGhost: (seq: number, screenX: number, screenY: number) =>
      callCommand<void>("move_dock_drag_ghost", { seq, screenX, screenY }),
    updateDockDragGhost: (
      seq: number,
      showRemove: boolean,
      removePillBelow: boolean,
      poof: boolean
    ) =>
      callCommand<void>("update_dock_drag_ghost", {
        seq,
        showRemove,
        removePillBelow,
        poof,
      }),
    closeDockDragGhost: (expectedSeq?: number) =>
      callCommand<void>("close_dock_drag_ghost", { expectedSeq: expectedSeq ?? null }),
    onDockDragGhostPayload: async (cb: (payload: DockDragGhostPayload) => void) => {
      return await listen<DockDragGhostPayload>("ggshell://dock-drag-ghost", (event) =>
        cb(event.payload)
      );
    },
    onDockDragGhostUpdate: async (cb: (update: DockDragGhostUpdate) => void) => {
      return await listen<DockDragGhostUpdate>("ggshell://dock-drag-ghost-update", (event) =>
        cb(event.payload)
      );
    },
    onDockDragGhostReady: async (cb: (seq: number) => void) => {
      return await listen<number>("ggshell://dock-drag-ghost-ready", (event) => cb(event.payload));
    },
    onDockDragGhostClosed: async (cb: (seq: number | null) => void) => {
      return await listen<number | null>("ggshell://dock-drag-ghost-closed", (event) =>
        cb(event.payload)
      );
    },
    getRecycleBinState: () => callCommand<RecycleBinState>("get_recycle_bin_state"),
    emptyRecycleBin: () => callCommand<RecycleBinState>("empty_recycle_bin"),
    onRecycleBinChanged: async (cb: (state: RecycleBinState) => void) => {
      return await listen<RecycleBinState>("ggshell://recycle-bin-changed", (event) =>
        cb(event.payload)
      );
    },
    onNativeFileDrop: async (cb: (ev: NativeFileDropEvent) => void) => {
      const win = getCurrentWebviewWindow();
      return await win.onDragDropEvent((event) => {
        const p = event.payload;
        if (p.type === "enter") {
          cb({ phase: "enter", x: p.position.x, y: p.position.y, paths: p.paths });
        } else if (p.type === "over") {
          cb({ phase: "over", x: p.position.x, y: p.position.y, paths: [] });
        } else if (p.type === "drop") {
          cb({ phase: "drop", x: p.position.x, y: p.position.y, paths: p.paths });
        } else {
          cb({ phase: "leave", x: 0, y: 0, paths: [] });
        }
      });
    },
    resolveIconPreview: (exePath: string, aumid: string) =>
      callCommand<ResolvedIconPreview>("resolve_icon_preview", { exePath, aumid }),
    inspectDropPaths: (paths: string[]) =>
      callCommand<ResolvedDropApp[]>("inspect_drop_paths", { paths }),

    // M3 Menu bar, System Status & Settings commands
    getShellSettings: () => callCommand<ShellSettings>("get_shell_settings"),
    saveShellSettings: (settings: ShellSettings) =>
      callCommand<ShellSettings>("save_shell_settings", { settings }),
    onShellSettingsChanged: async (cb: (settings: ShellSettings) => void) => {
      return await listen<ShellSettings>("ggshell://shell-settings-changed", (event) =>
        cb(event.payload)
      );
    },
    sampleMonitorTopLuminance: (monitorIndex: number, stripHeightPx: number) =>
      callCommand<number>("sample_monitor_top_luminance", { monitorIndex, stripHeightPx }),
    sampleMonitorTopLuminanceZones: (
      monitorIndex: number,
      stripHeightPx: number,
      leftWidthPx?: number,
      rightWidthPx?: number
    ) =>
      callCommand<MonitorTopLuminanceZones>("sample_monitor_top_luminance_zones", {
        monitorIndex,
        stripHeightPx,
        leftWidthPx: leftWidthPx ?? null,
        rightWidthPx: rightWidthPx ?? null,
      }),
    querySystemStatus: () => callCommand<SystemStatusSnapshot>("query_system_status"),
    setMasterVolume: (level: number, muted: boolean) =>
      callCommand<void>("set_master_volume", { level, muted }),
    setDefaultAudioDevice: (deviceId: string) =>
      callCommand<void>("set_default_audio_device", { deviceId }),
    setKeyboardLayout: (targetHwnd: number, hkl: string) =>
      callCommand<void>("set_keyboard_layout", { targetHwnd, hkl }),
    setDisplayBrightness: (percent: number) =>
      callCommand<void>("set_display_brightness", { percent }),
    mediaControl: (action: "toggle" | "next" | "previous") =>
      callCommand<void>("media_control", { action }),
    enumerateRecentItems: () => callCommand<RecentItemEntry[]>("enumerate_recent_items"),
    sendAppShortcut: (
      targetHwnd: number,
      ctrl: boolean,
      alt: boolean,
      shift: boolean,
      win: boolean,
      vkCode: number
    ) =>
      callCommand<void>("send_app_shortcut", { targetHwnd, ctrl, alt, shift, win, vkCode }),
    executeWindowCommand: (hwnd: number, command: WindowCommandKind) =>
      callCommand<void>("execute_window_command", { hwnd, command }),
    openSystemAction: (action: SystemActionKind, arg?: string) =>
      callCommand<void>("open_system_action", { action, arg: arg ?? null }),
    setMenuBarAppBar: (monitorIndex: number, thicknessPx: number, enabled: boolean) =>
      callCommand<MonitorSnapshot[]>("set_menubar_appbar", {
        monitorIndex,
        thicknessPx,
        enabled,
      }),
    ensureMenuBarOverlayWindows: (visible: boolean, barHeightLogical?: number) =>
      callCommand<number[]>("ensure_menubar_overlay_windows", {
        visible,
        barHeightLogical: barHeightLogical ?? null,
      }),
    setMenuInteractionWatch: (enabled: boolean, swallowAllTyping: boolean) =>
      callCommand<void>("set_menu_interaction_watch", { enabled, swallowAllTyping }),
    onMenuOutsideClick: async (cb: (ev: OutsideClickEvent) => void) => {
      return await listen<OutsideClickEvent>("ggshell://menu-outside-click", (event) =>
        cb(event.payload)
      );
    },
    openShellPopover: (payload: ShellPopoverPayload) =>
      callCommand<ShellPopoverHostRect>("open_shell_popover", { payload }),
    getPendingShellPopover: () =>
      callCommand<ShellPopoverPayload | null>("get_pending_shell_popover"),
    beginCloseShellPopover: (seq?: number, closeAnim?: PopoverCloseAnimSpec) =>
      callCommand<void>("begin_close_shell_popover", {
        seq: seq ?? null,
        closeAnim: closeAnim ?? null,
      }),
    requestCloseShellPopover: () => callCommand<void>("request_close_shell_popover"),
    closeShellPopover: (expectedSeq?: number) =>
      callCommand<void>("close_shell_popover", { expectedSeq: expectedSeq ?? null }),
    onShellPopoverPayload: async (cb: (payload: ShellPopoverPayload) => void) => {
      return await listen<ShellPopoverPayload>("ggshell://shell-popover", (event) =>
        cb(event.payload)
      );
    },
    onShellPopoverCloseRequest: async (cb: () => void) => {
      return await listen("ggshell://shell-popover-close-request", () => cb());
    },
    onShellPopoverClosing: async (cb: () => void) => {
      return await listen("ggshell://shell-popover-closing", () => cb());
    },
    onShellPopoverClosed: async (cb: () => void) => {
      return await listen("ggshell://shell-popover-closed", () => cb());
    },
    openSettingsWindow: (pane?: SettingsPaneId) =>
      callCommand<void>("open_settings_window", { pane: pane ?? null }),
    onSettingsPaneChange: async (cb: (pane: SettingsPaneId) => void) => {
      return await listen<SettingsPaneId>("ggshell://settings-pane", (event) => cb(event.payload));
    },
    openForceQuitWindow: () => callCommand<void>("open_force_quit_window"),
    openPowerDialogWindow: (kind: PowerDialogKind, username?: string) =>
      callCommand<void>("open_power_dialog_window", { kind, username: username ?? null }),
    getPendingPowerDialog: () => callCommand<PowerDialogPayload | null>("get_pending_power_dialog"),
    onPowerDialogPayload: async (cb: (payload: PowerDialogPayload) => void) => {
      return await listen<PowerDialogPayload>("ggshell://power-dialog", (event) =>
        cb(event.payload)
      );
    },
    closeAuxWindow: (label: "settings" | "force-quit" | "power-dialog") =>
      callCommand<void>("close_aux_window", { label }),
    minimizeAuxWindow: (label: "settings" | "force-quit" | "power-dialog") =>
      callCommand<void>("minimize_aux_window", { label }),
    quitGgshell: () => callCommand<void>("quit_ggshell"),
    enumerateTrayIcons: () => callCommand<TrayIconEntry[]>("enumerate_tray_icons"),
    interactTrayIcon: (
      id: string,
      action: TrayIconAction,
      screenX: number,
      screenY: number,
      rect: TrayIconScreenRect
    ) =>
      callCommand<void>("interact_tray_icon", {
        id,
        action,
        screenX,
        screenY,
        rectLeft: rect.left,
        rectTop: rect.top,
        rectRight: rect.right,
        rectBottom: rect.bottom,
      }),
    refreshTrayIcons: () => callCommand<void>("refresh_tray_icons"),
    onTrayIconsChanged: async (cb: (generation: number) => void) => {
      return await listen<number>("ggshell://tray-icons-changed", (event) => cb(event.payload));
    },
  };
}

let cachedBridge: NativeBridge | null = null;

export function getNativeBridge(): NativeBridge {
  if (!cachedBridge) {
    cachedBridge = isTauriRuntime() ? createTauriNativeBridge() : createMockNativeBridge();
  }
  return cachedBridge;
}

export function resetNativeBridgeForTest(): void {
  cachedBridge = null;
}
