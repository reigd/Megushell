import type { GlassSurfaceProps } from "../shared/ui/GlassSurface";

export type ThemePreference = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";
export type GlassSliderNotch = "clear" | "medium" | "opaque";
export type GlassSurfaceKind = "dock" | "menubar" | "menu" | "popover" | "window" | "plate";

// BASELINE: calibrate opacity, frost tint, and optical refraction levels against /reference captures.
export const GLASS_NOTCH_VALUES: Record<GlassSliderNotch, number> = {
  clear: 0,
  medium: 0.5,
  opaque: 1,
};

export interface GlassMaterialInput {
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  kind: GlassSurfaceKind;
  wallpaperLuminance?: number;
}

export interface ResolvedGlassMaterial {
  slider: number;
  notch: GlassSliderNotch | "custom";
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  refractionEnabled: boolean;
  surfaceProps: Pick<
    GlassSurfaceProps,
    | "blur"
    | "distortionScale"
    | "displace"
    | "saturation"
    | "brightness"
    | "opacity"
    | "backgroundOpacity"
    | "redOffset"
    | "greenOffset"
    | "blueOffset"
    | "refraction"
  >;
  cssVars: {
    "--gg-glass-tint": string;
    "--gg-glass-scrim": string;
    "--gg-glass-border": string;
    "--gg-glass-specular-top": string;
    "--gg-glass-specular-bottom": string;
    "--gg-glass-shadow": string;
    "--gg-text-primary": string;
    "--gg-text-secondary": string;
    "--gg-text-disabled": string;
    "--gg-separator": string;
    "--gg-selection-bg": string;
    "--gg-selection-fg": string;
    "--gg-hover-pill": string;
  };
}

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function resolveGlassSliderNotch(slider: number): GlassSliderNotch | "custom" {
  const s = clampUnit(slider);
  if (Math.abs(s - GLASS_NOTCH_VALUES.clear) < 0.03) return "clear";
  if (Math.abs(s - GLASS_NOTCH_VALUES.medium) < 0.03) return "medium";
  if (Math.abs(s - GLASS_NOTCH_VALUES.opaque) < 0.03) return "opaque";
  return "custom";
}

function surfaceDensityBias(kind: GlassSurfaceKind): { frostBoost: number; blurBias: number; distortFactor: number } {
  switch (kind) {
    case "dock":
      return { frostBoost: 0, blurBias: 0, distortFactor: 1 };
    case "menubar":
      return { frostBoost: -0.05, blurBias: -2, distortFactor: 0.72 };
    case "menu":
      return { frostBoost: 0.08, blurBias: 3, distortFactor: 0.78 };
    case "popover":
      return { frostBoost: 0.1, blurBias: 4, distortFactor: 0.85 };
    case "plate":
      return { frostBoost: 0.06, blurBias: -2, distortFactor: 0.55 };
    case "window":
      return { frostBoost: 0.2, blurBias: 6, distortFactor: 0.45 };
  }
}

