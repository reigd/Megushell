import type { CSSProperties, ReactNode, RefObject } from "react";
import GlassSurface, { type GlassSurfaceBackdrop, type GlassSurfaceRenderer } from "./GlassSurface";
import {
  resolveGlassMaterial,
  type GlassSurfaceKind,
  type ResolvedTheme,
} from "../../design/glass.tokens";

export type LiquidGlassBackdropMode = "dom-refraction" | "native-transparent";

export interface LiquidGlassSurfaceProps {
  children?: ReactNode;
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency?: boolean;
  kind: GlassSurfaceKind;
  wallpaperLuminance?: number;
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  padding?: string | number;
  renderer?: GlassSurfaceRenderer;
  backdrop?: RefObject<GlassSurfaceBackdrop | null> | GlassSurfaceBackdrop | null;
  backdropMode?: LiquidGlassBackdropMode;
  className?: string;
  style?: CSSProperties;
}

export function LiquidGlassSurface({
  children,
  slider,
  theme,
  reduceTransparency = false,
  kind,
  wallpaperLuminance,
  width = "auto",
  height = "auto",
  borderRadius = 20,
  padding = 0,
  renderer = "svg",
  backdrop = null,
  backdropMode = "dom-refraction",
  className = "",
  style,
}: LiquidGlassSurfaceProps) {
  const material = resolveGlassMaterial({
    slider,
    theme,
    reduceTransparency,
    kind,
    wallpaperLuminance,
  });

  const themeClass = theme === "light" ? "gg-theme-light" : "gg-theme-dark";
  const opaqueClass = material.refractionEnabled ? "" : "gg-glass--opaque";
  const paddingValue = typeof padding === "number" ? `${padding}px` : padding;

  const mergedStyle: CSSProperties = {
    ...(material.cssVars as unknown as CSSProperties),
    "--gg-glass-padding": paddingValue,
    ...style,
  } as CSSProperties;

  if (backdropMode === "native-transparent") {
    return (
      <div
        className={`gg-glass gg-glass--${kind} gg-glass--native ${themeClass} ${opaqueClass} ${className}`.trim()}
        style={{
          ...mergedStyle,
          width: typeof width === "number" ? `${width}px` : width,
          height: typeof height === "number" ? `${height}px` : height,
          borderRadius: `${borderRadius}px`,
        }}
      >
        <div className="glass-surface__content">{children}</div>
      </div>
    );
  }

  return (
    <GlassSurface
      width={width}
      height={height}
      borderRadius={borderRadius}
      borderWidth={0.075}
      renderer={renderer}
      backdrop={backdrop}
      {...material.surfaceProps}
      className={`gg-glass gg-glass--${kind} ${themeClass} ${opaqueClass} ${className}`.trim()}
      style={mergedStyle}
    >
      {children}
    </GlassSurface>
  );
}
