import type { Transition } from "motion/react";

export interface SpringSpec {
  type: "spring";
  stiffness: number;
  damping: number;
  mass: number;
}

export type CubicBezier = readonly [number, number, number, number];

export interface PopoverOpenAnimParams {
  springEnabled: boolean;
  originXNorm: number;
  originYNorm: number;
  initialScaleX: number;
  initialScaleY: number;
  initialOffsetYPx: number;
  stiffnessX: number;
  dampingX: number;
  massX: number;
  stiffnessY: number;
  dampingY: number;
  massY: number;
  opacityDurationSec: number;
}

export interface PopoverCloseAnimParams {
  scaleEnabled: boolean;
  originXNorm: number;
  originYNorm: number;
  targetScaleX: number;
  targetScaleY: number;
  targetOffsetYPx: number;
  durationSec: number;
  opacityDurationSec: number;
}

// BASELINE: frame-compare against /reference 60fps clips in M4 (see docs/fidelity.md).
export const MOTION_SPRINGS = {
  dockMagnify: { type: "spring", stiffness: 520, damping: 41, mass: 0.8 } satisfies SpringSpec,
  dockNeighborSpread: { type: "spring", stiffness: 390, damping: 30, mass: 0.75 } satisfies SpringSpec,
  dockDragGap: { type: "spring", stiffness: 410, damping: 36, mass: 0.8 } satisfies SpringSpec,
  dockDragReorder: { type: "spring", stiffness: 460, damping: 38, mass: 0.8 } satisfies SpringSpec,
  dockCapsuleResize: { type: "spring", stiffness: 390, damping: 35, mass: 0.8 } satisfies SpringSpec,
  autoHideSlide: { type: "spring", stiffness: 340, damping: 32, mass: 0.9 } satisfies SpringSpec,
  popoverAppear: { type: "spring", stiffness: 240, damping: 16.2, mass: 1.25 } satisfies SpringSpec,
  popoverJellyX: { type: "spring", stiffness: 275, damping: 18.8, mass: 1.15 } satisfies SpringSpec,
  menuJellyX: { type: "spring", stiffness: 320, damping: 20.5, mass: 1.08 } satisfies SpringSpec,
  menuJellyY: { type: "spring", stiffness: 280, damping: 17.8, mass: 1.15 } satisfies SpringSpec,
  submenuAppear: { type: "spring", stiffness: 310, damping: 19.2, mass: 1.08 } satisfies SpringSpec,
  sliderThumb: { type: "spring", stiffness: 520, damping: 36, mass: 0.6 } satisfies SpringSpec,
} as const;