export function resolveGlassMaterial(input: GlassMaterialInput): ResolvedGlassMaterial {
  const slider = clampUnit(input.slider);
  const notch = resolveGlassSliderNotch(slider);
  const isLight = input.theme === "light";
  const luminance = clampUnit(input.wallpaperLuminance ?? (isLight ? 0.65 : 0.22));
  const bias = surfaceDensityBias(input.kind);

  // macOS Liquid Glass adapts contrast on both bright scenes and dark desktop apps.
  const brightSceneGuard = isLight
    ? Math.max(0, (luminance - 0.64) * 0.16)
    : Math.max(0, (luminance - 0.48) * 0.4);
  const darkSceneGuard =
    isLight && (input.kind === "menu" || input.kind === "popover" || input.kind === "dock")
      ? Math.max(0, (0.58 - luminance) * (input.kind === "dock" ? 0.52 : 0.72))
      : 0;

  if (input.reduceTransparency) {
    const tint = isLight ? "rgba(246, 247, 250, 0.985)" : "rgba(31, 34, 41, 0.985)";
    const border = isLight ? "rgba(18, 22, 30, 0.16)" : "rgba(255, 255, 255, 0.16)";
    return {
      slider,
      notch,
      theme: input.theme,
      reduceTransparency: true,
      refractionEnabled: false,
      surfaceProps: {
        blur: 0,
        distortionScale: 0,
        displace: 0,
        saturation: 1,
        brightness: isLight ? 60 : 40,
        opacity: 1,
        backgroundOpacity: 0.98,
        redOffset: 0,
        greenOffset: 0,
        blueOffset: 0,
        refraction: false,
      },
      cssVars: {
        "--gg-glass-tint": tint,
        "--gg-glass-scrim": "transparent",
        "--gg-glass-border": border,
        "--gg-glass-specular-top": isLight ? "rgba(255, 255, 255, 0.9)" : "rgba(255, 255, 255, 0.14)",
        "--gg-glass-specular-bottom": isLight ? "rgba(0, 0, 0, 0.08)" : "rgba(0, 0, 0, 0.45)",
        "--gg-glass-shadow": isLight
          ? "0 12px 32px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.09)"
          : "0 14px 36px rgba(0, 0, 0, 0.56), 0 2px 8px rgba(0, 0, 0, 0.36)",
        "--gg-text-primary": isLight ? "rgba(15, 19, 28, 0.95)" : "rgba(246, 248, 252, 0.96)",
        "--gg-text-secondary": isLight ? "rgba(52, 61, 76, 0.84)" : "rgba(202, 210, 224, 0.8)",
        "--gg-text-disabled": isLight ? "rgba(74, 82, 96, 0.56)" : "rgba(182, 190, 206, 0.52)",
        "--gg-separator": isLight ? "rgba(16, 20, 28, 0.12)" : "rgba(255, 255, 255, 0.12)",
        "--gg-selection-bg": "#0060df",
        "--gg-selection-fg": "#ffffff",
        "--gg-hover-pill": isLight ? "rgba(18, 24, 34, 0.08)" : "rgba(255, 255, 255, 0.12)",
      },
    };
  }

  // Piecewise Clear (0) -> Medium (0.5) -> Opaque (1) curve with unmistakable visual separation.
  const baseCurve =
    slider <= 0.5 ? lerp(0.11, 0.33, slider * 2) : lerp(0.33, 0.72, (slider - 0.5) * 2);
  const darkBoost = isLight ? 0 : 0.05;
  const clampedFrostAlpha = clampUnit(
    Math.max(
      0.08,
      Math.min(0.86, baseCurve + darkBoost + bias.frostBoost + brightSceneGuard + darkSceneGuard)
    )
  );

  const tintRgb = isLight ? "250, 252, 255" : "22, 26, 35";
  const scrimAlpha =
    input.kind === "menu" || input.kind === "popover"
      ? clampUnit((isLight ? 0.1 : 0.12) + slider * 0.12 + brightSceneGuard * 0.5)
      : clampUnit(0.02 + slider * 0.06);

  const blurPx = Math.max(4, Math.round(lerp(6, 18, slider) + bias.blurBias));
  const distortionScale = Math.round(lerp(-165, -24, slider) * bias.distortFactor);
  // `displace` maps to <feGaussianBlur stdDeviation> in GlassSurface SVG filter: crisp refraction at Clear, deep frost at Opaque.
  const displace = round3(lerp(3.5, 19, slider) + Math.max(0, bias.blurBias * 0.45));
  const saturation = round3(lerp(1.48, 1.1, slider));
  const opacity = round3(lerp(0.84, 0.98, slider));
  const backgroundOpacity = round3(lerp(0.05, 0.32, slider) + Math.max(0, bias.frostBoost * 0.35));
  const chromaSpread = (1 - slider) * (input.kind === "dock" ? 1 : 0.4);

  const specTopAlpha = isLight ? lerp(0.72, 0.46, slider) : lerp(0.36, 0.18, slider);
  const borderAlpha = isLight ? lerp(0.46, 0.28, slider) : lerp(0.22, 0.14, slider);

  return {
    slider,
    notch,
    theme: input.theme,
    reduceTransparency: false,
    refractionEnabled: true,
    surfaceProps: {
      blur: blurPx,
      distortionScale,
      displace,
      saturation,
      brightness: isLight ? 62 : 41,
      opacity,
      backgroundOpacity,
      redOffset: 0,
      greenOffset: Math.round(5 * chromaSpread),
      blueOffset: Math.round(11 * chromaSpread),
      refraction: true,
    },
    cssVars: {
      "--gg-glass-tint": `rgba(${tintRgb}, ${round3(clampedFrostAlpha)})`,
      "--gg-glass-scrim": isLight
        ? `rgba(255, 255, 255, ${round3(scrimAlpha * 0.7)})`
        : `rgba(10, 14, 22, ${round3(scrimAlpha * 0.85)})`,
      "--gg-glass-border": isLight
        ? `rgba(255, 255, 255, ${round3(borderAlpha)})`
        : `rgba(255, 255, 255, ${round3(borderAlpha)})`,
      "--gg-glass-specular-top": `rgba(255, 255, 255, ${round3(specTopAlpha)})`,
      "--gg-glass-specular-bottom": isLight
        ? `rgba(16, 24, 40, ${round3(lerp(0.1, 0.18, slider))})`
        : `rgba(0, 0, 0, ${round3(lerp(0.32, 0.5, slider))})`,
      "--gg-glass-shadow": isLight
        ? "0 18px 42px rgba(13, 21, 36, 0.19), 0 4px 12px rgba(13, 21, 36, 0.1), 0 0 0 0.5px rgba(15, 23, 42, 0.08)"
        : "0 20px 46px rgba(0, 0, 0, 0.58), 0 5px 14px rgba(0, 0, 0, 0.36), 0 0 0 0.5px rgba(255, 255, 255, 0.07)",
      "--gg-text-primary": isLight ? "rgba(12, 16, 24, 0.95)" : "rgba(246, 248, 252, 0.97)",
      "--gg-text-secondary": isLight ? "rgba(38, 46, 62, 0.82)" : "rgba(216, 224, 238, 0.8)",
      "--gg-text-disabled": isLight ? "rgba(54, 62, 78, 0.56)" : "rgba(196, 206, 222, 0.54)",
      "--gg-separator": isLight ? "rgba(15, 20, 30, 0.14)" : "rgba(255, 255, 255, 0.16)",
      "--gg-selection-bg": "#0060df",
      "--gg-selection-fg": "#ffffff",
      "--gg-hover-pill": isLight ? "rgba(15, 23, 42, 0.09)" : "rgba(255, 255, 255, 0.15)",
    },
  };
}
