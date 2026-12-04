import { describe, expect, it } from "vitest";
import {
  GLASS_NOTCH_VALUES,
  resolveGlassMaterial,
  resolveGlassSliderNotch,
} from "./glass.tokens";
import {
  computeDockMagnificationArchLift,
  computeDockMagnificationScale,
  DOCK_METRICS,
  resolveDockCapsuleRadius,
  resolveDockIndicatorStyle,
} from "./dock.tokens";
import {
  formatShortcutGlyphs,
  resolveAdaptiveMenuBarTone,
  resolveMenuBarAppearance,
  resolveMenuBarZoneTones,
} from "./menubar.tokens";
import {
  buildJellyCloseTransition,
  buildJellyOpenTransition,
  MOTION_TIMINGS,
  MOTION_SPRINGS,
  resolveJellyNativeCloseAnim,
  resolveJellyNativeOpenAnim,
  resolveTransition,
} from "./motion.tokens";
import { generateSquirclePath, needsIconGlassPlate } from "./squircle";

describe("glass.tokens", () => {
  it("resolves slider notches and continuous values", () => {
    expect(resolveGlassSliderNotch(GLASS_NOTCH_VALUES.clear)).toBe("clear");
    expect(resolveGlassSliderNotch(GLASS_NOTCH_VALUES.medium)).toBe("medium");
    expect(resolveGlassSliderNotch(GLASS_NOTCH_VALUES.opaque)).toBe("opaque");
    expect(resolveGlassSliderNotch(0.28)).toBe("custom");
    expect(resolveGlassSliderNotch(-1)).toBe("clear");
    expect(resolveGlassSliderNotch(4)).toBe("opaque");
  });

  it("scales refraction vs frosting monotonically from clear to opaque", () => {
    const clear = resolveGlassMaterial({
      slider: 0,
      theme: "light",
      reduceTransparency: false,
      kind: "dock",
    });
    const mid = resolveGlassMaterial({
      slider: 0.5,
      theme: "light",
      reduceTransparency: false,
      kind: "dock",
    });
    const opaque = resolveGlassMaterial({
      slider: 1,
      theme: "light",
      reduceTransparency: false,
      kind: "dock",
    });

    expect(clear.refractionEnabled).toBe(true);
    expect(clear.surfaceProps.blur!).toBeLessThan(mid.surfaceProps.blur!);
    expect(mid.surfaceProps.blur!).toBeLessThan(opaque.surfaceProps.blur!);
    expect(Math.abs(clear.surfaceProps.distortionScale!)).toBeGreaterThan(
      Math.abs(opaque.surfaceProps.distortionScale!)
    );
    expect(clear.surfaceProps.backgroundOpacity!).toBeLessThan(opaque.surfaceProps.backgroundOpacity!);
  });

  it("turns off refraction and enforces solid opaque values when reduceTransparency is on", () => {
    const solidDark = resolveGlassMaterial({
      slider: 0.1,
      theme: "dark",
      reduceTransparency: true,
      kind: "menu",
    });
    expect(solidDark.refractionEnabled).toBe(false);
    expect(solidDark.surfaceProps.refraction).toBe(false);
    expect(solidDark.surfaceProps.distortionScale).toBe(0);
    expect(solidDark.surfaceProps.opacity).toBe(1);
    expect(solidDark.cssVars["--gg-glass-tint"]).toContain("0.985");
  });

  it("applies darkSceneGuard for Light overlays over dark scenes and brightSceneGuard for Dark over bright scenes", () => {
    const parseTintAlpha = (rgba: string): number => {
      const m = rgba.match(/([\d.]+)\)\s*$/);
      return m ? Number(m[1]) : 0;
    };

    for (const kind of ["menu", "popover"] as const) {
      const lightOnBright = resolveGlassMaterial({
        slider: 0,
        theme: "light",
        reduceTransparency: false,
        kind,
        wallpaperLuminance: 0.68,
      });
      const lightOnDark = resolveGlassMaterial({
        slider: 0,
        theme: "light",
        reduceTransparency: false,
        kind,
        wallpaperLuminance: 0.08,
      });
      expect(parseTintAlpha(lightOnDark.cssVars["--gg-glass-tint"])).toBeGreaterThan(
        parseTintAlpha(lightOnBright.cssVars["--gg-glass-tint"]) + 0.2,
      );
    }

    // Dock stays genuinely translucent at Clear even over dark scenes while scaling monotonically.
    const dockLightClear = resolveGlassMaterial({
      slider: 0,
      theme: "light",
      reduceTransparency: false,
      kind: "dock",
      wallpaperLuminance: 0.08,
    });
    const dockLightMid = resolveGlassMaterial({
      slider: 0.5,
      theme: "light",
      reduceTransparency: false,
      kind: "dock",
      wallpaperLuminance: 0.42,
    });
    const dockLightOpaque = resolveGlassMaterial({
      slider: 1,
      theme: "light",
      reduceTransparency: false,
      kind: "dock",
      wallpaperLuminance: 0.42,
    });
    expect(parseTintAlpha(dockLightClear.cssVars["--gg-glass-tint"])).toBeGreaterThanOrEqual(0.07);
    expect(parseTintAlpha(dockLightClear.cssVars["--gg-glass-tint"])).toBeLessThanOrEqual(0.22);
    expect(parseTintAlpha(dockLightMid.cssVars["--gg-glass-tint"])).toBeLessThan(
      parseTintAlpha(dockLightOpaque.cssVars["--gg-glass-tint"]),
    );
    expect(dockLightClear.backdropBlurSigmaPx).toBeCloseTo(3.2, 2);
    expect(dockLightMid.backdropBlurSigmaPx).toBeCloseTo(5.5, 2);
    expect(dockLightOpaque.backdropBlurSigmaPx).toBeCloseTo(16.0, 2);
    expect(dockLightClear.cssVars["--gg-glass-meniscus"]).not.toBe("none");

    const darkOnDark = resolveGlassMaterial({
      slider: 0,
      theme: "dark",
      reduceTransparency: false,
      kind: "menu",
      wallpaperLuminance: 0.1,
    });
    const darkOnBright = resolveGlassMaterial({
      slider: 0,
      theme: "dark",
      reduceTransparency: false,
      kind: "menu",
      wallpaperLuminance: 0.9,
    });
    expect(parseTintAlpha(darkOnBright.cssVars["--gg-glass-tint"])).toBeGreaterThan(
      parseTintAlpha(darkOnDark.cssVars["--gg-glass-tint"]) + 0.1,
    );
  });
});

