import type { ThemePreference } from "../../design/glass.tokens";
import type { MenuBarAutohideMode } from "../../design/menubar.tokens";

export interface BackendError {
  code: string;
  message: string;
}

export interface SystemAppearance {
  darkMode: boolean;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  accentHex: string;
  textScale?: number;
}

export interface MonitorSnapshot {
  index: number;
  devicePath: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  workLeft: number;
  workTop: number;
  workRight: number;
  workBottom: number;
  dpiX: number;
  dpiY: number;
  isPrimary: boolean;
  wallpaperPosition: number;
  bgColorRgb: number;
}

export interface BlurredWallpaperResult {
  monitorIndex: number;
  width: number;
  height: number;
  elapsedMs: number;
  dataUrl: string;
}

export interface RegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface BackdropBlurSpec {
  enabled: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  blurSigma: number;
  saturation: number;
}

export interface TrackedWindow {
  hwnd: number;
  pid: number;
  title: string;
  exePath: string;
  aumid: string;
  isMinimized: boolean;
  isForeground: boolean;
  isFlashing: boolean;
  isUwp: boolean;
  iconDataUrl: string | null;
  iconFullBleed?: boolean;
}

export interface BackgroundAppProcess {
  pid: number;
  exePath: string;
  name: string;
}

export interface FullscreenState {
  isFullscreen: boolean;
  isMaximized: boolean;
  isD3dExclusive: boolean;
  qunsCode: number;
  foregroundHwnd: number;
}

export interface MenuKeyEvent {
  vkCode: number;
  scanCode: number;
  isDown: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  win: boolean;
  charText: string;
}

export interface WindowTrackerEvent {
  kind: string;
  hwnd: number;
}

export interface OverlaySpikeStatus {
  overlayVisible: boolean;
  overlayHwnd: number;
  windowLeft: number;
  windowTop: number;
  windowWidth: number;
  windowHeight: number;
}

export type DockPosition = "bottom" | "left" | "right";
export type DockMinimizeEffect = "scale" | "genie";

export interface DockPinRecord {
  id: string;
  label: string;
  exePath: string;
  aumid: string;
  args: string;
  iconKey?: string;
  iconDataUrl?: string | null;
  iconFullBleed: boolean;
}

export interface DockRecentRecord extends DockPinRecord {
  lastUsedMs: number;
}

export interface DockSettingsState {
  iconSize: number;
  magnificationEnabled: boolean;
  magnifiedSize: number;
  position: DockPosition;
  minimizeEffect: DockMinimizeEffect;
  animateOpeningApplications: boolean;
  autoHide: boolean;
  showIndicators: boolean;
  showSuggestedAndRecentApps: boolean;
}

export interface DockPersistedConfig {
  version: number;
  pinnedApps: DockPinRecord[];
  recentApps: DockRecentRecord[];
  settings: DockSettingsState;
}

export interface DockLaunchTarget {
  kind: "finder" | "app" | "trash";
  exePath?: string;
  aumid?: string;
  args?: string;
  openFiles?: string[];
}

export interface DockWindowBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CursorAndModifiers {
  screenX: number;
  screenY: number;
  altDown: boolean;
}

export interface ScreenBackdropSnapshot {
  dataUrl: string;
  sampledLuminance: number;
  width: number;
  height: number;
}

export interface DockMenuWindowEntry {
  hwnd: number;
  title: string;
  isForeground: boolean;
  isMinimized: boolean;
}

export interface DockContextMenuPayload {
  slotId: string;
  appLabel: string;
  kind: "finder" | "app" | "trash";
  exePath: string;
  aumid: string;
  args: string;
  isPinned: boolean;
  isRunning: boolean;
  isBackgroundOnly: boolean;
  pids: number[];
  windows: DockMenuWindowEntry[];
  openAtLogin: boolean;
  anchorScreenX: number;
  anchorScreenY: number;
  position: DockPosition;
  _hostRect?: ShellPopoverHostRect;
  _backdrop?: ScreenBackdropSnapshot;
}

export interface DockMenuActionEvent {
  slotId: string;
  action:
    | "open"
    | "hide"
    | "quit"
    | "force-quit"
    | "stop-background"
    | "toggle-pin"
    | "toggle-open-at-login"
    | "show-in-explorer"
    | "activate-window"
    | "open-trash";
  hwnd?: number;
}

export interface NativeFileDropEvent {
  phase: "enter" | "over" | "drop" | "leave";
  x: number;
  y: number;
  paths: string[];
}

export interface ResolvedIconPreview {
  iconDataUrl: string | null;
  iconFullBleed: boolean;
}

