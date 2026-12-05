import {
  DEFAULT_STATUS_ITEM_ORDER,
  type BackdropBlurSpec,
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

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const MOCK_TRAY_ICONS: TrayIconEntry[] = [
  {
    id: "mock:discord",
    ownerHwnd: 91001,
    uid: 1,
    pid: 24100,
    tooltip: "Discord",
    appName: "Discord",
    exePath: "C:\\Users\\Alex\\AppData\\Local\\Discord\\app-1.0\\Discord.exe",
    iconDataUrl: svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="1" y="2" width="14" height="12" rx="4" fill="#5865F2"/><circle cx="6" cy="8" r="1.4" fill="#fff"/><circle cx="10" cy="8" r="1.4" fill="#fff"/></svg>'
    ),
  },
  {
    id: "mock:steam",
    ownerHwnd: 91002,
    uid: 1,
    pid: 24200,
    tooltip: "Steam",
    appName: "Steam",
    exePath: "C:\\Program Files (x86)\\Steam\\steam.exe",
    iconDataUrl: svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#1b2838"/><circle cx="10.2" cy="5.8" r="2.2" fill="none" stroke="#fff" stroke-width="1.4"/><circle cx="5.4" cy="10.4" r="1.7" fill="#fff"/><path d="M6.6 9.4l2.4-2.2" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>'
    ),
  },
  {
    id: "mock:nvidia",
    ownerHwnd: 91003,
    uid: 1,
    pid: 24300,
    tooltip: "NVIDIA Settings",
    appName: "NVIDIA App",
    exePath: "C:\\Program Files\\NVIDIA Corporation\\NVIDIA App\\CEF\\NVIDIA Overlay.exe",
    iconDataUrl: svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="1" y="1" width="14" height="14" rx="3" fill="#76B900"/><path d="M3.5 8.5c2-3 6.5-3 8.5 0-2 2.5-6.5 2.5-8.5 0zm3.5 0a1 1 0 102 0 1 1 0 00-2 0z" fill="#fff"/></svg>'
    ),
  },
];