describe("dock.tokens", () => {
  it("computes smooth bell-curve magnification bounded to 3 neighbors and max 128pt", () => {
    const step = 56 + DOCK_METRICS.capsuleGap;
    expect(computeDockMagnificationScale(0, 56, 96, false)).toBe(1);
    expect(computeDockMagnificationScale(null, 56, 96, true)).toBe(1);

    const center = computeDockMagnificationScale(0, 56, 96, true);
    const n1 = computeDockMagnificationScale(step, 56, 96, true);
    const n2 = computeDockMagnificationScale(step * 2, 56, 96, true);
    const n3 = computeDockMagnificationScale(step * 3, 56, 96, true);
    const far = computeDockMagnificationScale(step * 4, 56, 96, true);

    expect(center).toBeCloseTo(96 / 56, 2);
    expect(center).toBeGreaterThan(n1);
    expect(n1).toBeGreaterThan(n2);
    expect(n2).toBeGreaterThan(n3);
    expect(n3).toBeGreaterThan(1);
    expect(far).toBe(1);

    // Never scales past 128pt baseline ceiling even if requested higher.
    const clampedMax = computeDockMagnificationScale(0, 64, 180, true);
    expect(clampedMax).toBe(2);

    // Golden Gate arch lift: 0 at rest, 0.62 * delta when magnified.
    expect(computeDockMagnificationArchLift(64, 64)).toBe(0);
    expect(computeDockMagnificationArchLift(104, 64)).toBeCloseTo(24.8, 3);
  });

  it("distinguishes active running dot from lighter background-running dot", () => {
    expect(resolveDockIndicatorStyle("none", "dark")).toBeNull();
    const active = resolveDockIndicatorStyle("running", "dark");
    const bg = resolveDockIndicatorStyle("background", "dark");
    expect(active?.tooltipTag).toBeNull();
    expect(bg?.tooltipTag).toBe("Running in Background");
    expect(active?.background).not.toBe(bg?.background);
    expect(resolveDockCapsuleRadius(56)).toBeGreaterThanOrEqual(DOCK_METRICS.capsuleMinRadius);
  });
});

