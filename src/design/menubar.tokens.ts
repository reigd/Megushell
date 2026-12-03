import type { ResolvedTheme } from "./glass.tokens";

// BASELINE: geometry values to be measured 1:1 against /reference captures once provided.
export const MENUBAR_METRICS = {
  height: 24,
  paddingX: 10,
  itemPaddingX: 9,
  itemHeight: 20,
  itemRadius: 6,
  titleGap: 2,
  statusItemPaddingX: 7,
  statusGap: 4,
  fontSize: 13,
  fontWeightRegular: 500,
  fontWeightAppTitle: 700,
  menuMinWidth: 230,
  menuPadding: 5,
  menuRadius: 14,
  menuItemHeight: 24,
  menuItemPaddingX: 10,
  menuItemRadius: 7,
  menuFontSize: 13,
  menuShortcutFontSize: 12,
  menuSeparatorMarginY: 4,
  menuSeparatorMarginX: 8,
  popoverRadius: 16,
  popoverPadding: 14,
  popoverAnchorOffsetY: 6,
} as const;

export type MenuBarAutohideMode = "never" | "desktop" | "fullscreen" | "always";

export interface MenuBarAdaptiveTone {
  inkMode: "light-ink" | "dark-ink";
  textColor: string;
  secondaryTextColor: string;
  iconColor: string;
  textShadow: string;
  iconDropShadow: string;
  hoverPillBg: string;
  activePillBg: string;
  hoverPillShadow: string;
  activePillShadow: string;
  pillBackdropFilter: string;
  emblemCutoutColor: string;
  batteryPlugColor: string;
}

export interface MenuBarAppearanceInput {
  wallpaperTopLuminance: number;
  showBackground: boolean;
  theme: ResolvedTheme;
  liquidGlass?: number;
  reduceTransparency?: boolean;
  previousInkMode?: "light-ink" | "dark-ink";
}

export interface MenuBarAppearance {
  mode: "solid" | "background" | "transparent";
  theme: ResolvedTheme;
  tintAlpha: number;
  blurSigmaPx: number;
  saturation: number;
  backgroundColor: string;
  backgroundImage: string;
  borderBottom: string;
  boxShadow: string;
  backdropFilter: string;
  tone: MenuBarAdaptiveTone;
}

