import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { MENUBAR_METRICS, resolveMenuBarAppearance } from "../design/menubar.tokens";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  BackdropBlurSpec,
  MonitorSnapshot,
  MovableStatusItemId,
  RecentItemEntry,
  RegionRect,
  SystemStatusSnapshot,
  TrackedWindow,
} from "../shared/ipc/types";
import { buildMenuBarMenus, resolveMenuBarAutohideState } from "./menuGeometry";
import { MenuBarStrip, type BarTriggerKey } from "./MenuBarStrip";
import type { TopMenuKey } from "./menuTypes";

const EMPTY_STATUS: SystemStatusSnapshot = {
  hasBattery: false,
  onAcPower: true,
  isCharging: false,
  batteryPercent: 100,
  batterySecondsRemaining: null,
  networkKind: "wifi",
  wifiSignal: 80,
  networkName: "",
  ipv4: "",
  volumeLevel: 0.7,
  volumeMuted: false,
  audioDevices: [],
  username: "User",
  osPrefers24h: false,
  inputSourceCode: "EN",
  inputSourceName: "English (US)",
  inputSources: [],
  bluetoothAvailable: false,
  bluetoothEnabled: false,
  bluetoothDevices: [],
  brightnessSupported: false,
  brightnessPercent: 100,
  media: { active: false, playing: false, title: "", artist: "", app: "" },
};

function parseMonitorIndex(): number {
  const params = new URLSearchParams(window.location.search);
  const raw = Number(params.get("monitor") ?? "0");
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
}