describe("menubar.tokens & motion.tokens", () => {
  it("adapts menu bar foreground ink to transparent wallpaper luminance", () => {
    const brightDay = resolveAdaptiveMenuBarTone(0.82, false, "dark");
    const darkNight = resolveAdaptiveMenuBarTone(0.14, false, "light");
    const opaqueBgLight = resolveAdaptiveMenuBarTone(0.1, true, "light");

    expect(brightDay.inkMode).toBe("dark-ink");
    expect(darkNight.inkMode).toBe("light-ink");
    expect(opaqueBgLight.inkMode).toBe("dark-ink");
  });

  it("applies hysteresis and supports unified vs split left/right menu bar zone tones", () => {
    const holdDark = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.49,
      showBackground: false,
      theme: "dark",
      previousInkMode: "dark-ink",
    });
    expect(holdDark.tone.inkMode).toBe("dark-ink");

    const switchToLight = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.46,
      showBackground: false,
      theme: "dark",
      previousInkMode: "dark-ink",
    });
    expect(switchToLight.tone.inkMode).toBe("light-ink");

    const holdLight = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.55,
      showBackground: false,
      theme: "light",
      previousInkMode: "light-ink",
    });
    expect(holdLight.tone.inkMode).toBe("light-ink");

    const switchToDark = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.56,
      showBackground: false,
      theme: "light",
      previousInkMode: "light-ink",
    });
    expect(switchToDark.tone.inkMode).toBe("dark-ink");

    const unified = resolveMenuBarZoneTones({
      overallLuminance: 0.52,
      leftLuminance: 0.48,
      rightLuminance: 0.58,
      showBackground: false,
      theme: "dark",
    });
    expect(unified.leftTone.inkMode).toBe(unified.rightTone.inkMode);

    const split = resolveMenuBarZoneTones({
      overallLuminance: 0.52,
      leftLuminance: 0.08,
      rightLuminance: 0.95,
      showBackground: false,
      theme: "dark",
    });
    expect(split.leftTone.inkMode).toBe("light-ink");
    expect(split.rightTone.inkMode).toBe("dark-ink");

    const bgUnified = resolveMenuBarZoneTones({
      overallLuminance: 0.52,
      leftLuminance: 0.08,
      rightLuminance: 0.95,
      showBackground: true,
      theme: "dark",
    });
    expect(bgUnified.leftTone.inkMode).toBe("light-ink");
    expect(bgUnified.rightTone.inkMode).toBe("light-ink");
  });

  it("renders a completely transparent menu bar by default and applies Liquid Glass when background is enabled", () => {
    const lightClearDarkWall = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.45,
      showBackground: false,
      theme: "light",
      liquidGlass: 0,
      reduceTransparency: false,
    });
    const darkClearBrightWall = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.72,
      showBackground: false,
      theme: "dark",
      liquidGlass: 0.5,
      reduceTransparency: false,
    });
    const lightBgClear = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.45,
      showBackground: true,
      theme: "light",
      liquidGlass: 0,
      reduceTransparency: false,
    });
    const darkBgClear = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.45,
      showBackground: true,
      theme: "dark",
      liquidGlass: 0,
      reduceTransparency: false,
    });
    const lightBgOpaque = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.45,
      showBackground: true,
      theme: "light",
      liquidGlass: 1,
      reduceTransparency: false,
    });
    const rtLight = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.08,
      showBackground: false,
      theme: "light",
      liquidGlass: 0.5,
      reduceTransparency: true,
    });
    const rtDark = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.92,
      showBackground: false,
      theme: "dark",
      liquidGlass: 0.5,
      reduceTransparency: true,
    });

    expect(lightClearDarkWall.mode).toBe("transparent");
    expect(lightClearDarkWall.tintAlpha).toBe(0);
    expect(lightClearDarkWall.backgroundColor).toBe("transparent");
    expect(lightClearDarkWall.backgroundImage).toBe("none");
    expect(lightClearDarkWall.borderBottom).toBe("none");
    expect(lightClearDarkWall.boxShadow).toBe("none");
    expect(lightClearDarkWall.backdropFilter).toBe("none");
    expect(lightClearDarkWall.tone.inkMode).toBe("light-ink");
    expect(lightClearDarkWall.tone.iconDropShadow).not.toBe("none");

    expect(darkClearBrightWall.mode).toBe("transparent");
    expect(darkClearBrightWall.tintAlpha).toBe(0);
    expect(darkClearBrightWall.tone.inkMode).toBe("dark-ink");

    expect(lightBgClear.mode).toBe("background");
    expect(darkBgClear.mode).toBe("background");
    expect(lightBgClear.backgroundColor).not.toBe(darkBgClear.backgroundColor);
    expect(lightBgOpaque.tintAlpha).toBeGreaterThan(lightBgClear.tintAlpha);
    expect(lightBgClear.tone.iconDropShadow).toBe("none");

    expect(rtLight.mode).toBe("solid");
    expect(rtLight.tone.inkMode).toBe("dark-ink");
    expect(rtLight.tone.iconDropShadow).toBe("none");
    expect(rtDark.mode).toBe("solid");
    expect(rtDark.tone.inkMode).toBe("light-ink");
    expect(rtDark.tone.iconDropShadow).toBe("none");
  });

  it("renders luminous Liquid Glass hover/active pills with specular shadows and falls back cleanly under Reduce Transparency", () => {
    const lightClear = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.78,
      showBackground: false,
      theme: "light",
      liquidGlass: 0,
      reduceTransparency: false,
    });
    const lightOpaque = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.78,
      showBackground: false,
      theme: "light",
      liquidGlass: 1,
      reduceTransparency: false,
    });
    const lightBg = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.2,
      showBackground: true,
      theme: "light",
      liquidGlass: 0.5,
      reduceTransparency: false,
    });
    const darkClear = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.22,
      showBackground: false,
      theme: "dark",
      liquidGlass: 0.5,
      reduceTransparency: false,
    });
    const rtLight = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.78,
      showBackground: false,
      theme: "light",
      liquidGlass: 0.5,
      reduceTransparency: true,
    });
    const rtDark = resolveMenuBarAppearance({
      wallpaperTopLuminance: 0.22,
      showBackground: false,
      theme: "dark",
      liquidGlass: 0.5,
      reduceTransparency: true,
    });

    // Transparent strip remains pure transparent while pills carry Liquid Glass highlights.
    expect(lightClear.tintAlpha).toBe(0);
    expect(lightClear.backgroundColor).toBe("transparent");
    expect(lightOpaque.tintAlpha).toBe(0);
    expect(lightOpaque.backgroundColor).toBe("transparent");

    for (const app of [lightClear, lightOpaque, lightBg, darkClear]) {
      expect(app.tone.hoverPillBg.startsWith("linear-gradient(180deg, rgba(255, 255, 255,")).toBe(true);
      expect(app.tone.activePillBg.startsWith("linear-gradient(180deg, rgba(255, 255, 255,")).toBe(true);
      expect(app.tone.hoverPillShadow).toContain("inset 0 0.5px 0 rgba(255, 255, 255,");
      expect(app.tone.activePillShadow).toContain("inset 0 0.5px 0 rgba(255, 255, 255,");
      expect(app.tone.pillBackdropFilter).toContain("blur(");
    }

    expect(lightClear.tone.hoverPillBg).not.toContain("rgba(15, 23, 42");
    expect(lightClear.tone.pillBackdropFilter).toContain("blur(8px)");
    expect(lightOpaque.tone.pillBackdropFilter).toContain("blur(12px)");
    expect(lightOpaque.tone.hoverPillBg).not.toBe(lightClear.tone.hoverPillBg);

    expect(rtLight.tone.hoverPillBg).toBe("rgba(15, 23, 42, 0.09)");
    expect(rtLight.tone.activePillBg).toBe("rgba(15, 23, 42, 0.16)");
    expect(rtLight.tone.hoverPillShadow).toBe("none");
    expect(rtLight.tone.activePillShadow).toBe("none");
    expect(rtLight.tone.pillBackdropFilter).toBe("none");

    expect(rtDark.tone.hoverPillBg).toBe("rgba(255, 255, 255, 0.14)");
    expect(rtDark.tone.activePillBg).toBe("rgba(255, 255, 255, 0.22)");
    expect(rtDark.tone.hoverPillShadow).toBe("none");
    expect(rtDark.tone.activePillShadow).toBe("none");
    expect(rtDark.tone.pillBackdropFilter).toBe("none");
  });

  it("formats macOS modifier glyphs from Windows shortcut specs", () => {
    expect(formatShortcutGlyphs({ ctrl: true, shift: true, key: "Z" })).toBe("⌃⇧Z");
    expect(formatShortcutGlyphs({ ctrl: true, alt: true, win: true, key: "P" })).toBe("⌃⌥⌘P");
  });

  it("collapses springs to short linear-out transition under reduceMotion", () => {
    expect(resolveTransition(MOTION_SPRINGS.popoverAppear, false)).toEqual(MOTION_SPRINGS.popoverAppear);
    expect(resolveTransition(MOTION_SPRINGS.popoverAppear, true)).toEqual({
      duration: 0.08,
      ease: "easeOut",
    });
  });
});

