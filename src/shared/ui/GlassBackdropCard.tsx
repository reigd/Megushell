import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import type { ScreenBackdropSnapshot } from "../ipc/types";
import { LiquidGlassSurface } from "./LiquidGlassSurface";

export type GlassBackdropCardProps = Omit<
  ComponentProps<typeof LiquidGlassSurface>,
  "backdrop"
> & {
  backdrop?: ScreenBackdropSnapshot | null;
};

let sharedLumCanvas: HTMLCanvasElement | null = null;

function sampleCardLuminance(
  img: HTMLImageElement,
  rect: DOMRect,
  viewportW: number,
  viewportH: number,
): number | null {
  if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
  if (viewportW <= 0 || viewportH <= 0 || rect.width <= 1 || rect.height <= 1) return null;

  if (!sharedLumCanvas && typeof document !== "undefined") {
    sharedLumCanvas = document.createElement("canvas");
    sharedLumCanvas.width = 16;
    sharedLumCanvas.height = 16;
  }
  if (!sharedLumCanvas) return null;

  const ctx = sharedLumCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const sx = Math.max(0, Math.min(img.naturalWidth - 1, (rect.left / viewportW) * img.naturalWidth));
  const sy = Math.max(0, Math.min(img.naturalHeight - 1, (rect.top / viewportH) * img.naturalHeight));
  const sw = Math.max(1, Math.min(img.naturalWidth - sx, (rect.width / viewportW) * img.naturalWidth));
  const sh = Math.max(1, Math.min(img.naturalHeight - sy, (rect.height / viewportH) * img.naturalHeight));

  try {
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    const count = 16 * 16;
    for (let i = 0; i < data.length; i += 4) {
      const r = (data[i] ?? 0) / 255;
      const g = (data[i + 1] ?? 0) / 255;
      const b = (data[i + 2] ?? 0) / 255;
      sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return sum / count;
  } catch {
    return null;
  }
}

/**
 * Wraps LiquidGlassSurface with an aligned, radius-clipped desktop screenshot layer
 * inside transparent overlay windows so Chromium's backdrop-filter refracts and blurs
 * real windows behind the panel while leaving outer box-shadows completely unclipped.
 */
export function GlassBackdropCard({
  backdrop,
  wallpaperLuminance,
  borderRadius = 14,
  style,
  children,
  ...rest
}: GlassBackdropCardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [layout, setLayout] = useState<{ left: number; top: number; vw: number; vh: number }>({
    left: 0,
    top: 0,
    vw: typeof window !== "undefined" ? window.innerWidth : 1920,
    vh: typeof window !== "undefined" ? window.innerHeight : 1080,
  });
  const [localLum, setLocalLum] = useState<number | undefined>(wallpaperLuminance);

  const syncLayout = useCallback(() => {
    const el = hostRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    setLayout((prev) =>
      Math.abs(prev.left - rect.left) < 0.25 &&
      Math.abs(prev.top - rect.top) < 0.25 &&
      prev.vw === vw &&
      prev.vh === vh
        ? prev
        : { left: rect.left, top: rect.top, vw, vh },
    );

    if (imgRef.current && backdrop) {
      const lum = sampleCardLuminance(imgRef.current, rect, vw, vh);
      if (lum !== null) {
        setLocalLum(lum);
      }
    }
  }, [backdrop]);

  useLayoutEffect(() => {
    setLocalLum(wallpaperLuminance ?? backdrop?.sampledLuminance);
    if (!backdrop) return;
    syncLayout();
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => syncLayout());
    ro.observe(el);
    window.addEventListener("resize", syncLayout);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncLayout);
    };
  }, [backdrop, wallpaperLuminance, syncLayout]);

  if (!backdrop) {
    return (
      <LiquidGlassSurface
        borderRadius={borderRadius}
        wallpaperLuminance={wallpaperLuminance}
        style={style}
        {...rest}
      >
        {children}
      </LiquidGlassSurface>
    );
  }

  return (
    <div
      ref={hostRef}
      className="gg-glass-backdrop-host"
      style={{ borderRadius: `${borderRadius}px` }}
    >
      {!rest.reduceTransparency && (
        <div
          aria-hidden="true"
          className="gg-glass-backdrop-clip"
          style={{ borderRadius: `${borderRadius}px` }}
        >
          <img
            ref={imgRef}
            src={backdrop.dataUrl}
            alt=""
            className="gg-glass-backdrop-img"
            onLoad={syncLayout}
            style={{
              width: `${layout.vw}px`,
              height: `${layout.vh}px`,
              transform: `translate(${-layout.left}px, ${-layout.top}px)`,
            }}
          />
        </div>
      )}
      <LiquidGlassSurface
        borderRadius={borderRadius}
        wallpaperLuminance={localLum ?? backdrop.sampledLuminance}
        style={{ position: "relative", zIndex: 1, ...style }}
        {...rest}
      >
        {children}
      </LiquidGlassSurface>
    </div>
  );
}