function clampUnitBar(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function piecewiseAlpha(slider: number, clear: number, medium: number, opaque: number): number {
  const s = clampUnitBar(slider, 0.5);
  const raw = s <= 0.5 ? clear + (medium - clear) * (s * 2) : medium + (opaque - medium) * ((s - 0.5) * 2);
  return Math.round(raw * 1000) / 1000;
}

function buildMenuBarTone(
  useDarkInk: boolean,
  suppressShadow: boolean,
  options: { slider: number; reduceTransparency: boolean }
): MenuBarAdaptiveTone {
  const { slider, reduceTransparency } = options;

  let hoverPillBg: string;
  let activePillBg: string;
  let hoverPillShadow: string;
  let activePillShadow: string;
  let pillBackdropFilter: string;

  if (reduceTransparency) {
    if (useDarkInk) {
      hoverPillBg = "rgba(15, 23, 42, 0.09)";
      activePillBg = "rgba(15, 23, 42, 0.16)";
    } else {
      hoverPillBg = "rgba(255, 255, 255, 0.14)";
      activePillBg = "rgba(255, 255, 255, 0.22)";
    }
    hoverPillShadow = "none";
    activePillShadow = "none";
    pillBackdropFilter = "none";
  } else {
    const pillBlur = Math.round(8 + slider * 4);
    if (useDarkInk) {
      const hoverTop = piecewiseAlpha(slider, 0.34, 0.44, 0.56);
      const hoverBot = piecewiseAlpha(slider, 0.18, 0.26, 0.38);
      const activeTop = piecewiseAlpha(slider, 0.48, 0.58, 0.70);
      const activeBot = piecewiseAlpha(slider, 0.28, 0.38, 0.52);
      hoverPillBg = `linear-gradient(180deg, rgba(255, 255, 255, ${hoverTop}) 0%, rgba(255, 255, 255, ${hoverBot}) 100%)`;
      activePillBg = `linear-gradient(180deg, rgba(255, 255, 255, ${activeTop}) 0%, rgba(255, 255, 255, ${activeBot}) 100%)`;
      hoverPillShadow =
        "inset 0 0.5px 0 rgba(255, 255, 255, 0.75), inset 0 0 0 0.5px rgba(255, 255, 255, 0.42), 0 0 0 0.5px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.07)";
      activePillShadow =
        "inset 0 0.5px 0 rgba(255, 255, 255, 0.88), inset 0 0 0 0.5px rgba(255, 255, 255, 0.56), 0 0 0 0.5px rgba(15, 23, 42, 0.09), 0 1px 4px rgba(15, 23, 42, 0.11)";
      pillBackdropFilter = `blur(${pillBlur}px) saturate(145%) brightness(1.04)`;
    } else {
      const hoverTop = piecewiseAlpha(slider, 0.16, 0.21, 0.28);
      const hoverBot = piecewiseAlpha(slider, 0.09, 0.13, 0.19);
      const activeTop = piecewiseAlpha(slider, 0.25, 0.32, 0.40);
      const activeBot = piecewiseAlpha(slider, 0.15, 0.21, 0.28);
      hoverPillBg = `linear-gradient(180deg, rgba(255, 255, 255, ${hoverTop}) 0%, rgba(255, 255, 255, ${hoverBot}) 100%)`;
      activePillBg = `linear-gradient(180deg, rgba(255, 255, 255, ${activeTop}) 0%, rgba(255, 255, 255, ${activeBot}) 100%)`;
      hoverPillShadow =
        "inset 0 0.5px 0 rgba(255, 255, 255, 0.38), inset 0 0 0 0.5px rgba(255, 255, 255, 0.16), 0 1px 3px rgba(0, 0, 0, 0.14)";
      activePillShadow =
        "inset 0 0.5px 0 rgba(255, 255, 255, 0.52), inset 0 0 0 0.5px rgba(255, 255, 255, 0.24), 0 1px 4px rgba(0, 0, 0, 0.18)";
      pillBackdropFilter = `blur(${pillBlur}px) saturate(145%) brightness(1.08)`;
    }
  }

  if (useDarkInk) {
    return {
      inkMode: "dark-ink",
      textColor: "rgba(15, 19, 28, 0.94)",
      secondaryTextColor: "rgba(38, 46, 62, 0.78)",
      iconColor: "rgba(15, 19, 28, 0.92)",
      textShadow: suppressShadow ? "none" : "0 0.5px 1px rgba(255, 255, 255, 0.35)",
      iconDropShadow: suppressShadow ? "none" : "drop-shadow(0 0.5px 1px rgba(255, 255, 255, 0.35))",
      hoverPillBg,
      activePillBg,
      hoverPillShadow,
      activePillShadow,
      pillBackdropFilter,
      emblemCutoutColor: "rgba(255, 255, 255, 0.65)",
      batteryPlugColor: "#ffffff",
    };
  }

  return {
    inkMode: "light-ink",
    textColor: "rgba(255, 255, 255, 0.97)",
    secondaryTextColor: "rgba(235, 240, 248, 0.82)",
    iconColor: "rgba(255, 255, 255, 0.96)",
    textShadow: suppressShadow ? "none" : "0 1px 2px rgba(0, 0, 0, 0.36)",
    iconDropShadow: suppressShadow ? "none" : "drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.38))",
    hoverPillBg,
    activePillBg,
    hoverPillShadow,
    activePillShadow,
    pillBackdropFilter,
    emblemCutoutColor: "rgba(0, 0, 0, 0.42)",
    batteryPlugColor: "rgba(15, 19, 28, 0.88)",
  };
}

/**
 * Resolves theme-aware Liquid Glass surface styling and contrast-safe ink for the top menu bar.
 */
export function resolveMenuBarAppearance(input: MenuBarAppearanceInput): MenuBarAppearance {
  const isLight = input.theme === "light";
  const lum = clampUnitBar(input.wallpaperTopLuminance, isLight ? 0.7 : 0.2);
  const slider = clampUnitBar(input.liquidGlass, 0.5);
  const reduceTransparency = Boolean(input.reduceTransparency);

  if (reduceTransparency) {
    return {
      mode: "solid",
      theme: input.theme,
      tintAlpha: 0.97,
      blurSigmaPx: 0,
      saturation: 1,
      backgroundColor: isLight ? "rgba(246, 247, 250, 0.97)" : "rgba(28, 31, 38, 0.97)",
      backgroundImage: "none",
      borderBottom: isLight
        ? "1px solid rgba(15, 23, 42, 0.14)"
        : "1px solid rgba(255, 255, 255, 0.14)",
      boxShadow: "none",
      backdropFilter: "none",
      tone: buildMenuBarTone(isLight, true, { slider, reduceTransparency }),
    };
  }

  if (input.showBackground) {
    const tintAlpha = piecewiseAlpha(slider, 0.24, 0.42, 0.74);
    const blurSigmaPx = Math.round(10 + slider * 10);
    const saturation = Math.round((1.28 - slider * 0.14) * 1000) / 1000;
    const satPct = Math.round(saturation * 100);
    return {
      mode: "background",
      theme: input.theme,
      tintAlpha,
      blurSigmaPx,
      saturation,
      backgroundColor: isLight ? `rgba(238, 241, 248, ${tintAlpha})` : `rgba(24, 27, 34, ${tintAlpha})`,
      backgroundImage: isLight
        ? "linear-gradient(180deg, rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0) 100%)"
        : "linear-gradient(180deg, rgba(255, 255, 255, 0.08) 0%, rgba(255, 255, 255, 0) 100%)",
      borderBottom: isLight
        ? "1px solid rgba(15, 23, 42, 0.1)"
        : "1px solid rgba(255, 255, 255, 0.12)",
      boxShadow: isLight
        ? "inset 0 1px 0 rgba(255, 255, 255, 0.48)"
        : "inset 0 1px 0 rgba(255, 255, 255, 0.14)",
      backdropFilter: `blur(${blurSigmaPx}px) saturate(${satPct}%)`,
      tone: buildMenuBarTone(isLight, true, { slider, reduceTransparency }),
    };
  }

  const useDarkInk =
    input.previousInkMode === "dark-ink"
      ? lum > 0.46
      : input.previousInkMode === "light-ink"
        ? lum >= 0.56
        : lum >= 0.55;
  return {
    mode: "transparent",
    theme: input.theme,
    tintAlpha: 0,
    blurSigmaPx: 0,
    saturation: 1,
    backgroundColor: "transparent",
    backgroundImage: "none",
    borderBottom: "none",
    boxShadow: "none",
    backdropFilter: "none",
    tone: buildMenuBarTone(useDarkInk, false, { slider, reduceTransparency }),
  };
}

export interface MenuBarZoneTonesInput {
  overallLuminance: number;
  leftLuminance?: number;
  rightLuminance?: number;
  showBackground: boolean;
  theme: ResolvedTheme;
  liquidGlass?: number;
  reduceTransparency?: boolean;
  previousLeftInk?: "light-ink" | "dark-ink";
  previousRightInk?: "light-ink" | "dark-ink";
}

export interface MenuBarZoneTonesResult {
  appearance: MenuBarAppearance;
  leftTone: MenuBarAdaptiveTone;
  rightTone: MenuBarAdaptiveTone;
}

/**
 * Resolves unified or split left/right ink tones for the transparent Menu Bar,
 * preserving cohesive ink on uniform/gradient scenes and independent left/right
 * contrast when opposite sides sit over high-contrast light vs dark windows.
 */
export function resolveMenuBarZoneTones(input: MenuBarZoneTonesInput): MenuBarZoneTonesResult {
  const previousUnified =
    input.previousLeftInk && input.previousLeftInk === input.previousRightInk
      ? input.previousLeftInk
      : undefined;
  const appearance = resolveMenuBarAppearance({
    wallpaperTopLuminance: input.overallLuminance,
    showBackground: input.showBackground,
    theme: input.theme,
    liquidGlass: input.liquidGlass,
    reduceTransparency: input.reduceTransparency,
    previousInkMode: previousUnified,
  });

  if (input.reduceTransparency || input.showBackground) {
    return {
      appearance,
      leftTone: appearance.tone,
      rightTone: appearance.tone,
    };
  }

  const overallLum = clampUnitBar(input.overallLuminance, input.theme === "light" ? 0.7 : 0.2);
  const rawLeft = clampUnitBar(input.leftLuminance, overallLum);
  const rawRight = clampUnitBar(input.rightLuminance, overallLum);
  if (Math.abs(rawLeft - rawRight) < 0.14) {
    return {
      appearance,
      leftTone: appearance.tone,
      rightTone: appearance.tone,
    };
  }

  const leftTone = resolveMenuBarAppearance({
    wallpaperTopLuminance: rawLeft,
    showBackground: false,
    theme: input.theme,
    liquidGlass: input.liquidGlass,
    reduceTransparency: false,
    previousInkMode: input.previousLeftInk,
  }).tone;

  const rightTone = resolveMenuBarAppearance({
    wallpaperTopLuminance: rawRight,
    showBackground: false,
    theme: input.theme,
    liquidGlass: input.liquidGlass,
    reduceTransparency: false,
    previousInkMode: input.previousRightInk,
  }).tone;

  return {
    appearance,
    leftTone,
    rightTone,
  };
}

/**
 * Picks dark or light ink for the macOS menu bar against sampled wallpaper luminance, theme, and glass settings.
 */
export function resolveAdaptiveMenuBarTone(
  wallpaperTopLuminance: number,
  showBackground: boolean,
  theme: ResolvedTheme,
  options?: { liquidGlass?: number; reduceTransparency?: boolean }
): MenuBarAdaptiveTone {
  return resolveMenuBarAppearance({
    wallpaperTopLuminance,
    showBackground,
    theme,
    liquidGlass: options?.liquidGlass,
    reduceTransparency: options?.reduceTransparency,
  }).tone;
}

export interface ShortcutSpec {
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  win?: boolean;
  key: string;
}

/**
 * Formats Windows keyboard shortcuts with right-aligned macOS modifier glyphs (⌃ ⌥ ⇧ ⌘).
 */
export function formatShortcutGlyphs(spec: ShortcutSpec): string {
  const mods: string[] = [];
  if (spec.ctrl) mods.push("⌃");
  if (spec.alt) mods.push("⌥");
  if (spec.shift) mods.push("⇧");
  if (spec.win) mods.push("⌘");
  return `${mods.join("")}${spec.key}`;
}