function renderMockWallpaperDataUrl(blurRadius: number): string {
  const safeBlur = Math.max(0, Math.min(48, blurRadius));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0.2" y2="1">
        <stop offset="0%" stop-color="#1b3a5c"/>
        <stop offset="48%" stop-color="#d27a55"/>
        <stop offset="76%" stop-color="#f2b872"/>
        <stop offset="100%" stop-color="#223647"/>
      </linearGradient>
      <radialGradient id="sun" cx="62%" cy="56%" r="36%">
        <stop offset="0%" stop-color="#fff4d6" stop-opacity="0.95"/>
        <stop offset="100%" stop-color="#f2b872" stop-opacity="0"/>
      </radialGradient>
      <filter id="b"><feGaussianBlur stdDeviation="${safeBlur * 0.4}"/></filter>
    </defs>
    <g filter="url(#b)">
      <rect width="960" height="540" fill="url(#sky)"/>
      <rect width="960" height="540" fill="url(#sun)"/>
      <path d="M0 390 Q240 340 480 385 T960 365 L960 540 L0 540 Z" fill="#172838" opacity="0.88"/>
      <path d="M180 390 L188 220 L196 390 M540 382 L550 185 L560 382" stroke="#b9422f" stroke-width="5" fill="none"/>
      <path d="M0 305 Q192 385 370 250 Q465 340 550 190 Q730 355 960 280" stroke="#c84c36" stroke-width="3" fill="none"/>
    </g>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function createInitialMockDockConfig(): DockPersistedConfig {
  return {
    version: 2,
    pinnedApps: [
      {
        id: "browser",
        label: "Safari",
        exePath: "C:\\Program Files\\GGBrowser\\browser.exe",
        aumid: "",
        args: "",
        iconKey: "browser",
        iconFullBleed: true,
      },
      {
        id: "terminal",
        label: "Terminal",
        exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
        aumid: "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
        args: "",
        iconKey: "terminal",
        iconFullBleed: true,
      },
      {
        id: "music",
        label: "Music",
        exePath: "C:\\Program Files\\GGMusic\\music.exe",
        aumid: "",
        args: "",
        iconKey: "music",
        iconFullBleed: true,
      },
      {
        id: "notes",
        label: "Notes",
        exePath: "C:\\Program Files\\GGNotes\\notes.exe",
        aumid: "",
        args: "",
        iconKey: "notes",
        iconFullBleed: true,
      },
      {
        id: "legacy-win",
        label: "Legacy Win32",
        exePath: "C:\\Program Files\\LegacyTool\\tool.exe",
        aumid: "",
        args: "",
        iconKey: "legacy-win",
        iconFullBleed: false,
      },
      {
        id: "settings",
        label: "Settings",
        exePath: "C:\\Windows\\System32\\control.exe",
        aumid: "",
        args: "",
        iconKey: "settings",
        iconFullBleed: true,
      },
    ],
    recentApps: [
      {
        id: "recent-photos",
        label: "Preview",
        exePath: "C:\\Program Files\\GGPreview\\preview.exe",
        aumid: "",
        args: "",
        iconKey: "browser",
        iconFullBleed: true,
        lastUsedMs: Date.now() - 120000,
      },
    ],
    settings: {
      iconSize: 64,
      magnificationEnabled: true,
      magnifiedSize: 104,
      position: "bottom",
      minimizeEffect: "scale",
      animateOpeningApplications: true,
      autoHide: false,
      showIndicators: true,
      showSuggestedAndRecentApps: true,
    },
  };
}

export function createMockNativeBridge(): NativeBridge {
  let appBarReservedTop = 0;
  let menuBarAppBarTop = 0;
  let dockBar: { pos: DockPosition; px: number; enabled: boolean } = {
    pos: "bottom",
    px: 0,
    enabled: false,
  };
  let overlayVisible = false;
  let hookEnabled = false;
  let fgHwnd = 1001;
  let nextHwnd = 1050;
  let nextPid = 12000;
  let altDown = false;
  let gameDockOverlayActive = false;
  let showDesktopHiddenHwnds: number[] = [];
  let dockConfig = createInitialMockDockConfig();
  let shellSettings: ShellSettings = {
    version: 1,
    liquidGlass: 0.5,
    themePreference: "auto",
    reduceTransparency: false,
    reduceMotion: false,
    showMenuBarBackground: false,
    useCustomMenuBarLogo: false,
    showMenuBarHoverPill: false,
    useRedBlackSettingsTheme: true,
    menuBarAutohide: "fullscreen",
    showClockSeconds: false,
    clockUse24h: false,
    showClockDate: true,
    showDayOfWeek: true,
    flashClockSeparators: false,
    showClockAmPm: true,
    showWifi: true,
    showBattery: true,
    showBatteryPercent: false,
    showSound: true,
    showInputSource: true,
    showBluetooth: false,
    showDisplay: false,
    showSpotlight: true,
    showControlCenter: true,
    showTrayIcons: true,
    collapseTrayIcons: false,
    hiddenTrayIcons: [],
    statusItemOrder: [...DEFAULT_STATUS_ITEM_ORDER],
    wallpaperId: "golden-gate-sunlit",
    language: "en",
  };
  let mockSystemStatus: SystemStatusSnapshot = {
    hasBattery: true,
    onAcPower: true,
    isCharging: true,
    batteryPercent: 87,
    batterySecondsRemaining: 14700,
    networkKind: "wifi",
    wifiSignal: 88,
    networkName: "Studio-5G",
    ipv4: "192.168.1.42",
    volumeLevel: 0.64,
    volumeMuted: false,
    audioDevices: [
      {
        id: "mock-speakers",
        name: "Mac Studio Speakers",
        isDefault: true,
        isMuted: false,
        volume: 0.64,
      },
      {
        id: "mock-headphones",
        name: "Studio Headphones (USB-C)",
        isDefault: false,
        isMuted: false,
        volume: 0.48,
      },
    ],
    username: "Alex",
    osPrefers24h: false,
    inputSourceCode: "EN",
    inputSourceName: "English (US)",
    inputSources: [
      { hkl: "0x04090409", code: "EN", name: "English (US)", isActive: true },
      { hkl: "0x04190419", code: "RU", name: "Russian", isActive: false },
    ],
    bluetoothAvailable: true,
    bluetoothEnabled: true,
    bluetoothDevices: [
      { name: "AirPods Pro", connected: true, address: "A4:83:E7:19:44:10" },
      { name: "Magic Mouse", connected: true, address: "D8:BB:2C:71:99:02" },
    ],
    brightnessSupported: true,
    brightnessPercent: 78,
    media: {
      active: true,
      playing: true,
      title: "Midnight in San Francisco",
      artist: "Golden Gate Quartet",
      app: "Music",
    },
    nearbyShareMode: 1,
  };
  const mockRecentItems: RecentItemEntry[] = [
    {
      label: "GGShell Architecture.md",
      path: "D:\\Src\\Hardest\\Megushell\\Agent.md",
      isApp: false,
      modifiedMs: Date.now() - 180_000,
    },
    {
      label: "Q4 Design Review.pdf",
      path: "C:\\Users\\Alex\\Documents\\Q4 Design Review.pdf",
      isApp: false,
      modifiedMs: Date.now() - 940_000,
    },
    {
      label: "Windows Terminal",
      path: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
      isApp: true,
      modifiedMs: Date.now() - 1_800_000,
    },
    {
      label: "Visual Studio Code",
      path: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
      isApp: true,
      modifiedMs: Date.now() - 3_600_000,
    },
  ];
  let pendingPowerDialog: PowerDialogPayload | null = null;
  let pendingShellPopover: ShellPopoverPayload | null = null;
  let pendingDockDragGhost: DockDragGhostPayload | null = null;
  let mockGhostSeq = 1;
  const openAtLoginSet = new Set<string>(["terminal"]);
  const keyListeners = new Set<(ev: MenuKeyEvent) => void>();
  const winListeners = new Set<(ev: WindowTrackerEvent) => void>();
  const popoverPayloadListeners = new Set<(payload: DockContextMenuPayload) => void>();
  const menuActionListeners = new Set<(action: DockMenuActionEvent) => void>();
  const dockDragGhostListeners = new Set<(payload: DockDragGhostPayload) => void>();
  const dockDragGhostUpdateListeners = new Set<(update: DockDragGhostUpdate) => void>();
  const dockDragGhostReadyListeners = new Set<(seq: number) => void>();
  const dockDragGhostClosedListeners = new Set<(seq: number | null) => void>();
  const fileDropListeners = new Set<(ev: NativeFileDropEvent) => void>();
  const dockConfigListeners = new Set<(config: DockPersistedConfig) => void>();
  const shellSettingsListeners = new Set<(settings: ShellSettings) => void>();
  const outsideClickListeners = new Set<(ev: OutsideClickEvent) => void>();
  const shellPopoverListeners = new Set<(payload: ShellPopoverPayload) => void>();
  const shellPopoverCloseReqListeners = new Set<() => void>();
  const shellPopoverClosingListeners = new Set<() => void>();
  const shellPopoverClosedListeners = new Set<() => void>();
  const settingsPaneListeners = new Set<(pane: SettingsPaneId) => void>();
  const powerDialogListeners = new Set<(payload: PowerDialogPayload) => void>();
  const gameDockOverlayListeners = new Set<(active: boolean) => void>();
  const trayIconsListeners = new Set<(generation: number) => void>();
  const recycleBinListeners = new Set<(state: RecycleBinState) => void>();
  let trayGeneration = 1;
  let mockRecycleBin: RecycleBinState = { hasItems: true, itemCount: 3, totalSizeBytes: 128_400 };
  const emitRecycleBin = () => {
    const snap = { ...mockRecycleBin };
    for (const listener of recycleBinListeners) {
      listener(snap);
    }
  };

  let mockWindows: TrackedWindow[] = [
    {
      hwnd: 1001,
      pid: 4240,
      title: "File Explorer — Projects",
      exePath: "C:\\Windows\\explorer.exe",
      aumid: "Microsoft.Windows.Explorer",
      isMinimized: false,
      isForeground: true,
      isFlashing: false,
      isUwp: false,
      iconDataUrl: null,
      iconFullBleed: false,
    },
    {
      hwnd: 1002,
      pid: 9812,
      title: "Windows Terminal",
      exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
      aumid: "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
      isMinimized: false,
      isForeground: false,
      isFlashing: false,
      isUwp: true,
      iconDataUrl: null,
      iconFullBleed: true,
    },
    {
      hwnd: 1003,
      pid: 11204,
      title: "Notepad — scratch.txt",
      exePath: "C:\\Windows\\System32\\notepad.exe",
      aumid: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App",
      isMinimized: true,
      isForeground: false,
      isFlashing: true,
      isUwp: false,
      iconDataUrl: null,
      iconFullBleed: false,
    },
  ];

  let backgroundProcesses: BackgroundAppProcess[] = [
    {
      pid: 5510,
      exePath: "C:\\Program Files\\GGMusic\\music.exe",
      name: "Music",
    },
  ];

  const emitWin = (kind: string, hwnd: number) => {
    for (const listener of winListeners) {
      listener({ kind, hwnd });
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("keydown", (event) => {
      altDown = event.altKey;
      if (!hookEnabled) return;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape"].includes(event.key)) {
        event.preventDefault();
      }
      const payload: MenuKeyEvent = {
        vkCode: event.keyCode,
        scanCode: 0,
        isDown: true,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        win: event.metaKey,
        charText: event.key.length === 1 ? event.key : "",
      };
      for (const listener of keyListeners) {
        listener(payload);
      }
    });
    window.addEventListener("keyup", (event) => {
      altDown = event.altKey;
    });
    window.addEventListener("blur", () => {
      altDown = false;
    });
  }

  return {
    isNative: false,

    async getSystemAppearance(): Promise<SystemAppearance> {
      const darkMode =
        typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
      const reduceMotion =
        typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      return {
        darkMode: Boolean(darkMode),
        reduceTransparency: false,
        reduceMotion: Boolean(reduceMotion),
        accentHex: "#0a84ff",
        textScale: 1,
      };
    },

    async getMonitors(): Promise<MonitorSnapshot[]> {
      const dockBottom = dockBar.enabled && dockBar.pos === "bottom" ? dockBar.px : 48;
      const dockLeft = dockBar.enabled && dockBar.pos === "left" ? dockBar.px : 0;
      const dockRight = dockBar.enabled && dockBar.pos === "right" ? dockBar.px : 0;
      return [
        {
          index: 0,
          devicePath: "\\\\.\\DISPLAY1 (Mock)",
          left: 0,
          top: 0,
          right: 1920,
          bottom: 1080,
          workLeft: dockLeft,
          workTop: appBarReservedTop,
          workRight: 1920 - dockRight,
          workBottom: 1080 - dockBottom,
          dpiX: 96,
          dpiY: 96,
          isPrimary: true,
          wallpaperPosition: 4,
          bgColorRgb: 0x1b3a5c,
        },
      ];
    },

    async captureBlurredWallpaper(monitorIndex: number, blurRadius: number): Promise<BlurredWallpaperResult> {
      const start = performance.now();
      const dataUrl = renderMockWallpaperDataUrl(blurRadius);
      return {
        monitorIndex,
        width: 960,
        height: 540,
        elapsedMs: Number((performance.now() - start).toFixed(2)),
        dataUrl,
      };
    },

    async setWindowClickThroughRects(_windowLabel: string, _rects: RegionRect[]): Promise<void> {
      // No-op in web sandbox.
    },

    async syncWindowBackdropBlur(_windowLabel: string, _spec: BackdropBlurSpec): Promise<void> {
      // No-op in web sandbox.
    },

    async syncWindowBackdropBlurRects(_windowLabel: string, _spec: unknown): Promise<void> {
      // No-op in web sandbox.
    },

    async toggleOverlaySpike(visible: boolean, _useDwmFallback: boolean): Promise<OverlaySpikeStatus> {
      overlayVisible = visible;
      return {
        overlayVisible,
        overlayHwnd: 0,
        windowLeft: 660,
        windowTop: 780,
        windowWidth: 600,
        windowHeight: 200,
      };
    },

    async getForegroundHwnd(): Promise<number> {
      return fgHwnd;
    },

    async setMenuKeyboardHook(enabled: boolean): Promise<void> {
      hookEnabled = enabled;
    },

    async setSpikeAppBar(enabled: boolean, heightPx: number): Promise<MonitorSnapshot[]> {
      appBarReservedTop = enabled ? heightPx : 0;
      return this.getMonitors();
    },

    async getFullscreenState(_monitorIndex: number): Promise<FullscreenState> {
      return {
        isFullscreen: false,
        isMaximized: false,
        isD3dExclusive: false,
        qunsCode: 1,
        foregroundHwnd: fgHwnd,
      };
    },

    async getTaskbarVisibility(): Promise<boolean> {
      return true;
    },

    async enumerateWindows(_extractIcons: boolean): Promise<TrackedWindow[]> {
      return mockWindows.map((w) => ({
        ...w,
        isForeground: w.hwnd === fgHwnd && !w.isMinimized,
      }));
    },

    async activateWindow(hwnd: number): Promise<void> {
      mockWindows = mockWindows.map((w) =>
        w.hwnd === hwnd
          ? { ...w, isMinimized: false, isForeground: true, isFlashing: false }
          : { ...w, isForeground: false }
      );
      fgHwnd = hwnd;
      emitWin("foreground", hwnd);
    },

    async closeWindow(hwnd: number): Promise<void> {
      const closing = mockWindows.find((w) => w.hwnd === hwnd);
      mockWindows = mockWindows.filter((w) => w.hwnd !== hwnd);
      if (fgHwnd === hwnd) {
        fgHwnd = mockWindows.find((w) => !w.isMinimized)?.hwnd ?? 0;
      }
      if (closing) {
        emitWin("destroy", hwnd);
      }
    },

    async onMenuKey(cb: (ev: MenuKeyEvent) => void): Promise<() => void> {
      keyListeners.add(cb);
      return () => {
        keyListeners.delete(cb);
      };
    },

    async onWindowEvent(cb: (ev: WindowTrackerEvent) => void): Promise<() => void> {
      winListeners.add(cb);
      return () => {
        winListeners.delete(cb);
      };
    },

    async loadDockConfig(): Promise<DockPersistedConfig> {
      return structuredClone(dockConfig);
    },

    async saveDockConfig(config: DockPersistedConfig): Promise<void> {
      dockConfig = structuredClone(config);
      for (const listener of dockConfigListeners) {
        listener(structuredClone(dockConfig));
      }
    },

    async onDockConfigChanged(cb: (config: DockPersistedConfig) => void): Promise<() => void> {
      dockConfigListeners.add(cb);
      return () => {
        dockConfigListeners.delete(cb);
      };
    },

    async enumerateBackgroundApps(): Promise<BackgroundAppProcess[]> {
      return [...backgroundProcesses];
    },

    async launchDockApp(target: DockLaunchTarget): Promise<void> {
      const exe =
        target.kind === "finder"
          ? "C:\\Windows\\explorer.exe"
          : target.kind === "trash"
            ? "shell:RecycleBinFolder"
            : target.exePath || "";
      const existing = mockWindows.find(
        (w) =>
          (exe && w.exePath.toLowerCase() === exe.toLowerCase()) ||
          (target.aumid && w.aumid.toLowerCase() === target.aumid.toLowerCase())
      );
      if (existing) {
        await this.activateWindow(existing.hwnd);
        return;
      }

      // Simulate realistic launch delay so the sandbox Dock demonstrates repeating launch bounce.
      const baseName =
        target.kind === "finder"
          ? "File Explorer"
          : target.kind === "trash"
            ? "Recycle Bin"
            : exe.split("\\").pop()?.replace(/\.exe$/i, "") || "App";
      const fileSuffix = target.openFiles?.length ? ` — ${target.openFiles[0]}` : "";
      window.setTimeout(() => {
        const createdHwnd = ++nextHwnd;
        const pid = ++nextPid;
        mockWindows = mockWindows.map((w) => ({ ...w, isForeground: false }));
        mockWindows.push({
          hwnd: createdHwnd,
          pid,
          title: `${baseName}${fileSuffix}`,
          exePath: exe || `C:\\Program Files\\${baseName}\\${baseName}.exe`,
          aumid: target.aumid ?? "",
          isMinimized: false,
          isForeground: true,
          isFlashing: false,
          isUwp: Boolean(target.aumid),
          iconDataUrl: null,
          iconFullBleed: target.exePath?.includes("LegacyTool") ? false : true,
        });
        fgHwnd = createdHwnd;
        emitWin("create", createdHwnd);
        emitWin("foreground", createdHwnd);
      }, 950);
    },

    async hideAppWindows(hwnds: number[]): Promise<void> {
      const set = new Set(hwnds);
      mockWindows = mockWindows.map((w) =>
        set.has(w.hwnd) ? { ...w, isMinimized: true, isForeground: false } : w
      );
      if (set.has(fgHwnd)) {
        fgHwnd = mockWindows.find((w) => !w.isMinimized)?.hwnd ?? 0;
      }
      for (const h of hwnds) {
        emitWin("minimizestart", h);
      }
    },

    async terminateApp(pids: number[], _force: boolean): Promise<void> {
      const pidSet = new Set(pids);
      const removed = mockWindows.filter((w) => pidSet.has(w.pid));
      mockWindows = mockWindows.filter((w) => !pidSet.has(w.pid));
      backgroundProcesses = backgroundProcesses.filter((b) => !pidSet.has(b.pid));
      for (const w of removed) {
        emitWin("destroy", w.hwnd);
      }
      if (!removed.length) {
        emitWin("foreground", fgHwnd);
      }
    },

    async showInExplorer(_path: string): Promise<void> {
      // Sandbox no-op (native opens Explorer highlighting executable).
    },

    async getOpenAtLogin(appId: string, _exePath: string, _aumid: string): Promise<boolean> {
      return openAtLoginSet.has(appId);
    },

    async setOpenAtLogin(
      appId: string,
      _exePath: string,
      _aumid: string,
      _args: string,
      enabled: boolean
    ): Promise<boolean> {
      if (enabled) openAtLoginSet.add(appId);
      else openAtLoginSet.delete(appId);
      return enabled;
    },

    async getShellAutostart(): Promise<boolean> {
      return openAtLoginSet.has("__ggshell_desktop__");
    },

    async setShellAutostart(enabled: boolean): Promise<boolean> {
      if (enabled) openAtLoginSet.add("__ggshell_desktop__");
      else openAtLoginSet.delete("__ggshell_desktop__");
      return enabled;
    },

    async setDockAppBar(
      position: DockPosition,
      thicknessPx: number,
      _monitorIndex: number,
      enabled: boolean
    ): Promise<MonitorSnapshot[]> {
      dockBar = { pos: position, px: enabled ? thicknessPx : 0, enabled };
      return this.getMonitors();
    },

    async ensureDockOverlayWindow(_visible: boolean, _bounds: DockWindowBounds): Promise<void> {
      // No-op in web sandbox.
    },

    async getCursorAndModifiers(): Promise<CursorAndModifiers> {
      return { screenX: 0, screenY: 0, altDown };
    },

    async setGameDockOverlay(active: boolean, _restoreGameFocus = false): Promise<boolean> {
      if (gameDockOverlayActive !== active) {
        gameDockOverlayActive = active;
        for (const listener of gameDockOverlayListeners) {
          listener(active);
        }
      }
      return gameDockOverlayActive;
    },

    async getGameDockOverlayState(): Promise<boolean> {
      return gameDockOverlayActive;
    },

    async onGameDockOverlayChanged(cb: (active: boolean) => void): Promise<() => void> {
      gameDockOverlayListeners.add(cb);
      return () => {
        gameDockOverlayListeners.delete(cb);
      };
    },

    async openDockContextMenuPopover(payload: DockContextMenuPayload): Promise<void> {
      for (const listener of popoverPayloadListeners) {
        listener(payload);
      }
    },

    async getPendingDockMenuPayload(): Promise<DockContextMenuPayload | null> {
      return null;
    },

    async closePopoverWindow(_expectedSeq?: number): Promise<void> {
      // Popover UI listens directly in sandbox.
    },

    async revealPopoverWindow(_seq: number, _openAnim?: PopoverOpenAnimSpec): Promise<void> {
      // Sandbox has no native DWM cloak.
    },

    async finishPopoverPrewarm(): Promise<void> {
      // Sandbox has no prewarmed popover window.
    },

    async dispatchDockMenuAction(action: DockMenuActionEvent): Promise<void> {
      for (const listener of menuActionListeners) {
        listener(action);
      }
    },

    async onDockContextMenuPayload(cb: (payload: DockContextMenuPayload) => void): Promise<() => void> {
      popoverPayloadListeners.add(cb);
      return () => {
        popoverPayloadListeners.delete(cb);
      };
    },

    async onDockMenuAction(cb: (action: DockMenuActionEvent) => void): Promise<() => void> {
      menuActionListeners.add(cb);
      return () => {
        menuActionListeners.delete(cb);
      };
    },

    async getRecycleBinState(): Promise<RecycleBinState> {
      return { ...mockRecycleBin };
    },

    async emptyRecycleBin(): Promise<RecycleBinState> {
      mockRecycleBin = { hasItems: false, itemCount: 0, totalSizeBytes: 0 };
      emitRecycleBin();
      return { ...mockRecycleBin };
    },

    async onRecycleBinChanged(cb: (state: RecycleBinState) => void): Promise<() => void> {
      recycleBinListeners.add(cb);
      return () => {
        recycleBinListeners.delete(cb);
      };
    },

    async onNativeFileDrop(cb: (ev: NativeFileDropEvent) => void): Promise<() => void> {
      fileDropListeners.add(cb);
      return () => {
        fileDropListeners.delete(cb);
      };
    },

    async resolveIconPreview(_exePath: string, _aumid: string): Promise<ResolvedIconPreview> {
      return { iconDataUrl: null, iconFullBleed: true };
    },

    async inspectDropPaths(paths: string[]): Promise<ResolvedDropApp[]> {
      return paths.slice(0, 16).map((sourcePath) => {
        const clean = sourcePath.trim().replace(/^"+|"+$/g, "");
        const file = clean.replace(/\//g, "\\").split("\\").pop() ?? "";
        const lower = file.toLowerCase();
        const isAppExt =
          lower.endsWith(".exe") ||
          lower.endsWith(".lnk") ||
          lower.endsWith(".appref-ms") ||
          lower.endsWith(".url");
        const isExplorer =
          lower === "explorer.exe" || lower === "file explorer.lnk" || lower === "explorer.lnk";
        if (!file || !isAppExt || isExplorer) {
          return {
            sourcePath,
            isPinnableApp: false,
            id: "",
            label: "",
            exePath: "",
            aumid: "",
            args: "",
            iconDataUrl: null,
            iconFullBleed: false,
          };
        }
        const rawStem = file.replace(/\.(exe|lnk|appref-ms|url)$/i, "").trim() || "Application";
        const label =
          lower.endsWith(".exe") && /^[a-z]/.test(rawStem)
            ? rawStem.charAt(0).toUpperCase() + rawStem.slice(1)
            : rawStem;
        const norm = clean.replace(/\//g, "\\").toLowerCase();
        const normalizedExe = lower.endsWith(".lnk")
          ? `C:\\Program Files\\${label}\\${label}.exe`
          : clean.replace(/\//g, "\\");
        const stemLower = rawStem.toLowerCase();
        let iconKey: string | undefined;
        if (stemLower.includes("terminal")) iconKey = "terminal";
        else if (stemLower.includes("music") || stemLower.includes("spotify")) iconKey = "music";
        else if (stemLower.includes("note")) iconKey = "notes";
        else if (stemLower.includes("setting")) iconKey = "settings";
        else if (stemLower.includes("safari") || stemLower.includes("chrome") || stemLower.includes("browser"))
          iconKey = "browser";
        return {
          sourcePath,
          isPinnableApp: true,
          id: `pin-${norm.replace(/[^a-z0-9]+/g, "-")}`,
          label,
          exePath: normalizedExe,
          aumid: "",
          args: "",
          iconDataUrl: null,
          iconFullBleed: true,
          iconKey,
        };
      });
    },

    async getShellSettings(): Promise<ShellSettings> {
      return structuredClone(shellSettings);
    },

    async saveShellSettings(settings: ShellSettings): Promise<ShellSettings> {
      shellSettings = structuredClone(settings);
      for (const listener of shellSettingsListeners) {
        listener(structuredClone(shellSettings));
      }
      return structuredClone(shellSettings);
    },

    async onShellSettingsChanged(cb: (settings: ShellSettings) => void): Promise<() => void> {
      shellSettingsListeners.add(cb);
      return () => {
        shellSettingsListeners.delete(cb);
      };
    },

    async sampleMonitorTopLuminance(monitorIndex: number, _stripHeightPx: number): Promise<number> {
      return monitorIndex === 1 ? 0.22 : 0.72;
    },

    async sampleMonitorTopLuminanceZones(
      monitorIndex: number,
      _stripHeightPx: number,
      _leftWidthPx?: number,
      _rightWidthPx?: number
    ) {
      const lum = monitorIndex === 1 ? 0.22 : 0.72;
      return { overall: lum, left: lum, right: lum };
    },

    async querySystemStatus(): Promise<SystemStatusSnapshot> {
      return structuredClone(mockSystemStatus);
    },

    async setMasterVolume(level: number, muted: boolean): Promise<void> {
      const clamped = Math.max(0, Math.min(1, level));
      mockSystemStatus = {
        ...mockSystemStatus,
        volumeLevel: clamped,
        volumeMuted: muted,
        audioDevices: mockSystemStatus.audioDevices.map((d) =>
          d.isDefault ? { ...d, volume: clamped, isMuted: muted } : d
        ),
      };
    },

    async setDefaultAudioDevice(deviceId: string): Promise<void> {
      const found = mockSystemStatus.audioDevices.find((d) => d.id === deviceId);
      if (!found) return;
      mockSystemStatus = {
        ...mockSystemStatus,
        volumeLevel: found.volume,
        volumeMuted: found.isMuted,
        audioDevices: mockSystemStatus.audioDevices.map((d) => ({
          ...d,
          isDefault: d.id === deviceId,
        })),
      };
    },

    async setKeyboardLayout(_targetHwnd: number, hkl: string): Promise<void> {
      const list = mockSystemStatus.inputSources ?? [];
      const hit = list.find((s) => s.hkl === hkl);
      if (!hit) return;
      mockSystemStatus = {
        ...mockSystemStatus,
        inputSourceCode: hit.code,
        inputSourceName: hit.name,
        inputSources: list.map((s) => ({ ...s, isActive: s.hkl === hkl })),
      };
    },

    async setDisplayBrightness(percent: number): Promise<void> {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      mockSystemStatus = {
        ...mockSystemStatus,
        brightnessSupported: true,
        brightnessPercent: clamped,
      };
    },

    async mediaControl(action: "toggle" | "next" | "previous"): Promise<void> {
      const cur = mockSystemStatus.media;
      if (!cur) return;
      if (action === "toggle") {
        mockSystemStatus = {
          ...mockSystemStatus,
          media: { ...cur, active: true, playing: !cur.playing },
        };
        return;
      }
      const nextTrack =
        action === "next"
          ? { title: "Bay Bridge Dawn", artist: "Marin Synth Ensemble" }
          : { title: "Midnight in San Francisco", artist: "Golden Gate Quartet" };
      mockSystemStatus = {
        ...mockSystemStatus,
        media: { ...cur, ...nextTrack, active: true, playing: true },
      };
    },

    async enumerateRecentItems(): Promise<RecentItemEntry[]> {
      return [...mockRecentItems];
    },

    async sendAppShortcut(
      _targetHwnd: number,
      _ctrl: boolean,
      _alt: boolean,
      _shift: boolean,
      _win: boolean,
      _vkCode: number
    ): Promise<void> {
      // Sandbox no-op: mock feedback is displayed directly by MenuBarStrip / sandbox UI.
    },

    async executeWindowCommand(hwnd: number, command: WindowCommandKind): Promise<void> {
      if (command === "minimize") {
        mockWindows = mockWindows.map((w) =>
          w.hwnd === hwnd ? { ...w, isMinimized: true, isForeground: false } : w
        );
        emitWin("minimizestart", hwnd);
        return;
      }
      if (command === "zoom") {
        await this.activateWindow(hwnd);
        return;
      }
      if (command === "bring-all") {
        const target = mockWindows.find((w) => w.hwnd === hwnd);
        if (!target) return;
        mockWindows = mockWindows.map((w) =>
          w.pid === target.pid ? { ...w, isMinimized: false, isForeground: w.hwnd === hwnd } : { ...w, isForeground: false }
        );
        fgHwnd = hwnd;
        emitWin("foreground", hwnd);
        return;
      }
      if (command === "show-all") {
        mockWindows = mockWindows.map((w) => ({ ...w, isMinimized: false }));
        emitWin("minimizeend", fgHwnd);
        return;
      }
      if (command.startsWith("tile-")) {
        await this.activateWindow(hwnd);
      }
    },

    async openSystemAction(action: SystemActionKind, _arg?: string): Promise<void> {
      if (action === "empty-trash") {
        mockRecycleBin = { hasItems: false, itemCount: 0, totalSizeBytes: 0 };
        emitRecycleBin();
        return;
      }
      if (action === "show-desktop") {
        const visible = mockWindows.filter((w) => !w.isMinimized);
        if (visible.length > 0) {
          const hiddenIds = visible.map((w) => w.hwnd);
          const hiddenSet = new Set(hiddenIds);
          showDesktopHiddenHwnds = hiddenIds;
          mockWindows = mockWindows.map((w) =>
            hiddenSet.has(w.hwnd) ? { ...w, isMinimized: true, isForeground: false } : w
          );
          fgHwnd = 0;
          for (const h of hiddenIds) {
            emitWin("minimizestart", h);
          }
        } else if (showDesktopHiddenHwnds.length > 0) {
          const restoreSet = new Set(showDesktopHiddenHwnds);
          const firstRestored = showDesktopHiddenHwnds[0] ?? 0;
          mockWindows = mockWindows.map((w) =>
            restoreSet.has(w.hwnd)
              ? { ...w, isMinimized: false, isForeground: w.hwnd === firstRestored }
              : { ...w, isForeground: false }
          );
          fgHwnd = firstRestored;
          showDesktopHiddenHwnds = [];
          emitWin("minimizeend", firstRestored);
          if (firstRestored) {
            emitWin("foreground", firstRestored);
          }
        }
      }
      // System dialogs and power actions are simulated inside sandbox views.
    },

    async setMenuBarAppBar(
      _monitorIndex: number,
      thicknessPx: number,
      enabled: boolean
    ): Promise<MonitorSnapshot[]> {
      menuBarAppBarTop = enabled ? Math.max(0, Math.min(64, thicknessPx)) : 0;
      appBarReservedTop = menuBarAppBarTop;
      return this.getMonitors();
    },

    async ensureMenuBarOverlayWindows(
      visible: boolean,
      _barHeightLogical?: number
    ): Promise<number[]> {
      return visible ? [0, 1] : [];
    },

    async setMenuInteractionWatch(enabled: boolean, _swallowAllTyping: boolean): Promise<void> {
      hookEnabled = enabled;
    },

    async onMenuOutsideClick(cb: (ev: OutsideClickEvent) => void): Promise<() => void> {
      outsideClickListeners.add(cb);
      return () => {
        outsideClickListeners.delete(cb);
      };
    },

    async openShellPopover(payload: ShellPopoverPayload): Promise<ShellPopoverHostRect> {
      const hostRect: ShellPopoverHostRect =
        payload.kind === "spotlight"
          ? {
              left: 652,
              top: Math.round(payload.anchorScreenBottom + 12),
              width: 616,
              height: 488,
              scale: 1,
            }
          : {
              left: Math.max(0, Math.round(payload.anchorScreenX - 24)),
              top: Math.round(payload.anchorScreenBottom),
              width: 780,
              height: 600,
              scale: 1,
            };
      pendingShellPopover = { ...payload, _hostRect: hostRect };
      for (const listener of shellPopoverListeners) {
        listener(pendingShellPopover);
      }
      return hostRect;
    },

    async getPendingShellPopover(): Promise<ShellPopoverPayload | null> {
      return pendingShellPopover ? structuredClone(pendingShellPopover) : null;
    },

    async beginCloseShellPopover(_seq?: number, _closeAnim?: PopoverCloseAnimSpec): Promise<void> {
      pendingShellPopover = null;
      for (const listener of shellPopoverClosingListeners) {
        listener();
      }
    },

    async requestCloseShellPopover(): Promise<void> {
      for (const listener of shellPopoverCloseReqListeners) {
        listener();
      }
    },

    async closeShellPopover(_expectedSeq?: number): Promise<void> {
      pendingShellPopover = null;
      for (const listener of shellPopoverClosedListeners) {
        listener();
      }
    },

    async onShellPopoverPayload(cb: (payload: ShellPopoverPayload) => void): Promise<() => void> {
      shellPopoverListeners.add(cb);
      return () => {
        shellPopoverListeners.delete(cb);
      };
    },

    async onShellPopoverCloseRequest(cb: () => void): Promise<() => void> {
      shellPopoverCloseReqListeners.add(cb);
      return () => {
        shellPopoverCloseReqListeners.delete(cb);
      };
    },

    async onShellPopoverClosing(cb: () => void): Promise<() => void> {
      shellPopoverClosingListeners.add(cb);
      return () => {
        shellPopoverClosingListeners.delete(cb);
      };
    },

    async onShellPopoverClosed(cb: () => void): Promise<() => void> {
      shellPopoverClosedListeners.add(cb);
      return () => {
        shellPopoverClosedListeners.delete(cb);
      };
    },

    async openSettingsWindow(pane?: SettingsPaneId): Promise<void> {
      const target = pane ?? "appearance";
      for (const listener of settingsPaneListeners) {
        listener(target);
      }
    },

    async onSettingsPaneChange(cb: (pane: SettingsPaneId) => void): Promise<() => void> {
      settingsPaneListeners.add(cb);
      return () => {
        settingsPaneListeners.delete(cb);
      };
    },

    async openForceQuitWindow(): Promise<void> {
      // Handled inline in sandbox.
    },

    async openPowerDialogWindow(kind: PowerDialogKind, username?: string): Promise<void> {
      pendingPowerDialog = { kind, username: username ?? mockSystemStatus.username };
      for (const listener of powerDialogListeners) {
        listener(pendingPowerDialog);
      }
    },

    async getPendingPowerDialog(): Promise<PowerDialogPayload | null> {
      return pendingPowerDialog ? structuredClone(pendingPowerDialog) : null;
    },

    async onPowerDialogPayload(cb: (payload: PowerDialogPayload) => void): Promise<() => void> {
      powerDialogListeners.add(cb);
      return () => {
        powerDialogListeners.delete(cb);
      };
    },

    async closeAuxWindow(_label: "settings" | "force-quit" | "power-dialog"): Promise<void> {
      pendingPowerDialog = null;
    },

    async minimizeAuxWindow(_label: "settings" | "force-quit" | "power-dialog"): Promise<void> {
      // No-op in web sandbox.
    },

    async quitGgshell(): Promise<void> {
      // No-op in web sandbox.
    },

    async enumerateTrayIcons(): Promise<TrayIconEntry[]> {
      return MOCK_TRAY_ICONS.map((item) => ({ ...item }));
    },

    async interactTrayIcon(
      _id: string,
      _action: TrayIconAction,
      _screenX: number,
      _screenY: number,
      _rect: TrayIconScreenRect
    ): Promise<void> {
      // No-op in web sandbox.
    },

    async refreshTrayIcons(): Promise<void> {
      trayGeneration += 1;
      for (const listener of trayIconsListeners) {
        listener(trayGeneration);
      }
    },

    async onTrayIconsChanged(cb: (generation: number) => void): Promise<() => void> {
      trayIconsListeners.add(cb);
      return () => {
        trayIconsListeners.delete(cb);
      };
    },

    async openDockDragGhost(payload: DockDragGhostPayload): Promise<number> {
      const seq = ++mockGhostSeq;
      pendingDockDragGhost = { ...payload, seq };
      for (const listener of dockDragGhostListeners) {
        listener(pendingDockDragGhost);
      }
      return seq;
    },

    async getPendingDockDragGhost(): Promise<DockDragGhostPayload | null> {
      return pendingDockDragGhost ? structuredClone(pendingDockDragGhost) : null;
    },

    async notifyDockDragGhostReady(seq: number): Promise<void> {
      for (const listener of dockDragGhostReadyListeners) {
        listener(seq);
      }
    },

    async setDockDragGhostVisible(
      _seq: number,
      _visible: boolean,
      _screenX: number,
      _screenY: number
    ): Promise<void> {
      // No-op in web sandbox.
    },

    async moveDockDragGhost(_seq: number, _screenX: number, _screenY: number): Promise<void> {
      // No-op in web sandbox.
    },

    async updateDockDragGhost(
      seq: number,
      showRemove: boolean,
      removePillBelow: boolean,
      poof: boolean
    ): Promise<void> {
      if (pendingDockDragGhost?.seq === seq) {
        pendingDockDragGhost = { ...pendingDockDragGhost, showRemove, removePillBelow, poof };
      }
      for (const listener of dockDragGhostUpdateListeners) {
        listener({ seq, showRemove, removePillBelow, poof });
      }
    },

    async closeDockDragGhost(expectedSeq?: number): Promise<void> {
      if (expectedSeq !== undefined && pendingDockDragGhost && pendingDockDragGhost.seq !== expectedSeq) {
        return;
      }
      pendingDockDragGhost = null;
      for (const listener of dockDragGhostClosedListeners) {
        listener(expectedSeq ?? null);
      }
    },

    async onDockDragGhostPayload(cb: (payload: DockDragGhostPayload) => void): Promise<() => void> {
      dockDragGhostListeners.add(cb);
      return () => {
        dockDragGhostListeners.delete(cb);
      };
    },

    async onDockDragGhostUpdate(cb: (update: DockDragGhostUpdate) => void): Promise<() => void> {
      dockDragGhostUpdateListeners.add(cb);
      return () => {
        dockDragGhostUpdateListeners.delete(cb);
      };
    },

    async onDockDragGhostReady(cb: (seq: number) => void): Promise<() => void> {
      dockDragGhostReadyListeners.add(cb);
      return () => {
        dockDragGhostReadyListeners.delete(cb);
      };
    },

    async onDockDragGhostClosed(cb: (seq: number | null) => void): Promise<() => void> {
      dockDragGhostClosedListeners.add(cb);
      return () => {
        dockDragGhostClosedListeners.delete(cb);
      };
    },
  };
}
