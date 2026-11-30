import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { resolveGlassMaterial } from "../design/glass.tokens";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { DockWindowBounds, MonitorSnapshot, RegionRect } from "../shared/ipc/types";
import { DockBar, type DockWallpaperBackdrop } from "./DockBar";
import { useDockController } from "./useDockController";

export function DockWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const appearance = useAppearanceStore();
  const [monitor, setMonitor] = useState<MonitorSnapshot | null>(null);
  const dock = useDockController({ monitorIndex: monitor?.index ?? 0 });
  const [winBounds, setWinBounds] = useState<DockWindowBounds | null>(null);
  const [blurredWallUrl, setBlurredWallUrl] = useState<string | null>(null);
  const [edgeRevealActive, setEdgeRevealActive] = useState(false);

  const revealTimerRef = useRef<number | null>(null);
  const lastRectSigRef = useRef<string>("");
  const lastBoundsSigRef = useRef<string>("");
  const lastAppBarSigRef = useRef<string>("");
  const lastWallUrlRef = useRef<string>("");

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
        await useAppearanceStore.getState().syncFromSystem();
        const mons = await bridge.getMonitors();
        if (!alive) return;
        const primary = mons.find((m) => m.isPrimary) ?? mons[0] ?? null;
        setMonitor(primary);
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

  // Capture GPU-blurred monitor wallpaper when monitor/theme/slider settles (C++ caches encoded PNG on hits)
  useEffect(() => {
    if (!monitor) return;
    let alive = true;
    const mat = resolveGlassMaterial({
      slider,
      theme,
      reduceTransparency,
      kind: "dock",
    });
    const blur = mat.refractionEnabled ? (mat.surfaceProps.blur ?? 16) : 0;
    const delayMs = lastWallUrlRef.current ? 65 : 0;
    const timer = window.setTimeout(() => {
      void bridge
        .captureBlurredWallpaper(monitor.index, blur)
        .then((wall) => {
          if (!alive || !wall.dataUrl || wall.dataUrl === lastWallUrlRef.current) return;
          lastWallUrlRef.current = wall.dataUrl;
          setBlurredWallUrl(wall.dataUrl);
        })
        .catch(() => {});
    }, delayMs);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [bridge, monitor, reduceTransparency, slider, theme]);

  // Synchronize Dock overlay HWND bounds + AppBar reservation cleanly with Monitor & Settings
  useEffect(() => {
    if (!dock.ready || !monitor || !bridge.isNative) return;
    const scale = Math.max(1, (monitor.dpiX || 96) / 96);
    const thickLogical = settings.iconSize + 24;
    const magHeadroomLogical =
      (settings.magnificationEnabled ? Math.max(settings.iconSize, settings.magnifiedSize) : settings.iconSize) +
      80;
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

    setWinBounds(bounds);
    const boundsSig = `${bounds.left},${bounds.top},${bounds.width},${bounds.height}`;
    if (boundsSig !== lastBoundsSigRef.current) {
      lastBoundsSigRef.current = boundsSig;
      void bridge.ensureDockOverlayWindow(true, bounds).catch(() => {});
    }

    const shouldReserveAppBar = !settings.autoHide && !dock.isFullscreenHidden;
    const reservePx = Math.round((settings.iconSize + 22) * scale);
    const appBarSig = `${settings.position}:${reservePx}:${monitor.index}:${shouldReserveAppBar}`;
    if (appBarSig !== lastAppBarSigRef.current) {
      lastAppBarSigRef.current = appBarSig;
      void bridge
        .setDockAppBar(settings.position, reservePx, monitor.index, shouldReserveAppBar)
        .catch(() => {});
    }
  }, [
    bridge,
    dock.isFullscreenHidden,
    dock.ready,
    monitor,
    settings.autoHide,
    settings.iconSize,
    settings.magnificationEnabled,
    settings.magnifiedSize,
    settings.position,
  ]);

  // Edge cursor reveal polling ONLY while autoHide or fullscreen-hidden (zero idle overhead otherwise)
  useEffect(() => {
    if (!bridge.isNative || !monitor) return;
    if (!settings.autoHide && !dock.isFullscreenHidden) {
      setEdgeRevealActive(false);
      return;
    }
    if (dock.isFullscreenHidden && dock.isD3dExclusive) {
      setEdgeRevealActive(false);
      return;
    }

    let alive = true;
    const poll = window.setInterval(() => {
      void bridge
        .getCursorAndModifiers()
        .then((c) => {
          if (!alive) return;
          const atEdge =
            (settings.position === "bottom" &&
              c.screenX >= monitor.left &&
              c.screenX <= monitor.right &&
              c.screenY >= monitor.bottom - 3) ||
            (settings.position === "left" &&
              c.screenY >= monitor.top &&
              c.screenY <= monitor.bottom &&
              c.screenX <= monitor.left + 3) ||
            (settings.position === "right" &&
              c.screenY >= monitor.top &&
              c.screenY <= monitor.bottom &&
              c.screenX >= monitor.right - 3);

          const nearDockBand =
            edgeRevealActive &&
            winBounds !== null &&
            c.screenX >= winBounds.left &&
            c.screenX <= winBounds.left + winBounds.width &&
            c.screenY >= winBounds.top &&
            c.screenY <= winBounds.top + winBounds.height;

          if (atEdge) {
            if (!edgeRevealActive && revealTimerRef.current === null) {
              revealTimerRef.current = window.setTimeout(() => {
                revealTimerRef.current = null;
                if (alive) setEdgeRevealActive(true);
              }, 140);
            }
          } else if (!nearDockBand) {
            if (revealTimerRef.current !== null) {
              window.clearTimeout(revealTimerRef.current);
              revealTimerRef.current = null;
            }
            if (edgeRevealActive) setEdgeRevealActive(false);
          }
        })
        .catch(() => {});
    }, 95);

    return () => {
      alive = false;
      window.clearInterval(poll);
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, [
    bridge,
    dock.isD3dExclusive,
    dock.isFullscreenHidden,
    edgeRevealActive,
    monitor,
    settings.autoHide,
    settings.position,
    winBounds,
  ]);

  const handleClickThroughRects = useCallback(
    (rects: RegionRect[]) => {
      if (!bridge.isNative) return;
      const sig = rects.map((r) => `${r.x},${r.y},${r.width},${r.height},${r.radius}`).join("|");
      if (sig === lastRectSigRef.current) return;
      lastRectSigRef.current = sig;
      void bridge.setWindowClickThroughRects("dock", rects).catch(() => {});
    },
    [bridge]
  );

  const dpr = window.devicePixelRatio || 1;
  const [wallLuminance, setWallLuminance] = useState<number>(0.42);

  useEffect(() => {
    if (!blurredWallUrl || typeof document === "undefined") return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        const sy = Math.floor(img.naturalHeight * 0.85);
        const sh = Math.max(1, img.naturalHeight - sy);
        ctx.drawImage(img, 0, sy, img.naturalWidth, sh, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) {
          sum +=
            (0.2126 * (data[i] ?? 0) +
              0.7152 * (data[i + 1] ?? 0) +
              0.0722 * (data[i + 2] ?? 0)) /
            255;
        }
        setWallLuminance(sum / (16 * 16));
      } catch {
        // Keep previous luminance on canvas taint
      }
    };
    img.src = blurredWallUrl;
    return () => {
      cancelled = true;
    };
  }, [blurredWallUrl]);

  const nativeBackdrop: DockWallpaperBackdrop | null =
    blurredWallUrl && monitor && winBounds
      ? {
          dataUrl: blurredWallUrl,
          monLeft: monitor.left / dpr,
          monTop: monitor.top / dpr,
          monWidth: (monitor.right - monitor.left) / dpr,
          monHeight: (monitor.bottom - monitor.top) / dpr,
          winLeft: winBounds.left / dpr,
          winTop: winBounds.top / dpr,
        }
      : null;

  return (
    <div style={{ width: "100vw", height: "100vh", position: "relative", background: "transparent" }}>
      <DockBar
        entries={dock.entries}
        settings={dock.config.settings}
        slider={slider}
        theme={theme}
        reduceTransparency={reduceTransparency}
        reduceMotion={reduceMotion}
        wallpaperLuminance={wallLuminance}
        nativeBackdrop={nativeBackdrop}
        launchingSlotIds={dock.launchingSlotIds}
        flashingSlotIds={dock.flashingSlotIds}
        poofs={dock.poofs}
        isFullscreenHidden={dock.isFullscreenHidden}
        isD3dExclusive={dock.isD3dExclusive}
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
        onRemovePinned={(item, x, y) => void dock.removePinnedSlot(item, x, y)}
        onClickThroughRectsChange={handleClickThroughRects}
      />
    </div>
  );
}