describe("squircle", () => {
  it("builds valid continuous-corner SVG paths and classifies icon plates", () => {
    const p = generateSquirclePath(56, 56, 12.6);
    expect(p.startsWith("M ")).toBe(true);
    expect(p.endsWith(" Z")).toBe(true);
    expect(p).not.toContain("NaN");
    expect(p).not.toContain("Infinity");

    expect(needsIconGlassPlate(true)).toBe(false);
    expect(needsIconGlassPlate(false)).toBe(true);
  });
});

describe("M4 matrix invariants (themes, slider extremes, reduce transparency/motion, DPI bounds)", () => {
  it("preserves monotonic glass curves across both themes and all surface kinds", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const kind of ["dock", "menu", "popover"] as const) {
        const min = resolveGlassMaterial({ slider: 0, theme, reduceTransparency: false, kind });
        const mid = resolveGlassMaterial({ slider: 0.5, theme, reduceTransparency: false, kind });
        const max = resolveGlassMaterial({ slider: 1, theme, reduceTransparency: false, kind });

        expect(min.refractionEnabled).toBe(true);
        expect(min.surfaceProps.blur!).toBeLessThan(mid.surfaceProps.blur!);
        expect(mid.surfaceProps.blur!).toBeLessThan(max.surfaceProps.blur!);
        expect(min.surfaceProps.backgroundOpacity!).toBeLessThan(max.surfaceProps.backgroundOpacity!);
        expect(min.cssVars["--gg-glass-tint"]).toBeTruthy();
        expect(min.cssVars["--gg-glass-rim-gradient"]).not.toBe("none");

        const solid = resolveGlassMaterial({ slider: 0, theme, reduceTransparency: true, kind });
        expect(solid.refractionEnabled).toBe(false);
        expect(solid.surfaceProps.refraction).toBe(false);
        expect(solid.surfaceProps.distortionScale).toBe(0);
        expect(solid.surfaceProps.opacity).toBe(1);
        expect(solid.cssVars["--gg-glass-rim-gradient"]).toBe("none");
      }
    }
  });

  it("caps Dock magnification <= 128pt and scales capsule radius monotonically across 32..80pt", () => {
    const radii = [32, 44, 56, 72, 80].map((size) => {
      const magScale = computeDockMagnificationScale(0, size, 128, true);
      expect(size * magScale).toBeLessThanOrEqual(128.001);
      return resolveDockCapsuleRadius(size);
    });
    for (let i = 1; i < radii.length; i += 1) {
      expect(radii[i]).toBeGreaterThanOrEqual(radii[i - 1]!);
    }
  });

  it("flattens all motion springs under Reduce Motion and keeps menu timing caps within spec", () => {
    for (const spec of Object.values(MOTION_SPRINGS)) {
      expect(resolveTransition(spec, true)).toEqual({ duration: 0.08, ease: "easeOut" });
    }
    expect(MOTION_TIMINGS.dockLaunchBounce.safetyTimeoutMs).toBeGreaterThanOrEqual(10000);
    expect(MOTION_TIMINGS.menu.openDurationSec).toBeLessThanOrEqual(0.12);
    expect(MOTION_TIMINGS.menu.closeFadeDurationSec).toBeLessThanOrEqual(0.12);
    expect(MOTION_TIMINGS.themeSwitch.durationSec).toBeGreaterThanOrEqual(0.28);
    expect(MOTION_TIMINGS.themeSwitch.durationSec).toBeLessThanOrEqual(0.5);
    expect(MOTION_TIMINGS.themeSwitch.reducedDurationSec).toBeLessThanOrEqual(0.08);

    // Jelly menu & popover springs must be underdamped (zeta in (0.42, 0.62)) and heavy (mass >= 1.08) for slow settle after overshoot.
    for (const spec of [MOTION_SPRINGS.menuJellyY, MOTION_SPRINGS.popoverAppear]) {
      expect(spec.mass).toBeGreaterThanOrEqual(1.08);
      const zeta = spec.damping / (2 * Math.sqrt(spec.stiffness * spec.mass));
      expect(zeta).toBeGreaterThan(0.42);
      expect(zeta).toBeLessThan(0.62);
    }

    const menuTrans = buildJellyOpenTransition("menu", false) as Record<string, unknown>;
    expect(menuTrans.scaleX).toEqual(MOTION_SPRINGS.menuJellyX);
    expect(menuTrans.scaleY).toEqual(MOTION_SPRINGS.menuJellyY);
    expect(buildJellyOpenTransition("popover", true)).toEqual({ duration: 0.08, ease: "easeOut" });

    const popCloseTrans = buildJellyCloseTransition("popover", false) as {
      scaleY: { duration: number };
      opacity: { duration: number };
    };
    expect(popCloseTrans.scaleY.duration).toBe(MOTION_TIMINGS.popover.exitDurationSec);
    expect(popCloseTrans.opacity.duration).toBe(MOTION_TIMINGS.popover.exitOpacityDurationSec);
    expect(buildJellyCloseTransition("menu", true)).toEqual({ duration: 0.08, ease: "easeOut" });

    const nativeActive = resolveJellyNativeOpenAnim("popover", {
      originXNorm: 0.88,
      originYNorm: 0,
      dpr: 1.5,
      reduceMotion: false,
    });
    expect(nativeActive.springEnabled).toBe(true);
    expect(nativeActive.initialScaleX).toBe(MOTION_TIMINGS.popover.initialScaleX);
    expect(nativeActive.initialScaleY).toBe(MOTION_TIMINGS.popover.initialScaleY);
    expect(nativeActive.initialOffsetYPx).toBeCloseTo(MOTION_TIMINGS.popover.initialY * 1.5, 4);

    const nativeReduced = resolveJellyNativeOpenAnim("menu", {
      originXNorm: 0.2,
      originYNorm: 0,
      dpr: 2,
      reduceMotion: true,
    });
    expect(nativeReduced.springEnabled).toBe(false);
    expect(nativeReduced.initialScaleX).toBe(1);
    expect(nativeReduced.initialScaleY).toBe(1);
    expect(nativeReduced.initialOffsetYPx).toBe(0);
    expect(nativeReduced.opacityDurationSec).toBe(0.08);

    const nativeCloseActive = resolveJellyNativeCloseAnim("popover", {
      originXNorm: 0.88,
      originYNorm: 0,
      dpr: 1.5,
      reduceMotion: false,
    });
    expect(nativeCloseActive.scaleEnabled).toBe(true);
    expect(nativeCloseActive.targetScaleX).toBe(MOTION_TIMINGS.popover.exitScaleX);
    expect(nativeCloseActive.targetScaleY).toBe(0.66);
    expect(nativeCloseActive.targetOffsetYPx).toBeCloseTo(-8 * 1.5, 4);
    expect(nativeCloseActive.durationSec).toBe(MOTION_TIMINGS.popover.exitDurationSec);

    const nativeCloseReduced = resolveJellyNativeCloseAnim("menu", {
      originXNorm: 0.2,
      originYNorm: 0,
      dpr: 2,
      reduceMotion: true,
    });
    expect(nativeCloseReduced.scaleEnabled).toBe(false);
    expect(nativeCloseReduced.targetScaleX).toBe(1);
    expect(nativeCloseReduced.targetScaleY).toBe(1);
    expect(nativeCloseReduced.targetOffsetYPx).toBe(0);
    expect(nativeCloseReduced.durationSec).toBe(0.08);
    expect(nativeCloseReduced.opacityDurationSec).toBe(0.08);
  });
});