export interface ResolvedDropApp {
  sourcePath: string;
  isPinnableApp: boolean;
  id: string;
  label: string;
  exePath: string;
  aumid: string;
  args: string;
  iconDataUrl: string | null;
  iconFullBleed: boolean;
  iconKey?: string;
}

export type SettingsPaneId = "appearance" | "dock" | "menubar" | "customization";
export type PowerDialogKind = "restart" | "shutdown" | "logoff";
export type WindowCommandKind = "minimize" | "zoom" | "bring-all" | "show-all";
export type SystemActionKind =
  | "about-pc"
  | "system-settings"
  | "store"
  | "network-settings"
  | "power-settings"
  | "sound-settings"
  | "bluetooth-settings"
  | "display-settings"
  | "show-desktop"
  | "open-folder"
  | "open-path"
  | "lock"
  | "sleep"
  | "logoff"
  | "restart"
  | "shutdown";

export interface ShellSettings {
  version: number;
  liquidGlass: number;
  themePreference: ThemePreference;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  showMenuBarBackground: boolean;
  useCustomMenuBarLogo: boolean;
  menuBarAutohide: MenuBarAutohideMode;
  showClockSeconds: boolean;
  clockUse24h: boolean;
  showClockDate: boolean;
  showDayOfWeek: boolean;
  showWifi: boolean;
  showBattery: boolean;
  showBatteryPercent: boolean;
  showSound: boolean;
  showSpotlight: boolean;
  showControlCenter: boolean;
  wallpaperId: string;
}

export interface AudioDevice {
  id: string;
  name: string;
  isDefault: boolean;
  isMuted: boolean;
  volume: number;
}

export interface SystemStatusSnapshot {
  hasBattery: boolean;
  onAcPower: boolean;
  isCharging: boolean;
  batteryPercent: number;
  batterySecondsRemaining: number | null;
  networkKind: "offline" | "wifi" | "ethernet";
  wifiSignal: number;
  networkName: string;
  ipv4: string;
  volumeLevel: number;
  volumeMuted: boolean;
  audioDevices: AudioDevice[];
  username: string;
  osPrefers24h: boolean;
}

export interface RecentItemEntry {
  label: string;
  path: string;
  isApp: boolean;
  modifiedMs: number;
}

export interface OutsideClickEvent {
  screenX: number;
  screenY: number;
}

export interface ShellPopoverHostRect {
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
}

export type ShellPopoverKind =
  | "menubar-menu"
  | "calendar"
  | "network"
  | "battery"
  | "sound"
  | "control-center"
  | "spotlight";

export interface ShellPopoverPayload {
  kind: ShellPopoverKind;
  anchorScreenX: number;
  anchorScreenRight: number;
  anchorScreenBottom: number;
  monitorIndex: number;
  menuKey?: string;
  targetHwnd?: number;
  targetAppLabel?: string;
  targetAppExePath?: string;
  targetPid?: number;
  altHeld?: boolean;
  showHelpSearch?: boolean;
  menuSnapshot?: unknown;
  statusSnapshot?: SystemStatusSnapshot;
  settingsSnapshot?: ShellSettings;
  recentItems?: RecentItemEntry[];
  trackedWindows?: TrackedWindow[];
  _hostRect?: ShellPopoverHostRect;
  _backdrop?: ScreenBackdropSnapshot;
}

export interface PowerDialogPayload {
  kind: PowerDialogKind;
  username: string;
}

export interface NativeBridge {
  readonly isNative: boolean;
  getSystemAppearance(): Promise<SystemAppearance>;
  getMonitors(): Promise<MonitorSnapshot[]>;
  captureBlurredWallpaper(monitorIndex: number, blurRadius: number): Promise<BlurredWallpaperResult>;
  setWindowClickThroughRects(windowLabel: string, rects: RegionRect[]): Promise<void>;
  syncWindowBackdropBlur(windowLabel: string, spec: BackdropBlurSpec): Promise<void>;
  toggleOverlaySpike(visible: boolean, useDwmFallback: boolean): Promise<OverlaySpikeStatus>;
  getForegroundHwnd(): Promise<number>;
  setMenuKeyboardHook(enabled: boolean, swallowNavKeys: boolean): Promise<void>;
  setSpikeAppBar(enabled: boolean, heightPx: number): Promise<MonitorSnapshot[]>;
  getFullscreenState(monitorIndex: number): Promise<FullscreenState>;
  getTaskbarVisibility(): Promise<boolean>;
  enumerateWindows(extractIcons: boolean): Promise<TrackedWindow[]>;
  activateWindow(hwnd: number): Promise<void>;
  closeWindow(hwnd: number): Promise<void>;
  onMenuKey(cb: (ev: MenuKeyEvent) => void): Promise<() => void>;
  onWindowEvent(cb: (ev: WindowTrackerEvent) => void): Promise<() => void>;

