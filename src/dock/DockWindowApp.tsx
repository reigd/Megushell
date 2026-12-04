import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { computeDockMagnificationArchLift } from "../design/dock.tokens";
import { resolveGlassMaterial } from "../design/glass.tokens";
import { MOTION_TIMINGS } from "../design/motion.tokens";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { BackdropBlurSpec, DockWindowBounds, MonitorSnapshot, RegionRect } from "../shared/ipc/types";
import { buildDockKeepOpenScreenRect, evaluateDockEdgeHover } from "./dockAutoHide";
import { DockBar } from "./DockBar";
import { useDockController } from "./useDockController";

export function DockWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const appearance = useAppearanceStore();
  const [monitor, setMonitor] = useState<MonitorSnapshot | null>(null);
  const [winBounds, setWinBounds] = useState<DockWindowBounds | null>(null);
  const [edgeRevealActive, setEdgeRevealActive] = useState(false);
  const [gameOverlayReveal, setGameOverlayReveal] = useState(false);

  const gameOverlayRevealRef = useRef<boolean>(false);
  gameOverlayRevealRef.current = gameOverlayReveal;
  const dismissGameOverlayBeforeSwitch = useCallback(async () => {
    if (!gameOverlayRevealRef.current) return;
    gameOverlayRevealRef.current = false;
    setGameOverlayReveal(false);
    try {
      await bridge.setGameDockOverlay(false, false);
    } catch {
      // Best-effort cleanup before activating/launching another app.
    }
  }, [bridge]);

  const dock = useDockController({
    monitorIndex: monitor?.index ?? 0,
    onBeforeSwitchApp: dismissGameOverlayBeforeSwitch,
  });

  const revealTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const edgeRevealActiveRef = useRef<boolean>(false);
  const dockRestRectRef = useRef<RegionRect | null>(null);
  const pointerInsideDockRef = useRef<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);
  const isContextMenuOpenRef = useRef<boolean>(false);
  isContextMenuOpenRef.current = dock.isContextMenuOpen;
  const lastRectSigRef = useRef<string>("");
  const lastBoundsSigRef = useRef<string>("");
  const lastAppBarSigRef = useRef<string>("");
  const lastCapsuleRectRef = useRef<RegionRect | null>(null);
  const lastBlurSigRef = useRef<string>("");
  const rectsInFlightRef = useRef<boolean>(false);
  const pendingClickRectsRef = useRef<RegionRect[] | null>(null);
  const blurInFlightCountRef = useRef<number>(0);
  const pendingBlurSpecRef = useRef<BackdropBlurSpec | null>(null);
  const unmountedRef = useRef<boolean>(false);
  const [blurCalibrated, setBlurCalibrated] = useState<boolean>(() => !bridge.isNative);
  const winBoundsRef = useRef<DockWindowBounds | null>(null);
  winBoundsRef.current = winBounds;

  const slider = appearance.liquidGlass;
  const theme = resolveEffectiveTheme(appearance.themePreference, appearance.systemDarkMode);
  const reduceTransparency = appearance.reduceTransparency;
  const reduceMotion = appearance.reduceMotion;
  const settings = dock.config.settings;

  useEffect(() => {
    document.body.className = "mode-overlay";
    void appearance.syncFromSystem();
  }, []);

  // Load initial system appearance, monitor metrics, and GPU blurred wallpaper for M2/M3 glass refraction
  useEffect(() => {
    let alive = true;
    let unlistenShell: (() => void) | null = null;
    void bridge
      .onShellSettingsChanged((next) => {
        if (alive) useAppearanceStore.getState().applyShellSettings(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenShell = fn;
      });

    const syncMonitorAndSystem = async () => {
      try {
        const [, mons] = await Promise.all([
          useAppearanceStore.getState().syncFromSystem(),
          bridge.getMonitors(),
        ]);
        if (!alive) return;
        const primary = mons.find((m) => m.isPrimary) ?? mons[0] ?? null;
        setMonitor((prev) =>
          prev &&
          primary &&
          prev.index === primary.index &&
          prev.left === primary.left &&
          prev.top === primary.top &&
          prev.right === primary.right &&
          prev.bottom === primary.bottom &&
          prev.workLeft === primary.workLeft &&
          prev.workTop === primary.workTop &&
          prev.workRight === primary.workRight &&
          prev.workBottom === primary.workBottom &&
          prev.dpiX === primary.dpiX &&
          prev.dpiY === primary.dpiY
            ? prev
            : primary
        );
      } catch {
        // Non-fatal fallback
      }
    };
    void syncMonitorAndSystem();
    const onResize = () => void syncMonitorAndSystem();
    window.addEventListener("resize", onResize);
    const timer = window.setInterval(() => void syncMonitorAndSystem(), 15000);
    return () => {
      alive = false;
      window.removeEventListener("resize", onResize);
      if (unlistenShell) unlistenShell();
      window.clearInterval(timer);
    };
  }, [bridge]);

  // Synchronize Dock overlay HWND bounds + AppBar reservation cleanly with Monitor & Settings
  useEffect(() => {
    if (!monitor || !bridge.isNative) return;
    let alive = true;
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const thickLogical = settings.iconSize + 24;
    const peakLogical = settings.magnificationEnabled
      ? Math.max(settings.iconSize, settings.magnifiedSize)
      : settings.iconSize;
    const archLiftLogical = settings.magnificationEnabled
      ? computeDockMagnificationArchLift(peakLogical, settings.iconSize)
      : 0;
    const magHeadroomLogical = peakLogical + archLiftLogical + 80;
    const totalDepthPx = Math.round((thickLogical + magHeadroomLogical) * scale);

    const bounds: DockWindowBounds =
      settings.position === "bottom"
        ? {
            left: monitor.left,
            top: Math.max(monitor.top, monitor.bottom - totalDepthPx),
            width: monitor.right - monitor.left,
            height: totalDepthPx,
          }
        : settings.position === "left"
          ? {
              left: monitor.left,
              top: monitor.top,
              width: totalDepthPx,
              height: monitor.bottom - monitor.top,
            }
          : {
              left: Math.max(monitor.left, monitor.right - totalDepthPx),
              top: monitor.top,
              width: totalDepthPx,
              height: monitor.bottom - monitor.top,
            };

    const boundsSig = `${bounds.left},${bounds.top},${bounds.width},${bounds.height}`;
    if (boundsSig !== lastBoundsSigRef.current) {
      void bridge
        .ensureDockOverlayWindow(true, bounds)
        .then(() => {
          if (!alive) return;
          lastBoundsSigRef.current = boundsSig;
          setWinBounds(bounds);
          requestAnimationFrame(() => {
            if (alive) window.dispatchEvent(new Event("resize"));
          });
        })
        .catch(() => {
          if (alive) {
            lastBoundsSigRef.current = boundsSig;
            setWinBounds(bounds);
          }
        });
    } else if (!winBoundsRef.current) {
      setWinBounds(bounds);
    }

    const shouldReserveAppBar = false;
    const reservePx = Math.round((settings.iconSize + 22) * scale);
    const appBarSig = `${settings.position}:${reservePx}:${monitor.index}:${shouldReserveAppBar}`;
    if (appBarSig !== lastAppBarSigRef.current) {
      lastAppBarSigRef.current = appBarSig;
      void bridge
        .setDockAppBar(settings.position, reservePx, monitor.index, shouldReserveAppBar)
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [
    bridge,
    monitor,
    settings.iconSize,
    settings.magnificationEnabled,
    settings.magnifiedSize,
    settings.position,
  ]);

  // Subscribe to native Ctrl+] Game Dock Overlay toggle state
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | null = null;
    const applyOverlayState = (active: boolean) => {
      if (!alive) return;
      gameOverlayRevealRef.current = active;
      setGameOverlayReveal(active);
      if (active && bridge.isNative && winBoundsRef.current) {
        void bridge.ensureDockOverlayWindow(true, winBoundsRef.current).catch(() => {});
      }
    };
    void bridge
      .getGameDockOverlayState()
      .then((active) => {
        applyOverlayState(active);
      })
      .catch(() => {});
    void bridge
      .onGameDockOverlayChanged((active) => {
        applyOverlayState(active);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });
    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [bridge]);

  // Edge cursor reveal polling ONLY while autoHide or non-game fullscreen-hidden (disabled in games)
  useEffect(() => {
    const clearTimers = () => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    if (
      !bridge.isNative ||
      !monitor ||
      gameOverlayReveal ||
      dock.isTrueFullscreen ||
      (!settings.autoHide && !dock.isFullscreenHidden) ||
      (dock.isFullscreenHidden && dock.isD3dExclusive)
    ) {
      clearTimers();
      edgeRevealActiveRef.current = false;
      setEdgeRevealActive(false);
      return;
    }

    let alive = true;
    let inFlight = false;
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);

    const poll = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void bridge
        .getCursorAndModifiers()
        .then((c) => {
          if (!alive) return;
          const bounds = winBoundsRef.current;
          const restRect = dockRestRectRef.current;
          const magHeadroomPx =
            settings.magnificationEnabled && pointerInsideDockRef.current
              ? (Math.max(0, settings.magnifiedSize - settings.iconSize) +
                  computeDockMagnificationArchLift(
                    Math.max(settings.iconSize, settings.magnifiedSize),
                    settings.iconSize
                  ) +
                  4) *
                scale
              : 0;
          const dockKeepOpenRect =
            bounds && restRect
              ? buildDockKeepOpenScreenRect(
                  {
                    left: bounds.left + restRect.x,
                    top: bounds.top + restRect.y,
                    right: bounds.left + restRect.x + restRect.width,
                    bottom: bounds.top + restRect.y + restRect.height,
                  },
                  monitor,
                  settings.position,
                  magHeadroomPx
                )
              : null;

          const { atTriggerEdge, shouldStayRevealed } = evaluateDockEdgeHover({
            cursor: c,
            monitor,
            position: settings.position,
            dockKeepOpenRect,
            isInteracting: isDraggingRef.current || isContextMenuOpenRef.current,
          });

          if (!edgeRevealActiveRef.current) {
            if (atTriggerEdge) {
              if (revealTimerRef.current === null) {
                revealTimerRef.current = window.setTimeout(() => {
                  revealTimerRef.current = null;
                  if (!alive) return;
                  if (winBoundsRef.current) {
                    void bridge.ensureDockOverlayWindow(true, winBoundsRef.current).catch(() => {});
                  }
                  edgeRevealActiveRef.current = true;
                  setEdgeRevealActive(true);
                }, MOTION_TIMINGS.dockAutoHide.revealDelayMs);
              }
            } else if (revealTimerRef.current !== null) {
              window.clearTimeout(revealTimerRef.current);
              revealTimerRef.current = null;
            }
          } else if (shouldStayRevealed) {
            if (hideTimerRef.current !== null) {
              window.clearTimeout(hideTimerRef.current);
              hideTimerRef.current = null;
            }
          } else if (hideTimerRef.current === null) {
            hideTimerRef.current = window.setTimeout(() => {
              hideTimerRef.current = null;
              if (!alive) return;
              edgeRevealActiveRef.current = false;
              setEdgeRevealActive(false);
            }, MOTION_TIMINGS.dockAutoHide.hideDelayMs);
          }
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    }, 45);

    return () => {
      alive = false;
      window.clearInterval(poll);
      clearTimers();
    };
  }, [
    bridge,
    dock.isD3dExclusive,
    dock.isFullscreenHidden,
    dock.isTrueFullscreen,
    gameOverlayReveal,
    monitor,
    settings.autoHide,
    settings.iconSize,
    settings.magnificationEnabled,
    settings.magnifiedSize,
    settings.position,
  ]);

  const handleDockRestRectChange = useCallback((rect: RegionRect | null, pointerInsideDock: boolean) => {
    dockRestRectRef.current = rect;
    pointerInsideDockRef.current = pointerInsideDock;
  }, []);

  const handleDraggingChange = useCallback((dragging: boolean) => {
    isDraggingRef.current = dragging;
  }, []);

  const flushClickRects = useCallback(() => {
    if (!bridge.isNative || rectsInFlightRef.current) return;
    const next = pendingClickRectsRef.current;
    if (!next) return;
    const nextSig = next.map((r) => `${r.x},${r.y},${r.width},${r.height},${r.radius}`).join("|");
    pendingClickRectsRef.current = null;
    rectsInFlightRef.current = true;
    void bridge
      .setWindowClickThroughRects("dock", next)
      .catch(() => {
        if (!pendingClickRectsRef.current && lastRectSigRef.current === nextSig) {
          lastRectSigRef.current = "";
        }
      })
      .finally(() => {
        rectsInFlightRef.current = false;
        if (!unmountedRef.current && pendingClickRectsRef.current) {
          flushClickRects();
        }
      });
  }, [bridge]);

  const handleClickThroughRects = useCallback(
    (rects: RegionRect[]) => {
      if (!bridge.isNative) return;
      const sig = rects.map((r) => `${r.x},${r.y},${r.width},${r.height},${r.radius}`).join("|");
      if (sig === lastRectSigRef.current) return;
      lastRectSigRef.current = sig;
      pendingClickRectsRef.current = rects;
      flushClickRects();
    },
    [bridge, flushClickRects]
  );

  const dpr = window.devicePixelRatio || 1;

  const MAX_BLUR_IN_FLIGHT = 3;

  const flushBackdropBlur = useCallback(() => {
    if (!bridge.isNative) return;
    while (blurInFlightCountRef.current < MAX_BLUR_IN_FLIGHT && pendingBlurSpecRef.current) {
      const next = pendingBlurSpecRef.current;
      pendingBlurSpecRef.current = null;
      blurInFlightCountRef.current += 1;
      void bridge
        .syncWindowBackdropBlur("dock", next)
        .then(() => {
          if (!unmountedRef.current) setBlurCalibrated(true);
        })
        .catch(() => {
          if (!unmountedRef.current) setBlurCalibrated(true);
        })
        .finally(() => {
          blurInFlightCountRef.current = Math.max(0, blurInFlightCountRef.current - 1);
          if (!unmountedRef.current && pendingBlurSpecRef.current) {
            flushBackdropBlur();
          }
        });
    }
  }, [bridge]);

  useEffect(() => {
    if (!bridge.isNative || blurCalibrated) return;
    const id = window.setTimeout(() => setBlurCalibrated(true), 350);
    return () => window.clearTimeout(id);
  }, [blurCalibrated, bridge.isNative]);

  const pushBackdropBlur = useCallback(
    (rect: RegionRect | null, bounds: DockWindowBounds | null) => {
      if (!bridge.isNative) return;
      if (!bounds && !lastBlurSigRef.current) return;
      const mat = resolveGlassMaterial({
        slider,
        theme,
        reduceTransparency,
        kind: "dock",
      });
      const spec: BackdropBlurSpec =
        rect && bounds && mat.refractionEnabled && mat.backdropBlurSigmaPx > 0.1
          ? {
              enabled: true,
              x: bounds.left + rect.x,
              y: bounds.top + rect.y,
              width: rect.width,
              height: rect.height,
              radius: rect.radius,
              blurSigma: Math.round(mat.backdropBlurSigmaPx * dpr * 100) / 100,
              saturation: mat.backdropSaturation,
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
      if (!spec.enabled && bounds) {
        setBlurCalibrated(true);
      }
      const sig = `${spec.enabled}|${spec.x},${spec.y},${spec.width},${spec.height},${spec.radius}|${spec.blurSigma}|${spec.saturation}`;
      if (sig === lastBlurSigRef.current) return;
      lastBlurSigRef.current = sig;
      pendingBlurSpecRef.current = spec;
      flushBackdropBlur();
    },
    [bridge, dpr, flushBackdropBlur, reduceTransparency, slider, theme]
  );

  const handleGlassCapsuleRect = useCallback(
    (rect: RegionRect | null) => {
      lastCapsuleRectRef.current = rect;
      pushBackdropBlur(rect, winBoundsRef.current);
    },
    [pushBackdropBlur]
  );

  useEffect(() => {
    pushBackdropBlur(lastCapsuleRectRef.current, winBounds);
  }, [pushBackdropBlur, winBounds]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      pendingClickRectsRef.current = null;
      pendingBlurSpecRef.current = null;
      if (bridge.isNative) {
        void bridge
          .syncWindowBackdropBlur("dock", {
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
  }, [bridge]);

  const dockReadyToReveal = !bridge.isNative || (dock.ready && blurCalibrated);

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        position: "relative",
        background: "transparent",
        opacity: dockReadyToReveal ? 1 : 0,
        pointerEvents: dockReadyToReveal ? "auto" : "none",
      }}
    >
      <DockBar
        entries={dock.entries}
        settings={dock.config.settings}
        slider={slider}
        theme={theme}
        reduceTransparency={reduceTransparency}
        reduceMotion={reduceMotion}
        launchingSlotIds={dock.launchingSlotIds}
        flashingSlotIds={dock.flashingSlotIds}
        poofs={dock.poofs}
        isFullscreenHidden={dock.isFullscreenHidden}
        isD3dExclusive={dock.isD3dExclusive}
        gameOverlayReveal={gameOverlayReveal}
        edgeRevealActive={edgeRevealActive}
        activeMenu={dock.activeMenu}
        onDismissMenu={dock.dismissMenu}
        onClickSlot={(item) => void dock.clickSlot(item)}
        onOpenContextMenu={(item, ax, ay) => {
          const screenX = winBounds ? Math.round(winBounds.left + ax * dpr) : ax;
          const screenY = winBounds ? Math.round(winBounds.top + ay * dpr) : ay;
          void dock.openContextMenu(item, screenX, screenY);
        }}
        onMenuAction={(act) => void dock.handleMenuAction(act)}
        onDropFiles={(item, paths) => void dock.dropFilesOnSlot(item, paths)}
        onReorderPinned={(src, idx) => void dock.reorderPinnedSlot(src, idx)}
        onPinExternalApps={(apps, idx) => void dock.pinExternalApps(apps, idx)}
        onRemovePinned={(item, x, y) => void dock.removePinnedSlot(item, x, y)}
        onClickThroughRectsChange={handleClickThroughRects}
        onGlassCapsuleRectChange={handleGlassCapsuleRect}
        onDockRestRectChange={handleDockRestRectChange}
        onDraggingChange={handleDraggingChange}
      />
    </div>
  );
}
