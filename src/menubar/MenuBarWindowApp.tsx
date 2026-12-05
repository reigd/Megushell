import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { MENUBAR_METRICS, resolveMenuBarAppearance } from "../design/menubar.tokens";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  BackdropBlurSpec,
  MonitorSnapshot,
  MonitorTopLuminanceZones,
  MovableStatusItemId,
  RecentItemEntry,
  SystemStatusSnapshot,
  TrackedWindow,
  TrayIconAction,
  TrayIconEntry,
} from "../shared/ipc/types";
import {
  buildMenuBarMenus,
  resolveMenuBarAutohideState,
  resolveMenuBarClickThroughRects,
  withTimeoutFallback,
} from "./menuGeometry";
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
  const [topLumZones, setTopLumZones] = useState<MonitorTopLuminanceZones>({
    overall: 0.32,
    left: 0.32,
    right: 0.32,
  });
  const [windows, setWindows] = useState<TrackedWindow[]>([]);
  const [recentItems, setRecentItems] = useState<RecentItemEntry[]>([]);
  const [trayIcons, setTrayIcons] = useState<TrayIconEntry[]>([]);
  const [status, setStatus] = useState<SystemStatusSnapshot>(EMPTY_STATUS);
  const [now, setNow] = useState(() => new Date());
  const [activeTrigger, setActiveTrigger] = useState<BarTriggerKey | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isD3dExclusive, setIsD3dExclusive] = useState(false);
  const [edgeHovered, setEdgeHovered] = useState(false);
  const [gameOverlayReveal, setGameOverlayReveal] = useState(false);
  const [staticWallpaperUrl, setStaticWallpaperUrl] = useState<string | null>(null);
  const [barReady, setBarReady] = useState<boolean>(() => !bridge.isNative);

  const edgeHideTimerRef = useRef<number | null>(null);
  const lastRectSigRef = useRef<string>("__init__");
  const lastAppBarSigRef = useRef<string>("");
  const lastBlurSigRef = useRef<string>("");
  const lastWallpaperSigRef = useRef<string>("");
  const gameOverlayRevealRef = useRef<boolean>(false);
  gameOverlayRevealRef.current = gameOverlayReveal;
  const activeTriggerRef = useRef<BarTriggerKey | null>(null);
  const openSeqRef = useRef<number>(0);
  const monitorRef = useRef<MonitorSnapshot | null>(null);
  monitorRef.current = monitor;
  const zoneWidthsRef = useRef<{ leftWidthLogical: number; rightWidthLogical: number }>({
    leftWidthLogical: 0,
    rightWidthLogical: 0,
  });
  const lumInFlightRef = useRef<boolean>(false);
  const windowsInFlightRef = useRef<boolean>(false);
  const windowsPendingRef = useRef<boolean>(false);
  const statusInFlightRef = useRef<boolean>(false);
  const statusPendingRef = useRef<boolean>(false);
  const fsInFlightRef = useRef<boolean>(false);
  const transparentLiveActiveRef = useRef<boolean>(false);
  activeTriggerRef.current = activeTrigger;

  const settings = store.toShellSettingsDto();
  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);

  useEffect(() => {
    document.body.className = "mode-overlay";
  }, []);

  const sampleTopLuminanceNow = useCallback(
    async (monOverride?: MonitorSnapshot | null) => {
      if (lumInFlightRef.current) return;
      lumInFlightRef.current = true;
      try {
        const mon = monOverride ?? monitorRef.current;
        const scale = Math.max(1, (mon?.dpiX || 96) / 96);
        const stripPx = Math.round(MENUBAR_METRICS.height * scale);
        const leftPx = Math.round(zoneWidthsRef.current.leftWidthLogical * scale);
        const rightPx = Math.round(zoneWidthsRef.current.rightWidthLogical * scale);
        let nextZones: MonitorTopLuminanceZones;
        if (typeof bridge.sampleMonitorTopLuminanceZones === "function") {
          nextZones = await bridge
            .sampleMonitorTopLuminanceZones(monitorIndex, stripPx, leftPx, rightPx)
            .catch(() => ({ overall: 0.35, left: 0.35, right: 0.35 }));
        } else {
          const lum = await bridge.sampleMonitorTopLuminance(monitorIndex, stripPx).catch(() => 0.35);
          nextZones = { overall: lum, left: lum, right: lum };
        }
        setTopLumZones((prev) => {
          if (
            Math.abs(prev.overall - nextZones.overall) < 0.01 &&
            Math.abs(prev.left - nextZones.left) < 0.01 &&
            Math.abs(prev.right - nextZones.right) < 0.01
          ) {
            return prev;
          }
          return nextZones;
        });
      } finally {
        lumInFlightRef.current = false;
      }
    },
    [bridge, monitorIndex]
  );

  const refreshSystemTelemetry = useCallback(async () => {
    try {
      const [, mons, sysStatus] = await Promise.all([
        useAppearanceStore.getState().syncSystemAppearance().catch(() => {}),
        bridge.getMonitors(),
        bridge.querySystemStatus().catch(() => EMPTY_STATUS),
      ]);
      const mon = mons.find((m) => m.index === monitorIndex) ?? mons[0] ?? null;
      if (mon) {
        monitorRef.current = mon;
        setMonitor((prev) => {
          if (
            prev &&
            prev.index === mon.index &&
            prev.left === mon.left &&
            prev.top === mon.top &&
            prev.right === mon.right &&
            prev.bottom === mon.bottom &&
            prev.workLeft === mon.workLeft &&
            prev.workTop === mon.workTop &&
            prev.workRight === mon.workRight &&
            prev.workBottom === mon.workBottom &&
            prev.dpiX === mon.dpiX &&
            prev.dpiY === mon.dpiY &&
            prev.isPrimary === mon.isPrimary
          ) {
            return prev;
          }
          return mon;
        });
      }
      await sampleTopLuminanceNow(mon);
      setStatus(sysStatus);
    } catch {
      // Transient native polling errors are ignored safely.
    }
  }, [bridge, monitorIndex, sampleTopLuminanceNow]);

  useEffect(() => {
    let alive = true;
    const readySafetyTimer = bridge.isNative
      ? window.setTimeout(() => {
          if (alive) setBarReady(true);
        }, 450)
      : null;

    void Promise.all([
      useAppearanceStore.getState().syncFromSystem().catch(() => {}),
      refreshSystemTelemetry(),
    ]).finally(() => {
      if (alive) setBarReady(true);
    });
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
    void bridge
      .enumerateTrayIcons()
      .then((icons) => {
        if (alive) setTrayIcons(icons);
      })
      .catch(() => {});

    let unlistenSettings: (() => void) | null = null;
    let unlistenWin: (() => void) | null = null;
    let unlistenOutside: (() => void) | null = null;
    let unlistenPopover: (() => void) | null = null;
    let unlistenClosing: (() => void) | null = null;
    let unlistenClosed: (() => void) | null = null;
    let unlistenGameOverlay: (() => void) | null = null;
    let unlistenTray: (() => void) | null = null;
    let fsDebounceTimer: number | null = null;
    let lumDebounceTimer: number | null = null;
    let winDebounceTimer: number | null = null;
    let statusDebounceTimer: number | null = null;

    const checkFullscreen = () => {
      if (!bridge.isNative || fsInFlightRef.current) return;
      fsInFlightRef.current = true;
      void bridge
        .getFullscreenState(monitorIndex)
        .then((fs) => {
          if (!alive) return;
          setIsFullscreen(fs.isFullscreen);
          setIsD3dExclusive(fs.isD3dExclusive);
        })
        .catch(() => {})
        .finally(() => {
          fsInFlightRef.current = false;
        });
    };

    const runWindowsRefresh = () => {
      if (!alive) return;
      if (windowsInFlightRef.current) {
        windowsPendingRef.current = true;
        return;
      }
      windowsInFlightRef.current = true;
      windowsPendingRef.current = false;
      void bridge
        .enumerateWindows(false)
        .then((wins) => {
          if (alive) setWindows(wins);
        })
        .catch(() => {})
        .finally(() => {
          windowsInFlightRef.current = false;
          if (alive && windowsPendingRef.current) {
            windowsPendingRef.current = false;
            scheduleWindowsRefresh(40);
          }
        });
    };

    const scheduleWindowsRefresh = (delayMs: number) => {
      if (winDebounceTimer !== null) {
        window.clearTimeout(winDebounceTimer);
      }
      winDebounceTimer = window.setTimeout(() => {
        winDebounceTimer = null;
        runWindowsRefresh();
      }, delayMs);
    };

    const runStatusRefresh = () => {
      if (!alive) return;
      if (statusInFlightRef.current) {
        statusPendingRef.current = true;
        return;
      }
      statusInFlightRef.current = true;
      statusPendingRef.current = false;
      void bridge
        .querySystemStatus()
        .then((sysStatus) => {
          if (alive) setStatus(sysStatus);
        })
        .catch(() => {})
        .finally(() => {
          statusInFlightRef.current = false;
          if (alive && statusPendingRef.current) {
            statusPendingRef.current = false;
            scheduleStatusRefresh(60);
          }
        });
    };

    const scheduleStatusRefresh = (delayMs: number) => {
      if (statusDebounceTimer !== null) {
        window.clearTimeout(statusDebounceTimer);
      }
      statusDebounceTimer = window.setTimeout(() => {
        statusDebounceTimer = null;
        runStatusRefresh();
      }, delayMs);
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
        if (active && bridge.isNative && monitorIndex === 0) {
          void bridge.ensureMenuBarOverlayWindows(true, MENUBAR_METRICS.height).catch(() => {});
        }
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
      .onTrayIconsChanged(() => {
        if (!alive) return;
        void bridge
          .enumerateTrayIcons()
          .then((icons) => {
            if (alive) setTrayIcons(icons);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (!alive) {
          fn();
        } else {
          unlistenTray = fn;
          void bridge
            .enumerateTrayIcons()
            .then((icons) => {
              if (alive) setTrayIcons(icons);
            })
            .catch(() => {});
        }
      });

    void bridge
      .onWindowEvent((ev) => {
        if (!alive) return;
        if (ev.kind === "input-lang") {
          scheduleStatusRefresh(40);
          return;
        }
        if (bridge.isNative) {
          if (fsDebounceTimer !== null) {
            window.clearTimeout(fsDebounceTimer);
          }
          fsDebounceTimer = window.setTimeout(() => {
            fsDebounceTimer = null;
            if (alive) checkFullscreen();
          }, 90);
        }
        if (transparentLiveActiveRef.current) {
          if (lumDebounceTimer !== null) {
            window.clearTimeout(lumDebounceTimer);
          }
          lumDebounceTimer = window.setTimeout(() => {
            lumDebounceTimer = null;
            if (alive) void sampleTopLuminanceNow();
          }, 120);
        }
        if (ev.kind === "foreground") {
          scheduleStatusRefresh(140);
        }
        if (ev.kind === "layout") return;
        scheduleWindowsRefresh(ev.kind === "foreground" ? 40 : 120);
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
      if (readySafetyTimer !== null) window.clearTimeout(readySafetyTimer);
      if (fsDebounceTimer !== null) window.clearTimeout(fsDebounceTimer);
      if (lumDebounceTimer !== null) window.clearTimeout(lumDebounceTimer);
      if (winDebounceTimer !== null) window.clearTimeout(winDebounceTimer);
      if (statusDebounceTimer !== null) window.clearTimeout(statusDebounceTimer);
      window.clearInterval(fsTick);
      window.clearInterval(telemetryTick);
      if (unlistenSettings) unlistenSettings();
      if (unlistenWin) unlistenWin();
      if (unlistenOutside) unlistenOutside();
      if (unlistenPopover) unlistenPopover();
      if (unlistenClosing) unlistenClosing();
      if (unlistenClosed) unlistenClosed();
      if (unlistenGameOverlay) unlistenGameOverlay();
      if (unlistenTray) unlistenTray();
      if (bridge.isNative) {
        void bridge.setMenuBarAppBar(monitorIndex, 0, false).catch(() => {});
      }
    };
  }, [bridge, monitorIndex, refreshSystemTelemetry, sampleTopLuminanceNow]);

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

  const isGameFullscreen = isFullscreen || isD3dExclusive;

  const autohideState = resolveMenuBarAutohideState({
    mode: store.menuBarAutohide,
    isFullscreen,
    isD3dExclusive,
    isHoveredTopEdge: edgeHovered,
    isMenuOpen: activeTrigger !== null,
    gameOverlayReveal,
  });

  useEffect(() => {
    if (!autohideState.allowEdgeReveal) {
      if (edgeHideTimerRef.current !== null) {
        window.clearTimeout(edgeHideTimerRef.current);
        edgeHideTimerRef.current = null;
      }
      setEdgeHovered(false);
    }
  }, [autohideState.allowEdgeReveal]);

  useEffect(() => {
    return () => {
      if (edgeHideTimerRef.current !== null) {
        window.clearTimeout(edgeHideTimerRef.current);
        edgeHideTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (isGameFullscreen && !gameOverlayReveal && activeTriggerRef.current !== null) {
      openSeqRef.current += 1;
      activeTriggerRef.current = null;
      setActiveTrigger(null);
      void bridge.requestCloseShellPopover().catch(() => {});
    }
  }, [bridge, gameOverlayReveal, isGameFullscreen]);

  const transparentLiveActive =
    !settings.showMenuBarBackground &&
    !settings.reduceTransparency &&
    autohideState.visible &&
    !isGameFullscreen;
  transparentLiveActiveRef.current = transparentLiveActive;

  useEffect(() => {
    if (!transparentLiveActive) return;
    void sampleTopLuminanceNow();
    const id = window.setInterval(() => {
      void sampleTopLuminanceNow();
    }, 500);
    return () => window.clearInterval(id);
  }, [monitor, sampleTopLuminanceNow, transparentLiveActive]);

  // Top AppBar reservation (only when non-autohiding on desktop)
  useEffect(() => {
    if (!monitor || !bridge.isNative) return;
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const heightPx = Math.round(MENUBAR_METRICS.height * scale);
    const reserve = autohideState.reserveTopAppBar;
    const sig = `${monitorIndex}:${reserve ? heightPx : 0}`;
    if (sig === lastAppBarSigRef.current) return;
    lastAppBarSigRef.current = sig;
    void bridge.setMenuBarAppBar(monitorIndex, heightPx, reserve).catch(() => {
      if (lastAppBarSigRef.current === sig) {
        lastAppBarSigRef.current = "";
      }
    });
  }, [autohideState.reserveTopAppBar, bridge, monitor, monitorIndex]);

  // Dynamic Win32 passthrough: interactive on desktop or during Ctrl+] Game Overlay;
  // completely click-through during games before Ctrl+] so the cursor never touches MenuBar.
  useEffect(() => {
    if (!monitor || !bridge.isNative) return;
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const fullWidth = Math.max(64, monitor.right - monitor.left);
    const barHeightPx = Math.round((MENUBAR_METRICS.height + 1) * scale);

    const rects = resolveMenuBarClickThroughRects({
      autohideState,
      isFullscreen,
      isD3dExclusive,
      gameOverlayReveal,
      fullWidth,
      barHeightPx,
      scale,
    });

    const sig = rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join("|");
    if (sig === lastRectSigRef.current) return;
    lastRectSigRef.current = sig;
    void bridge.setWindowClickThroughRects(windowLabel, rects).catch(() => {
      if (lastRectSigRef.current === sig) {
        lastRectSigRef.current = "";
      }
    });
  }, [
    autohideState.allowEdgeReveal,
    autohideState.visible,
    bridge,
    gameOverlayReveal,
    isD3dExclusive,
    isFullscreen,
    monitor,
    windowLabel,
  ]);

  // Pre-capture static desktop wallpaper strip for fullscreen games so MenuBar backdrop never mirrors live game frames
  useEffect(() => {
    if (!bridge.isNative || settings.reduceTransparency) {
      lastWallpaperSigRef.current = "";
      setStaticWallpaperUrl(null);
      return;
    }
    const appearance = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.5,
      showBackground: settings.showMenuBarBackground,
      theme: effectiveTheme,
      liquidGlass: settings.liquidGlass,
      reduceTransparency: settings.reduceTransparency,
    });
    const blurRadius = appearance.mode === "background" ? appearance.blurSigmaPx : 0;
    const sig = `${monitorIndex}:${blurRadius}:${isGameFullscreen ? 1 : 0}`;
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
    isGameFullscreen,
    monitorIndex,
    settings.liquidGlass,
    settings.reduceTransparency,
    settings.showMenuBarBackground,
  ]);

  // Sync live OS backdrop blur ONLY on desktop when Menu Bar frosted background is enabled and bar is visible
  useEffect(() => {
    if (!monitor || !bridge.isNative) return;
    const appearance = resolveMenuBarAppearance({
      wallpaperTopLuminance: topLumZones.overall,
      showBackground: settings.showMenuBarBackground,
      theme: effectiveTheme,
      liquidGlass: settings.liquidGlass,
      reduceTransparency: settings.reduceTransparency,
    });
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const fullWidth = Math.max(64, monitor.right - monitor.left);
    const barHeightPx = Math.round(MENUBAR_METRICS.height * scale);
    const enabled =
      !isGameFullscreen &&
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
    isGameFullscreen,
    monitor,
    settings.liquidGlass,
    settings.reduceTransparency,
    settings.showMenuBarBackground,
    topLumZones.overall,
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
      overflowTrayIcons?: TrayIconEntry[],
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
      let freshTrayIcons = trayIcons;
      let cursorAlt = false;
      const shouldRefreshWindows = isTopMenu && !frontWindow;
      try {
        const [mods, latestStatus, latestRec, latestWins, latestTray] = await Promise.all([
          withTimeoutFallback(
            bridge.getCursorAndModifiers(),
            { screenX: 0, screenY: 0, altDown: false },
            120
          ),
          !isTopMenu && key !== "spotlight" && key !== "tray-drawer"
            ? withTimeoutFallback(bridge.querySystemStatus(), status, 150)
            : Promise.resolve(status),
          key === "apple" || key === "go" || key === "spotlight"
            ? withTimeoutFallback(bridge.enumerateRecentItems(), recentItems, 150)
            : Promise.resolve(recentItems),
          shouldRefreshWindows
            ? withTimeoutFallback(bridge.enumerateWindows(false), windows, 150)
            : Promise.resolve(windows),
          key === "tray-drawer"
            ? withTimeoutFallback(bridge.enumerateTrayIcons(), trayIcons, 150)
            : Promise.resolve(trayIcons),
        ]);
        cursorAlt = mods.altDown;
        freshStatus = latestStatus;
        freshRecent = latestRec;
        freshWindows = latestWins;
        freshTrayIcons = latestTray;
        if (openSeqRef.current !== seq) return;
        setStatus(latestStatus);
        if (key === "apple" || key === "go" || key === "spotlight") setRecentItems(latestRec);
        if (shouldRefreshWindows) setWindows(latestWins);
        if (key === "tray-drawer") setTrayIcons(latestTray);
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
      try {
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
          overflowTrayIcons,
          trayIcons: key === "tray-drawer" ? freshTrayIcons : undefined,
          menuSnapshot: freshMenus,
          statusSnapshot: freshStatus,
          settingsSnapshot: store.toShellSettingsDto(),
          recentItems: freshRecent,
          trackedWindows: freshWindows,
        });
        if (openSeqRef.current !== seq) return;
        await bridge.setMenuInteractionWatch(true, key === "spotlight");
      } catch {
        if (openSeqRef.current === seq) {
          activeTriggerRef.current = null;
          setActiveTrigger(null);
        }
      }
    },
    [bridge, frontWindow, isFullscreen, monitor, monitorIndex, recentItems, status, store, trayIcons, windows]
  );

  const handleTriggerClick = (
    key: BarTriggerKey,
    el: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[],
    overflowTrayIcons?: TrayIconEntry[]
  ) => {
    if (activeTriggerRef.current === key) {
      closeActivePopover();
      return;
    }
    const nextSeq = ++openSeqRef.current;
    activeTriggerRef.current = key;
    setActiveTrigger(key);
    void openTrigger(key, el, overflowItems, overflowTrayIcons, nextSeq);
  };

  const handleTrayIconInteract = useCallback(
    (
      icon: TrayIconEntry,
      action: TrayIconAction,
      buttonEl: HTMLButtonElement,
      clientX: number,
      clientY: number
    ) => {
      if (activeTriggerRef.current !== null) {
        closeActivePopover();
      }
      const dpr = window.devicePixelRatio || 1;
      const monLeft = monitor?.left ?? 0;
      const monTop = monitor?.top ?? 0;
      const r = buttonEl.getBoundingClientRect();
      const screenX = Math.round(monLeft + clientX * dpr);
      const screenY = Math.round(monTop + clientY * dpr);
      const rect = {
        left: Math.round(monLeft + r.left * dpr),
        top: Math.round(monTop + r.top * dpr),
        right: Math.round(monLeft + r.right * dpr),
        bottom: Math.round(monTop + r.bottom * dpr),
      };
      void bridge.interactTrayIcon(icon.id, action, screenX, screenY, rect).catch(() => {});
    },
    [bridge, closeActivePopover, monitor]
  );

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

  const handleZoneWidthsChange = useCallback(
    (widths: { leftWidthLogical: number; rightWidthLogical: number }) => {
      zoneWidthsRef.current = widths;
    },
    []
  );

  const monitorHeightLogical = monitor
    ? Math.max(120, Math.round((monitor.bottom - monitor.top) / Math.max(1, (monitor.dpiX || 96) / 96)))
    : 1080;

  return (
    <div
      className={effectiveTheme === "dark" ? "gg-theme-dark" : "gg-theme-light"}
      style={{
        width: "100vw",
        height: "100vh",
        position: "relative",
        background: "transparent",
        overflow: "hidden",
        opacity: barReady ? 1 : 0,
        pointerEvents: barReady ? "auto" : "none",
      }}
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
        wallpaperTopLuminance={topLumZones.overall}
        leftLuminance={topLumZones.left}
        rightLuminance={topLumZones.right}
        status={status}
        now={now}
        activeTrigger={activeTrigger}
        hiddenByAutohide={!autohideState.visible}
        staticWallpaperUrl={isGameFullscreen ? staticWallpaperUrl : null}
        monitorHeightLogical={monitorHeightLogical}
        trayIcons={trayIcons}
        onZoneWidthsChange={handleZoneWidthsChange}
        onTriggerClick={handleTriggerClick}
        onTriggerHover={handleTriggerHover}
        onTrayIconInteract={handleTrayIconInteract}
        onShowDesktop={handleShowDesktop}
        onReorderStatusItems={handleReorderStatusItems}
        onQuickVolumeStep={handleQuickVolumeStep}
        onQuickBrightnessStep={handleQuickBrightnessStep}
      />
    </div>
  );
}
