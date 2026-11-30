import { useEffect, useRef, useState } from "react";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { BlurredWallpaperResult, MonitorSnapshot } from "../shared/ipc/types";

export function OverlaySpikeApp() {
  const bridge = getNativeBridge();
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const [clicks, setClicks] = useState<number>(0);
  const [fgHwnd, setFgHwnd] = useState<number>(0);
  const [wallpaper, setWallpaper] = useState<BlurredWallpaperResult | null>(null);
  const [monitor, setMonitor] = useState<MonitorSnapshot | null>(null);
  const [winPos, setWinPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useEffect(() => {
    document.body.className = "mode-overlay";
    let cancelled = false;

    async function syncRegionAndGlass() {
      const [mons, wall, status] = await Promise.all([
        bridge.getMonitors(),
        bridge.captureBlurredWallpaper(0, 22),
        bridge.toggleOverlaySpike(true, false),
      ]);
      if (cancelled) return;
      setMonitor(mons[0] ?? null);
      setWallpaper(wall);
      setWinPos({ left: status.windowLeft, top: status.windowTop });

      const el = capsuleRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        await bridge.setWindowClickThroughRects("overlay-spike", [
          {
            x: Math.round(rect.left * dpr),
            y: Math.round(rect.top * dpr),
            width: Math.round(rect.width * dpr),
            height: Math.round(rect.height * dpr),
            radius: Math.round(24 * dpr),
          },
        ]);
      }
      window.__ready = true;
    }

    syncRegionAndGlass();
    const onResize = () => {
      void syncRegionAndGlass();
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
    };
  }, [bridge]);

  const handleCapsuleClick = async () => {
    setClicks((c) => c + 1);
    const currentFg = await bridge.getForegroundHwnd();
    setFgHwnd(currentFg);
  };

  const dpr = window.devicePixelRatio || 1;
  const monWidthDip = monitor ? (monitor.right - monitor.left) / dpr : 1920;
  const monHeightDip = monitor ? (monitor.bottom - monitor.top) / dpr : 1080;
  const capsuleRect = capsuleRef.current?.getBoundingClientRect();
  const offsetX = monitor ? (winPos.left - monitor.left) / dpr + (capsuleRect?.left ?? 80) : 80;
  const offsetY = monitor ? (winPos.top - monitor.top) / dpr + (capsuleRect?.top ?? 60) : 60;

  return (
    <div className="overlay-stage">
      <div className="overlay-capsule" ref={capsuleRef} data-testid="overlay-capsule">
        {wallpaper && (
          <img
            src={wallpaper.dataUrl}
            alt=""
            className="overlay-wallpaper-layer"
            style={{
              width: `${monWidthDip}px`,
              height: `${monHeightDip}px`,
              left: `${-offsetX}px`,
              top: `${-offsetY}px`,
              objectFit: "cover",
            }}
          />
        )}
        <div className="overlay-tint-layer" />
        <div className="overlay-content">
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>GGShell S1+S2 Overlay Spike</div>
            <div style={{ fontSize: 11, opacity: 0.85 }}>
              Clicks: {clicks} | FG HWND: {fgHwnd || "unchanged"}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="overlay-test-btn"
            onClick={handleCapsuleClick}
          >
            Test Click
          </button>
        </div>
      </div>
    </div>
  );
}