export const MOTION_TIMINGS = {
  easings: {
    macEaseOut: [0.22, 1, 0.36, 1] satisfies CubicBezier,
    macStandard: [0.32, 0.72, 0, 1] satisfies CubicBezier,
    jellyClose: [0.36, 0.02, 0.24, 1] satisfies CubicBezier,
    jellyCloseOpacity: [0.4, 0, 0.75, 1] satisfies CubicBezier,
    linear: [0, 0, 1, 1] satisfies CubicBezier,
  },
  dockMagnification: {
    pointerSmoothTauSec: 0.012,
  },
  dockHoverLabel: {
    enterSec: 0.08,
    exitSec: 0.11,
  },
  dockLaunchBounce: {
    hopHeightPx: 18,
    hopDurationMs: 680,
    pauseBetweenHopsMs: 240,
    decayDamping: 0.72,
    safetyTimeoutMs: 12000,
  },
  dockAttentionBounce: {
    hopHeightPx: 14,
    hopDurationMs: 620,
    pauseBetweenHopsMs: 220,
    count: 2,
  },
  dockRemovePoof: {
    durationMs: 360,
    particleCount: 6,
  },
  dockDrag: {
    startThresholdPx: 5,
    railCrossDeadzonePx: 18,
    railCrossDamping: 0.14,
    railLiftPx: 3,
    railScale: 1.04,
    liftedScale: 1.08,
    reorderHysteresisRatio: 0.08,
    slotExitDurationMs: 180,
  },
  dockAutoHide: {
    revealDelayMs: 120,
    hideDelayMs: 220,
  },
  menu: {
    openDurationSec: 0.11,
    closeFadeDurationSec: 0.09,
    initialScaleX: 0.84,
    initialScaleY: 0.74,
    initialY: -6,
    closeDurationSec: 0.21,
    closeOpacityDurationSec: 0.18,
    closeScaleX: 0.84,
    closeScaleY: 0.72,
    closeY: -7,
    submenuInitialScaleX: 0.88,
    submenuInitialScaleY: 0.9,
    submenuOffsetX: 6,
    blinkStepMs: 42,
    blinkCount: 2,
    submenuOpenDelayMs: 180,
    submenuDiagonalGraceMs: 260,
  },
  popover: {
    initialScale: 0.8,
    initialScaleX: 0.8,
    initialScaleY: 0.72,
    initialY: -6,
    opacityDurationSec: 0.13,
    exitDurationSec: 0.22,
    exitOpacityDurationSec: 0.19,
    exitScaleX: 0.8,
    exitScaleY: 0.66,
    exitY: -8,
  },
  glassSliderChange: {
    durationSec: 0.16,
  },
  themeSwitch: {
    durationSec: 0.36,
    reducedDurationSec: 0.04,
    easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
} as const;

export function resolveTransition(springOrTiming: SpringSpec, reduceMotion: boolean): Transition {
  if (reduceMotion) {
    return { duration: 0.08, ease: "easeOut" };
  }
  return springOrTiming;
}

export function buildJellyOpenTransition(
  preset: "menu" | "popover" | "submenu",
  reduceMotion: boolean
): Transition {
  if (reduceMotion) {
    return { duration: 0.08, ease: "easeOut" };
  }
  if (preset === "submenu") {
    return {
      ...MOTION_SPRINGS.submenuAppear,
      opacity: {
        duration: MOTION_TIMINGS.menu.openDurationSec,
        ease: MOTION_TIMINGS.easings.macEaseOut,
      },
    };
  }
  if (preset === "menu") {
    return {
      scaleX: MOTION_SPRINGS.menuJellyX,
      scaleY: MOTION_SPRINGS.menuJellyY,
      x: MOTION_SPRINGS.menuJellyX,
      y: MOTION_SPRINGS.menuJellyY,
      opacity: {
        duration: MOTION_TIMINGS.menu.openDurationSec,
        ease: MOTION_TIMINGS.easings.macEaseOut,
      },
    };
  }
  return {
    scaleX: MOTION_SPRINGS.popoverJellyX,
    scaleY: MOTION_SPRINGS.popoverAppear,
    y: MOTION_SPRINGS.popoverAppear,
    opacity: {
      duration: MOTION_TIMINGS.popover.opacityDurationSec,
      ease: MOTION_TIMINGS.easings.macEaseOut,
    },
  };
}

export function resolveJellyNativeOpenAnim(
  preset: "menu" | "popover",
  opts: {
    originXNorm: number;
    originYNorm: number;
    dpr: number;
    reduceMotion: boolean;
  }
): PopoverOpenAnimParams {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
  const dpr = Math.max(1, Number.isFinite(opts.dpr) ? opts.dpr : 1);
  const isMenu = preset === "menu";
  const sx = isMenu ? MOTION_SPRINGS.menuJellyX : MOTION_SPRINGS.popoverJellyX;
  const sy = isMenu ? MOTION_SPRINGS.menuJellyY : MOTION_SPRINGS.popoverAppear;

  if (opts.reduceMotion) {
    return {
      springEnabled: false,
      originXNorm: clamp01(opts.originXNorm),
      originYNorm: clamp01(opts.originYNorm),
      initialScaleX: 1,
      initialScaleY: 1,
      initialOffsetYPx: 0,
      stiffnessX: sx.stiffness,
      dampingX: sx.damping,
      massX: sx.mass,
      stiffnessY: sy.stiffness,
      dampingY: sy.damping,
      massY: sy.mass,
      opacityDurationSec: 0.08,
    };
  }

  return {
    springEnabled: true,
    originXNorm: clamp01(opts.originXNorm),
    originYNorm: clamp01(opts.originYNorm),
    initialScaleX: isMenu ? MOTION_TIMINGS.menu.initialScaleX : MOTION_TIMINGS.popover.initialScaleX,
    initialScaleY: isMenu ? MOTION_TIMINGS.menu.initialScaleY : MOTION_TIMINGS.popover.initialScaleY,
    initialOffsetYPx:
      (isMenu ? MOTION_TIMINGS.menu.initialY : MOTION_TIMINGS.popover.initialY) * dpr,
    stiffnessX: sx.stiffness,
    dampingX: sx.damping,
    massX: sx.mass,
    stiffnessY: sy.stiffness,
    dampingY: sy.damping,
    massY: sy.mass,
    opacityDurationSec: isMenu
      ? MOTION_TIMINGS.menu.openDurationSec
      : MOTION_TIMINGS.popover.opacityDurationSec,
  };
}

export function buildJellyCloseTransition(
  preset: "menu" | "popover" | "submenu",
  reduceMotion: boolean
): Transition {
  if (reduceMotion) {
    return { duration: 0.08, ease: "easeOut" };
  }
  const duration =
    preset === "popover" ? MOTION_TIMINGS.popover.exitDurationSec : MOTION_TIMINGS.menu.closeDurationSec;
  const opacityDuration =
    preset === "popover"
      ? MOTION_TIMINGS.popover.exitOpacityDurationSec
      : MOTION_TIMINGS.menu.closeOpacityDurationSec;
  const transformEase = { duration, ease: MOTION_TIMINGS.easings.jellyClose };
  return {
    scaleX: transformEase,
    scaleY: transformEase,
    x: transformEase,
    y: transformEase,
    opacity: { duration: opacityDuration, ease: MOTION_TIMINGS.easings.jellyCloseOpacity },
  };
}

export function resolveJellyNativeCloseAnim(
  preset: "menu" | "popover",
  opts: {
    originXNorm: number;
    originYNorm: number;
    dpr: number;
    reduceMotion: boolean;
  }
): PopoverCloseAnimParams {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
  const dpr = Math.max(1, Number.isFinite(opts.dpr) ? opts.dpr : 1);
  if (opts.reduceMotion) {
    return {
      scaleEnabled: false,
      originXNorm: clamp01(opts.originXNorm),
      originYNorm: clamp01(opts.originYNorm),
      targetScaleX: 1,
      targetScaleY: 1,
      targetOffsetYPx: 0,
      durationSec: 0.08,
      opacityDurationSec: 0.08,
    };
  }
  const isMenu = preset === "menu";
  return {
    scaleEnabled: true,
    originXNorm: clamp01(opts.originXNorm),
    originYNorm: clamp01(opts.originYNorm),
    targetScaleX: isMenu ? MOTION_TIMINGS.menu.closeScaleX : MOTION_TIMINGS.popover.exitScaleX,
    targetScaleY: isMenu ? MOTION_TIMINGS.menu.closeScaleY : MOTION_TIMINGS.popover.exitScaleY,
    targetOffsetYPx: (isMenu ? MOTION_TIMINGS.menu.closeY : MOTION_TIMINGS.popover.exitY) * dpr,
    durationSec: isMenu
      ? MOTION_TIMINGS.menu.closeDurationSec
      : MOTION_TIMINGS.popover.exitDurationSec,
    opacityDurationSec: isMenu
      ? MOTION_TIMINGS.menu.closeOpacityDurationSec
      : MOTION_TIMINGS.popover.exitOpacityDurationSec,
  };
}