  // M2 Dock commands
  loadDockConfig(): Promise<DockPersistedConfig>;
  saveDockConfig(config: DockPersistedConfig): Promise<void>;
  onDockConfigChanged(cb: (config: DockPersistedConfig) => void): Promise<() => void>;
  enumerateBackgroundApps(): Promise<BackgroundAppProcess[]>;
  launchDockApp(target: DockLaunchTarget): Promise<void>;
  hideAppWindows(hwnds: number[]): Promise<void>;
  terminateApp(pids: number[], force: boolean): Promise<void>;
  showInExplorer(path: string): Promise<void>;
  getOpenAtLogin(appId: string, exePath: string, aumid: string): Promise<boolean>;
  setOpenAtLogin(appId: string, exePath: string, aumid: string, args: string, enabled: boolean): Promise<boolean>;
  getShellAutostart(): Promise<boolean>;
  setShellAutostart(enabled: boolean): Promise<boolean>;
  setDockAppBar(
    position: DockPosition,
    thicknessPx: number,
    monitorIndex: number,
    enabled: boolean
  ): Promise<MonitorSnapshot[]>;
  ensureDockOverlayWindow(visible: boolean, bounds: DockWindowBounds): Promise<void>;
  getCursorAndModifiers(): Promise<CursorAndModifiers>;
  openDockContextMenuPopover(payload: DockContextMenuPayload): Promise<void>;
  getPendingDockMenuPayload(): Promise<DockContextMenuPayload | null>;
  closePopoverWindow(): Promise<void>;
  dispatchDockMenuAction(action: DockMenuActionEvent): Promise<void>;
  onDockContextMenuPayload(cb: (payload: DockContextMenuPayload) => void): Promise<() => void>;
  onDockMenuAction(cb: (action: DockMenuActionEvent) => void): Promise<() => void>;
  onNativeFileDrop(cb: (ev: NativeFileDropEvent) => void): Promise<() => void>;
  resolveIconPreview(exePath: string, aumid: string): Promise<ResolvedIconPreview>;
  inspectDropPaths(paths: string[]): Promise<ResolvedDropApp[]>;

  // M3 Menu bar, System Status & Settings commands
  getShellSettings(): Promise<ShellSettings>;
  saveShellSettings(settings: ShellSettings): Promise<ShellSettings>;
  onShellSettingsChanged(cb: (settings: ShellSettings) => void): Promise<() => void>;
  sampleMonitorTopLuminance(monitorIndex: number, stripHeightPx: number): Promise<number>;
  querySystemStatus(): Promise<SystemStatusSnapshot>;
  setMasterVolume(level: number, muted: boolean): Promise<void>;
  enumerateRecentItems(): Promise<RecentItemEntry[]>;
  sendAppShortcut(
    targetHwnd: number,
    ctrl: boolean,
    alt: boolean,
    shift: boolean,
    win: boolean,
    vkCode: number
  ): Promise<void>;
  executeWindowCommand(hwnd: number, command: WindowCommandKind): Promise<void>;
  openSystemAction(action: SystemActionKind, arg?: string): Promise<void>;
  setMenuBarAppBar(monitorIndex: number, thicknessPx: number, enabled: boolean): Promise<MonitorSnapshot[]>;
  ensureMenuBarOverlayWindows(visible: boolean, barHeightLogical?: number): Promise<number[]>;
  setMenuInteractionWatch(enabled: boolean, swallowAllTyping: boolean): Promise<void>;
  onMenuOutsideClick(cb: (ev: OutsideClickEvent) => void): Promise<() => void>;
  openShellPopover(payload: ShellPopoverPayload): Promise<ShellPopoverHostRect>;
  getPendingShellPopover(): Promise<ShellPopoverPayload | null>;
  closeShellPopover(): Promise<void>;
  onShellPopoverPayload(cb: (payload: ShellPopoverPayload) => void): Promise<() => void>;
  onShellPopoverClosed(cb: () => void): Promise<() => void>;
  openSettingsWindow(pane?: SettingsPaneId): Promise<void>;
  onSettingsPaneChange(cb: (pane: SettingsPaneId) => void): Promise<() => void>;
  openForceQuitWindow(): Promise<void>;
  openPowerDialogWindow(kind: PowerDialogKind, username?: string): Promise<void>;
  getPendingPowerDialog(): Promise<PowerDialogPayload | null>;
  onPowerDialogPayload(cb: (payload: PowerDialogPayload) => void): Promise<() => void>;
  closeAuxWindow(label: "settings" | "force-quit" | "power-dialog"): Promise<void>;
  minimizeAuxWindow(label: "settings" | "force-quit" | "power-dialog"): Promise<void>;
  quitGgshell(): Promise<void>;
}