export function MenuBarWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const monitorIndex = useMemo(() => parseMonitorIndex(), []);
  const windowLabel = `menubar-${monitorIndex}`;

  const store = useAppearanceStore();
  const [monitor, setMonitor] = useState<MonitorSnapshot | null>(null);
  const [topLuminance, setTopLuminance] = useState(0.32);
  const [windows, setWindows] = useState<TrackedWindow[]>([]);
  const [recentItems, setRecentItems] = useState<RecentItemEntry[]>([]);
  const [status, setStatus] = useState<SystemStatusSnapshot>(EMPTY_STATUS);
  const [now, setNow] = useState(() => new Date());
  const [activeTrigger, setActiveTrigger] = useState<BarTriggerKey | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isD3dExclusive, setIsD3dExclusive] = useState(false);
  const [edgeHovered, setEdgeHovered] = useState(false);
  const [gameOverlayReveal, setGameOverlayReveal] = useState(false);
  const [staticWallpaperUrl, setStaticWallpaperUrl] = useState<string | null>(null);

  const edgeHideTimerRef = useRef<number | null>(null);
  const lastRectSigRef = useRef<string>("__init__");
  const lastAppBarSigRef = useRef<string>("");
  const lastBlurSigRef = useRef<string>("");
  const lastWallpaperSigRef = useRef<string>("");
  const gameOverlayRevealRef = useRef<boolean>(false);
  gameOverlayRevealRef.current = gameOverlayReveal;
  const activeTriggerRef = useRef<BarTriggerKey | null>(null);
  const openSeqRef = useRef<number>(0);
  activeTriggerRef.current = activeTrigger;

  const settings = store.toShellSettingsDto();
  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);

  useEffect(() => {
    document.body.className = "mode-overlay";
    void store.syncFromSystem();
  }, []);

  const refreshSystemTelemetry = useCallback(async () => {
    try {
      const [, mons, sysStatus] = await Promise.all([
        useAppearanceStore.getState().syncSystemAppearance().catch(() => {}),
        bridge.getMonitors(),
        bridge.querySystemStatus().catch(() => EMPTY_STATUS),
      ]);
      const mon = mons.find((m) => m.index === monitorIndex) ?? mons[0] ?? null;
      if (mon) setMonitor(mon);
      const scale = Math.max(1, (mon?.dpiX || 96) / 96);
      const stripPx = Math.round(MENUBAR_METRICS.height * scale);
      const lum = await bridge.sampleMonitorTopLuminance(monitorIndex, stripPx).catch(() => 0.35);
      setTopLuminance(lum);
      setStatus(sysStatus);
    } catch {
      // Transient native polling errors are ignored safely.
    }
  }, [bridge, monitorIndex]);

  useEffect(() => {
    let alive = true;
    void refreshSystemTelemetry();
    void bridge
      .enumerateWindows(false)
      .then((wins) => {
        if (alive) setWindows(wins);
      })
      .catch(() => {});
    void bridge
      .enumerateRecentItems()
      .then((items) => {
        if (alive) setRecentItems(items);
      })
      .catch(() => {});

    let unlistenSettings: (() => void) | null = null;
    let unlistenWin: (() => void) | null = null;
    let unlistenOutside: (() => void) | null = null;
    let unlistenPopover: (() => void) | null = null;
    let unlistenClosing: (() => void) | null = null;
    let unlistenClosed: (() => void) | null = null;
    let unlistenGameOverlay: (() => void) | null = null;
    let fsDebounceTimer: number | null = null;

    const checkFullscreen = () => {
      if (!bridge.isNative) return;
      void bridge
        .getFullscreenState(monitorIndex)
        .then((fs) => {
          if (!alive) return;
          setIsFullscreen(fs.isFullscreen);
          setIsD3dExclusive(fs.isD3dExclusive);
        })
        .catch(() => {});
    };

    checkFullscreen();

    void bridge
      .getGameDockOverlayState()
      .then((active) => {
        if (alive) {
          gameOverlayRevealRef.current = active;
          setGameOverlayReveal(active);
        }
      })
      .catch(() => {});

    void bridge
      .onGameDockOverlayChanged((active) => {
        if (!alive) return;
        gameOverlayRevealRef.current = active;
        setGameOverlayReveal(active);
        if (!active && activeTriggerRef.current !== null) {
          openSeqRef.current += 1;
          activeTriggerRef.current = null;
          setActiveTrigger(null);
          void bridge.requestCloseShellPopover().catch(() => {});
        }
        checkFullscreen();
        void bridge
          .enumerateWindows(false)
          .then((wins) => {
            if (alive) setWindows(wins);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenGameOverlay = fn;
      });

    void bridge
      .onShellSettingsChanged((next) => {
        if (alive) useAppearanceStore.getState().applyShellSettings(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenSettings = fn;
      });

    void bridge
      .onWindowEvent((ev) => {
        if (!alive) return;
        if (ev.kind === "input-lang") {
          void bridge
            .querySystemStatus()
            .then((sysStatus) => {
              if (alive) setStatus(sysStatus);
            })
            .catch(() => {});
          return;
        }
        if (bridge.isNative) {
          if (fsDebounceTimer !== null) {
            window.clearTimeout(fsDebounceTimer);
          }
          fsDebounceTimer = window.setTimeout(() => {
            fsDebounceTimer = null;
            if (alive) checkFullscreen();
          }, 60);
        }
        if (ev.kind === "foreground") {
          void bridge
            .querySystemStatus()
            .then((sysStatus) => {
              if (alive) setStatus(sysStatus);
            })
            .catch(() => {});
        }
        if (ev.kind === "layout") return;
        void bridge
          .enumerateWindows(false)
          .then((wins) => {
            if (alive) setWindows(wins);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenWin = fn;
      });

    void bridge
      .onMenuOutsideClick(() => {
        if (alive && activeTriggerRef.current !== null) {
          openSeqRef.current += 1;
          activeTriggerRef.current = null;
          setActiveTrigger(null);
          void bridge.requestCloseShellPopover().catch(() => {});
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenOutside = fn;
      });

    void bridge
      .onShellPopoverPayload((payload) => {
        if (!alive) return;
        if (payload.monitorIndex === monitorIndex) {
          const nextKey = (payload.kind === "menubar-menu" ? payload.menuKey : payload.kind) as BarTriggerKey;
          activeTriggerRef.current = nextKey ?? null;
          setActiveTrigger(nextKey ?? null);
        } else {
          activeTriggerRef.current = null;
          setActiveTrigger(null);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenPopover = fn;
      });

    void bridge
      .onShellPopoverClosing(() => {
        if (alive) {
          openSeqRef.current += 1;
          activeTriggerRef.current = null;
          setActiveTrigger(null);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenClosing = fn;
      });

    void bridge
      .onShellPopoverClosed(() => {
        if (alive) {
          openSeqRef.current += 1;
          activeTriggerRef.current = null;
          setActiveTrigger(null);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenClosed = fn;
      });

    const fsTick = window.setInterval(() => {
      checkFullscreen();
    }, 750);

    const telemetryTick = window.setInterval(() => {
      void refreshSystemTelemetry();
    }, 5000);

    return () => {
      alive = false;
      if (fsDebounceTimer !== null) window.clearTimeout(fsDebounceTimer);
      window.clearInterval(fsTick);
      window.clearInterval(telemetryTick);
      if (unlistenSettings) unlistenSettings();
      if (unlistenWin) unlistenWin();
      if (unlistenOutside) unlistenOutside();
      if (unlistenPopover) unlistenPopover();
      if (unlistenClosing) unlistenClosing();
      if (unlistenClosed) unlistenClosed();
      if (unlistenGameOverlay) unlistenGameOverlay();
      if (bridge.isNative) {
        void bridge.setMenuBarAppBar(monitorIndex, 0, false).catch(() => {});
      }
    };
  }, [bridge, monitorIndex, refreshSystemTelemetry]);

  // Minute-aligned clock updates unless seconds display or separator flashing is active (saves 60x idle ticks)
  useEffect(() => {
    setNow(new Date());
    if (store.showClockSeconds || (store.flashClockSeparators && !store.reduceMotion)) {
      const id = window.setInterval(() => setNow(new Date()), 1000);
      return () => window.clearInterval(id);
    }
    let alive = true;
    let intervalId: number | null = null;
    const msToNextMinute = Math.max(250, 60_000 - (Date.now() % 60_000) + 60);
    const timeoutId = window.setTimeout(() => {
      if (!alive) return;
      setNow(new Date());
      intervalId = window.setInterval(() => {
        if (alive) setNow(new Date());
      }, 60_000);
    }, msToNextMinute);
    return () => {
      alive = false;
      window.clearTimeout(timeoutId);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [store.flashClockSeparators, store.reduceMotion, store.showClockSeconds]);

  const frontWindow = useMemo(
    () => windows.find((w) => w.isForeground && !w.isMinimized) ?? null,
    [windows]
  );

  const menus = useMemo(
    () =>
      buildMenuBarMenus({
        frontWindow,
        allWindows: windows,
        recentItems,
        status,
        themePreference: store.themePreference,
        isFullscreen,
        language: store.language,
      }),
    [frontWindow, isFullscreen, recentItems, status, store.language, store.themePreference, windows]
  );

  const autohideState = resolveMenuBarAutohideState({
    mode: store.menuBarAutohide,
    isFullscreen,
    isD3dExclusive,
    isHoveredTopEdge: edgeHovered,
    isMenuOpen: activeTrigger !== null || gameOverlayReveal,
  });

  // Top AppBar reservation (only when non-autohiding on desktop)
  useEffect(() => {
    if (!monitor || !bridge.isNative) return;
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const heightPx = Math.round(MENUBAR_METRICS.height * scale);
    const reserve = autohideState.reserveTopAppBar;
    const sig = `${monitorIndex}:${reserve ? heightPx : 0}`;
    if (sig === lastAppBarSigRef.current) return;
    lastAppBarSigRef.current = sig;
    void bridge.setMenuBarAppBar(monitorIndex, heightPx, reserve).catch(() => {});
  }, [autohideState.reserveTopAppBar, bridge, monitor, monitorIndex]);

  // Dynamic Win32 passthrough: interactive on desktop or during Ctrl+] Game Overlay;
  // completely click-through during games before Ctrl+] so the cursor never touches MenuBar.
  useEffect(() => {
    if (!monitor || !bridge.isNative) return;
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const fullWidth = Math.max(64, monitor.right - monitor.left);
    const barHeightPx = Math.round((MENUBAR_METRICS.height + 1) * scale);

    let rects: RegionRect[] = [];
    if (isFullscreen && !gameOverlayReveal) {
      rects = [];
    } else if (autohideState.visible) {
      rects = [{ x: 0, y: 0, width: fullWidth, height: barHeightPx, radius: 0 }];
    } else if (autohideState.allowEdgeReveal) {
      rects = [{ x: 0, y: 0, width: fullWidth, height: Math.max(3, Math.round(3 * scale)), radius: 0 }];
    }

    const sig = rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join("|");
    if (sig === lastRectSigRef.current) return;
    lastRectSigRef.current = sig;
    void bridge.setWindowClickThroughRects(windowLabel, rects).catch(() => {});
  }, [autohideState.allowEdgeReveal, autohideState.visible, bridge, gameOverlayReveal, isFullscreen, monitor, windowLabel]);

  // Pre-capture static desktop wallpaper strip for fullscreen games so MenuBar backdrop never mirrors live game frames
  useEffect(() => {
    if (!bridge.isNative || settings.reduceTransparency) {
      lastWallpaperSigRef.current = "";
      setStaticWallpaperUrl(null);
      return;
    }
    const appearance = resolveMenuBarAppearance({
      wallpaperTopLuminance: topLuminance,
      showBackground: settings.showMenuBarBackground,
      theme: effectiveTheme,
      liquidGlass: settings.liquidGlass,
      reduceTransparency: settings.reduceTransparency,
    });
    const blurRadius = appearance.mode === "background" ? appearance.blurSigmaPx : 0;
    const sig = `${monitorIndex}:${blurRadius}:${Math.round(topLuminance * 100)}`;
    if (sig === lastWallpaperSigRef.current) return;
    let alive = true;
    void bridge
      .captureBlurredWallpaper(monitorIndex, blurRadius)
      .then((res) => {
        if (!alive) return;
        lastWallpaperSigRef.current = sig;
        setStaticWallpaperUrl(res.dataUrl || null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [
    bridge,
    effectiveTheme,
    monitorIndex,
    settings.liquidGlass,
    settings.reduceTransparency,
    settings.showMenuBarBackground,
    topLuminance,
  ]);

  // Sync live OS backdrop blur ONLY on desktop when Menu Bar frosted background is enabled and bar is visible
  useEffect(() => {
    if (!monitor || !bridge.isNative) return;
    const appearance = resolveMenuBarAppearance({
      wallpaperTopLuminance: topLuminance,
      showBackground: settings.showMenuBarBackground,
      theme: effectiveTheme,
      liquidGlass: settings.liquidGlass,
      reduceTransparency: settings.reduceTransparency,
    });
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const fullWidth = Math.max(64, monitor.right - monitor.left);
    const barHeightPx = Math.round(MENUBAR_METRICS.height * scale);
    const enabled =
      !isFullscreen &&
      autohideState.visible &&
      appearance.mode === "background" &&
      appearance.blurSigmaPx > 0.1;

    const spec: BackdropBlurSpec = enabled
      ? {
          enabled: true,
          x: monitor.left,
          y: monitor.top,
          width: fullWidth,
          height: barHeightPx,
          radius: 0,
          blurSigma: Math.round(appearance.blurSigmaPx * scale * 100) / 100,
          saturation: appearance.saturation,
        }
      : {
          enabled: false,
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          radius: 0,
          blurSigma: 0,
          saturation: 1,
        };
    const sig = `${spec.enabled}|${spec.x},${spec.y},${spec.width},${spec.height}|${spec.blurSigma}|${spec.saturation}`;
    if (sig === lastBlurSigRef.current) return;
    lastBlurSigRef.current = sig;
    void bridge.syncWindowBackdropBlur(windowLabel, spec).catch(() => {});
  }, [
    autohideState.visible,
    bridge,
    effectiveTheme,
    isFullscreen,
    monitor,
    settings.liquidGlass,
    settings.reduceTransparency,
    settings.showMenuBarBackground,
    topLuminance,
    windowLabel,
  ]);

  useEffect(() => {
    return () => {
      if (bridge.isNative) {
        void bridge
          .syncWindowBackdropBlur(windowLabel, {
            enabled: false,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            radius: 0,
            blurSigma: 0,
            saturation: 1,
          })
          .catch(() => {});
      }
    };
  }, [bridge, windowLabel]);

  const closeActivePopover = useCallback(() => {
    openSeqRef.current += 1;
    activeTriggerRef.current = null;
    setActiveTrigger(null);
    void bridge.requestCloseShellPopover().catch(() => {});
  }, [bridge]);

  const openTrigger = useCallback(
    async (
      key: BarTriggerKey,
      el: HTMLButtonElement,
      overflowItems?: MovableStatusItemId[],
      reqSeq?: number
    ) => {
      const seq = reqSeq ?? ++openSeqRef.current;
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const monLeft = monitor?.left ?? 0;
      const monTop = monitor?.top ?? 0;

      const anchorScreenX = Math.round(monLeft + rect.left * dpr);
      const anchorScreenRight = Math.round(monLeft + rect.right * dpr);
      const anchorScreenBottom = Math.round(monTop + MENUBAR_METRICS.height * dpr);

      const isTopMenu =
        key === "apple" ||
        key === "app" ||
        key === "file" ||
        key === "edit" ||
        key === "view" ||
        key === "go" ||
        key === "window";

      let freshRecent = recentItems;
      let freshStatus = status;
      let freshWindows = windows;
      let cursorAlt = false;
      const shouldRefreshWindows = isTopMenu && !frontWindow;
      try {
        const [mods, latestStatus, latestRec, latestWins] = await Promise.all([
          bridge.getCursorAndModifiers().catch(() => ({ screenX: 0, screenY: 0, altDown: false })),
          !isTopMenu && key !== "spotlight" ? bridge.querySystemStatus().catch(() => status) : Promise.resolve(status),
          key === "apple" || key === "go" || key === "spotlight"
            ? bridge.enumerateRecentItems().catch(() => recentItems)
            : Promise.resolve(recentItems),
          shouldRefreshWindows
            ? bridge.enumerateWindows(false).catch(() => windows)
            : Promise.resolve(windows),
        ]);
        cursorAlt = mods.altDown;
        freshStatus = latestStatus;
        freshRecent = latestRec;
        freshWindows = latestWins;
        if (openSeqRef.current !== seq) return;
        setStatus(latestStatus);
        if (key === "apple" || key === "go" || key === "spotlight") setRecentItems(latestRec);
        if (shouldRefreshWindows) setWindows(latestWins);
      } catch {
        // Fallback to cached snapshots
      }

      if (openSeqRef.current !== seq) return;

      const effectiveFrontWindow =
        freshWindows.find((w) => w.isForeground && !w.isMinimized) ?? frontWindow;

      const freshMenus = buildMenuBarMenus({
        frontWindow: effectiveFrontWindow,
        allWindows: freshWindows,
        recentItems: freshRecent,
        status: freshStatus,
        themePreference: store.themePreference,
        isFullscreen,
        language: store.language,
      });

      activeTriggerRef.current = key;
      setActiveTrigger(key);
      await bridge.openShellPopover({
        kind: isTopMenu ? "menubar-menu" : key,
        anchorScreenX,
        anchorScreenRight,
        anchorScreenBottom,
        monitorIndex,
        menuKey: isTopMenu ? (key as TopMenuKey) : undefined,
        targetHwnd: effectiveFrontWindow?.hwnd ?? 0,
        altHeld: cursorAlt,
        overflowItems,
        menuSnapshot: freshMenus,
        statusSnapshot: freshStatus,
        settingsSnapshot: store.toShellSettingsDto(),
        recentItems: freshRecent,
        trackedWindows: freshWindows,
      });
      if (openSeqRef.current !== seq) return;
      await bridge.setMenuInteractionWatch(true, key === "spotlight");
    },
    [bridge, frontWindow, isFullscreen, monitor, monitorIndex, recentItems, status, store, windows]
  );

  const handleTriggerClick = (
    key: BarTriggerKey,
    el: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[]
  ) => {
    if (activeTriggerRef.current === key) {
      closeActivePopover();
      return;
    }
    const nextSeq = ++openSeqRef.current;
    activeTriggerRef.current = key;
    setActiveTrigger(key);
    void openTrigger(key, el, overflowItems, nextSeq);
  };

  const handleTriggerHover = () => {
    // Switching between bar icons uses explicit LMB clicks so hover never hijacks an open menu.
  };

  const handleReorderStatusItems = useCallback(
    (nextOrder: MovableStatusItemId[]) => {
      void store.persistShellPatch({ statusItemOrder: nextOrder });
    },
    [store]
  );

  const handleQuickVolumeStep = useCallback(
    (delta: number) => {
      const base = status.volumeMuted ? 0 : status.volumeLevel;
      const next = Math.max(0, Math.min(1, Math.round((base + delta) * 20) / 20));
      const muted = next === 0;
      setStatus((prev) => ({ ...prev, volumeLevel: next, volumeMuted: muted }));
      void bridge.setMasterVolume(next, muted).catch(() => {});
    },
    [bridge, status.volumeLevel, status.volumeMuted]
  );

  const handleQuickBrightnessStep = useCallback(
    (delta: number) => {
      if (!status.brightnessSupported) return;
      const next = Math.max(0, Math.min(100, Math.round((status.brightnessPercent ?? 80) + delta)));
      setStatus((prev) => ({ ...prev, brightnessPercent: next }));
      void bridge.setDisplayBrightness(next).catch(() => {});
    },
    [bridge, status.brightnessPercent, status.brightnessSupported]
  );

  const handleShowDesktop = useCallback(() => {
    if (activeTriggerRef.current !== null) {
      openSeqRef.current += 1;
      activeTriggerRef.current = null;
      setActiveTrigger(null);
      void bridge.closeShellPopover().catch(() => {});
    }
    if (gameOverlayRevealRef.current) {
      gameOverlayRevealRef.current = false;
      setGameOverlayReveal(false);
      void bridge.setGameDockOverlay(false, false).catch(() => {});
    }
    void bridge.openSystemAction("show-desktop").catch(() => {});
  }, [bridge]);

  const monitorHeightLogical = monitor
    ? Math.max(120, Math.round((monitor.bottom - monitor.top) / Math.max(1, (monitor.dpiX || 96) / 96)))
    : 1080;

  return (
    <div
      className={effectiveTheme === "dark" ? "gg-theme-dark" : "gg-theme-light"}
      style={{ width: "100vw", height: "100vh", position: "relative", background: "transparent" }}
      onMouseEnter={() => {
        if (edgeHideTimerRef.current !== null) {
          window.clearTimeout(edgeHideTimerRef.current);
          edgeHideTimerRef.current = null;
        }
        if (autohideState.allowEdgeReveal) {
          setEdgeHovered(true);
        }
      }}
      onMouseLeave={() => {
        if (edgeHideTimerRef.current !== null) window.clearTimeout(edgeHideTimerRef.current);
        edgeHideTimerRef.current = window.setTimeout(() => {
          setEdgeHovered(false);
        }, 280);
      }}
    >
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme={effectiveTheme}
        wallpaperTopLuminance={topLuminance}
        status={status}
        now={now}
        activeTrigger={activeTrigger}
        hiddenByAutohide={!autohideState.visible}
        staticWallpaperUrl={isFullscreen ? staticWallpaperUrl : null}
        monitorHeightLogical={monitorHeightLogical}
        onTriggerClick={handleTriggerClick}
        onTriggerHover={handleTriggerHover}
        onShowDesktop={handleShowDesktop}
        onReorderStatusItems={handleReorderStatusItems}
        onQuickVolumeStep={handleQuickVolumeStep}
        onQuickBrightnessStep={handleQuickBrightnessStep}
      />
    </div>
  );
}
