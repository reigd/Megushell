// BASELINE: geometry values to be measured 1:1 against /reference captures once provided.
export const DOCK_METRICS = {
  iconSizeDefault: 56,
  iconSizeBaselineTarget: 64,
  iconSizeMin: 16,
  iconSizeMax: 128,
  magnifiedSizeDefault: 104,
  magnifiedSizeMax: 128,
  capsulePaddingX: 11,
  capsulePaddingY: 8,
  capsuleGap: 8,
  capsuleBottomGap: 8,
  capsuleMinRadius: 16,
  capsuleMaxRadius: 34,
  capsuleRadiusRatio: 0.38,
  iconCornerRatio: 0.225,
  separatorWidth: 1,
  separatorMarginX: 4,
  separatorHeightRatio: 0.64,
  indicatorSize: 4,
  indicatorOffsetY: 3,
  indicatorMaxHeight: 7,
  hoverLabelOffsetY: 12,
  hoverLabelPaddingX: 10,
  hoverLabelPaddingY: 4,
  hoverLabelRadius: 8,
  hoverLabelFontSize: 12,
  magnificationNeighborCount: 3,
  magnificationSigmaMultiplier: 1.02,
  magnificationArchLiftRatio: 0.62,
} as const;

export type DockPosition = "bottom" | "left" | "right";
export type DockMinimizeEffect = "scale" | "genie";
export type DockIndicatorState = "none" | "running" | "background";

export interface DockIndicatorStyle {
  sizePx: number;
  background: string;
  opacity: number;
  tooltipTag: string | null;
}

export function resolveDockCapsuleRadius(iconSize: number): number {
  const raw = Math.round(iconSize * DOCK_METRICS.capsuleRadiusRatio + DOCK_METRICS.capsulePaddingY * 0.5);
  return Math.max(DOCK_METRICS.capsuleMinRadius, Math.min(DOCK_METRICS.capsuleMaxRadius, raw));
}

export function resolveIconSquircleRadius(iconSize: number): number {
  return Math.round(iconSize * DOCK_METRICS.iconCornerRatio * 10) / 10;
}

/**
 * Computes smooth bell-curve magnification scale (baseline ~3 neighbors per side).
 */
export function computeDockMagnificationScale(
  distancePx: number | null,
  baseIconSize: number,
  maxMagnifiedSize: number,
  enabled: boolean
): number {
  if (!enabled || distancePx === null) return 1;
  const safeBase = Math.max(DOCK_METRICS.iconSizeMin, baseIconSize);
  const targetMax = Math.max(safeBase, Math.min(DOCK_METRICS.iconSizeMax, maxMagnifiedSize));
  const maxScale = targetMax / safeBase;
  if (maxScale <= 1) return 1;

  const stepPx = safeBase + DOCK_METRICS.capsuleGap;
  const maxReachPx = stepPx * (DOCK_METRICS.magnificationNeighborCount + 0.5);
  const absDist = Math.abs(distancePx);
  if (absDist >= maxReachPx) return 1;

  const sigma = stepPx * DOCK_METRICS.magnificationSigmaMultiplier;
  const gaussian = Math.exp(-(absDist * absDist) / (2 * sigma * sigma));
  const edgeFade = 1 - Math.pow(absDist / maxReachPx, 4);
  const scale = 1 + (maxScale - 1) * Math.max(0, gaussian * edgeFade);
  return Math.min(maxScale, Math.round(scale * 100000) / 100000);
}

/**
 * Computes Golden Gate concave arch lift (in px) applied perpendicular to the Dock edge
 * as an icon magnifies above `baseIconSize`.
 */
export function computeDockMagnificationArchLift(
  currentSize: number,
  baseIconSize: number
): number {
  return Math.max(0, currentSize - baseIconSize) * DOCK_METRICS.magnificationArchLiftRatio;
}

export function resolveDockIndicatorStyle(
  state: DockIndicatorState,
  theme: "light" | "dark"
): DockIndicatorStyle | null {
  if (state === "none") return null;
  if (state === "background") {
    return {
      sizePx: DOCK_METRICS.indicatorSize,
      background: theme === "light" ? "rgba(72, 80, 96, 0.54)" : "rgba(182, 190, 204, 0.52)",
      opacity: 0.9,
      tooltipTag: "Running in Background",
    };
  }
  return {
    sizePx: DOCK_METRICS.indicatorSize,
    background: theme === "light" ? "rgba(18, 20, 24, 0.82)" : "rgba(255, 255, 255, 0.9)",
    opacity: 1,
    tooltipTag: null,
  };
}
