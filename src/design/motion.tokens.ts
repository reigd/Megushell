import type { Transition } from "motion/react";

export interface SpringSpec {
  type: "spring";
  stiffness: number;
  damping: number;
  mass: number;
}

export type CubicBezier = readonly [number, number, number, number];

// BASELINE: frame-compare against /reference 60fps clips in M4 (see docs/fidelity.md).
export const MOTION_SPRINGS = {
  dockMagnify: { type: "spring", stiffness: 520, damping: 41, mass: 0.8 } satisfies SpringSpec,
  dockNeighborSpread: { type: "spring", stiffness: 390, damping: 30, mass: 0.75 } satisfies SpringSpec,
  dockDragGap: { type: "spring", stiffness: 410, damping: 36, mass: 0.8 } satisfies SpringSpec,
  dockDragReorder: { type: "spring", stiffness: 460, damping: 38, mass: 0.8 } satisfies SpringSpec,
  dockCapsuleResize: { type: "spring", stiffness: 390, damping: 35, mass: 0.8 } satisfies SpringSpec,
  autoHideSlide: { type: "spring", stiffness: 340, damping: 32, mass: 0.9 } satisfies SpringSpec,
  popoverAppear: { type: "spring", stiffness: 430, damping: 30, mass: 0.8 } satisfies SpringSpec,
  sliderThumb: { type: "spring", stiffness: 520, damping: 36, mass: 0.6 } satisfies SpringSpec,
} as const;

export const MOTION_TIMINGS = {
  easings: {
    macEaseOut: [0.22, 1, 0.36, 1] satisfies CubicBezier,
    macStandard: [0.32, 0.72, 0, 1] satisfies CubicBezier,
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
    openDurationSec: 0.06,
    closeFadeDurationSec: 0.09,
    blinkStepMs: 42,
    blinkCount: 2,
    submenuOpenDelayMs: 180,
    submenuDiagonalGraceMs: 260,
  },
  popover: {
    initialScale: 0.94,
    exitDurationSec: 0.11,
  },
  glassSliderChange: {
    durationSec: 0.16,
  },
  themeSwitch: {
    durationSec: 0.22,
  },
} as const;

export function resolveTransition(springOrTiming: SpringSpec, reduceMotion: boolean): Transition {
  if (reduceMotion) {
    return { duration: 0.08, ease: "easeOut" };
  }
  return springOrTiming;
}
