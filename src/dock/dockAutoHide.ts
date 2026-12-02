import type { DockPosition, MonitorSnapshot } from "../shared/ipc/types";

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type DockMonitorBounds = Pick<MonitorSnapshot, "left" | "top" | "right" | "bottom" | "dpiX">;

/**
 * Parses 2D/3D CSS `transform` matrix strings into translation offsets `(tx, ty)`.
 */
export function parseCssTransformTranslate(transform: string): { tx: number; ty: number } {
  const trimmed = transform.trim();
  if (!trimmed || trimmed === "none") {
    return { tx: 0, ty: 0 };
  }

  const m3d = trimmed.match(/^matrix3d\(([^)]+)\)$/i);
  if (m3d?.[1]) {
    const nums = m3d[1].split(",").map((s) => Number(s.trim()));
    if (nums.length === 16 && Number.isFinite(nums[12]) && Number.isFinite(nums[13])) {
      return { tx: nums[12]!, ty: nums[13]! };
    }
    return { tx: 0, ty: 0 };
  }

  const m2d = trimmed.match(/^matrix\(([^)]+)\)$/i);
  if (m2d?.[1]) {
    const nums = m2d[1].split(",").map((s) => Number(s.trim()));
    if (nums.length === 6 && Number.isFinite(nums[4]) && Number.isFinite(nums[5])) {
      return { tx: nums[4]!, ty: nums[5]! };
    }
  }

  return { tx: 0, ty: 0 };
}

/**
 * Strips the anchor slide-out translation so measured capsule bounds reflect its resting visible position.
 */
export function stripAnchorSlideTransform(
  rect: ViewportRect,
  computedTransform: string,
  position: DockPosition
): ViewportRect {
  const { tx, ty } = parseCssTransformTranslate(computedTransform);
  if (position === "bottom") {
    return { ...rect, top: rect.top - ty };
  }
  return { ...rect, left: rect.left - tx };
}

/**
 * Clips a viewport rect to `[0..viewportW, 0..viewportH]` and returns null when too small to render blur.
 */
export function clampRectToViewport(
  rect: ViewportRect,
  viewportW: number,
  viewportH: number
): ViewportRect | null {
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(viewportW, rect.left + rect.width);
  const bottom = Math.min(viewportH, rect.top + rect.height);
  const width = right - left;
  const height = bottom - top;
  if (width < 8 || height < 8) {
    return null;
  }
  return { left, top, width, height };
}

/**
 * Returns true when the cursor is resting on the trigger edge strip of `monitor` for the Dock's edge.
 */
export function isCursorAtDockTriggerEdge(
  cursor: { screenX: number; screenY: number },
  monitor: DockMonitorBounds,
  position: DockPosition
): boolean {
  const scale = Math.max(1, (monitor.dpiX || 96) / 96);
  const edgePx = Math.max(2, Math.round(3 * scale));

  if (position === "bottom") {
    return (
      cursor.screenX >= monitor.left &&
      cursor.screenX < monitor.right &&
      cursor.screenY >= monitor.bottom - edgePx &&
      cursor.screenY <= monitor.bottom
    );
  }
  if (position === "left") {
    return (
      cursor.screenY >= monitor.top &&
      cursor.screenY < monitor.bottom &&
      cursor.screenX >= monitor.left &&
      cursor.screenX <= monitor.left + edgePx
    );
  }
  return (
    cursor.screenY >= monitor.top &&
    cursor.screenY < monitor.bottom &&
    cursor.screenX >= monitor.right - edgePx &&
    cursor.screenX <= monitor.right
  );
}

/**
 * Builds the exact screen-space keep-open hit box covering the Dock capsule, any inward magnification headroom,
 * and the narrow gap between the capsule and its screen edge (without extending along empty sides).
 */
export function buildDockKeepOpenScreenRect(
  capsuleScreenRect: ScreenRect,
  monitor: DockMonitorBounds,
  position: DockPosition,
  magHeadroomPx: number
): ScreenRect {
  const scale = Math.max(1, (monitor.dpiX || 96) / 96);
  const sidePad = Math.round(6 * scale);
  const inwardPad = Math.max(Math.round(4 * scale), Math.round(magHeadroomPx));

  if (position === "bottom") {
    return {
      left: capsuleScreenRect.left - sidePad,
      right: capsuleScreenRect.right + sidePad,
      top: capsuleScreenRect.top - inwardPad,
      bottom: monitor.bottom,
    };
  }
  if (position === "left") {
    return {
      left: monitor.left,
      right: capsuleScreenRect.right + inwardPad,
      top: capsuleScreenRect.top - sidePad,
      bottom: capsuleScreenRect.bottom + sidePad,
    };
  }
  return {
    left: capsuleScreenRect.left - inwardPad,
    right: monitor.right,
    top: capsuleScreenRect.top - sidePad,
    bottom: capsuleScreenRect.bottom + sidePad,
  };
}

/**
 * Evaluates whether the cursor triggers or sustains Dock reveal in auto-hide / fullscreen-hidden modes.
 */
export function evaluateDockEdgeHover(params: {
  cursor: { screenX: number; screenY: number };
  monitor: DockMonitorBounds;
  position: DockPosition;
  dockKeepOpenRect: ScreenRect | null;
  isInteracting: boolean;
}): { atTriggerEdge: boolean; touchingDock: boolean; shouldStayRevealed: boolean } {
  const { cursor, monitor, position, dockKeepOpenRect, isInteracting } = params;
  const atTriggerEdge = isCursorAtDockTriggerEdge(cursor, monitor, position);
  const touchingDock =
    dockKeepOpenRect !== null &&
    cursor.screenX >= dockKeepOpenRect.left &&
    cursor.screenX <= dockKeepOpenRect.right &&
    cursor.screenY >= dockKeepOpenRect.top &&
    cursor.screenY <= dockKeepOpenRect.bottom;

  return {
    atTriggerEdge,
    touchingDock,
    shouldStayRevealed: isInteracting || atTriggerEdge || touchingDock,
  };
}

/**
 * Single source of truth for whether the Dock capsule should currently be slid off-screen.
 */
export function resolveDockHiddenState(params: {
  autoHide: boolean;
  isFullscreenHidden: boolean;
  isD3dExclusive: boolean;
  gameOverlayReveal?: boolean;
  edgeRevealActive?: boolean;
  autoHideVisible: boolean;
  isDragging: boolean;
  hasActiveMenu: boolean;
  embedded: boolean;
}): boolean {
  const {
    autoHide,
    isFullscreenHidden,
    isD3dExclusive,
    gameOverlayReveal,
    edgeRevealActive,
    autoHideVisible,
    isDragging,
    hasActiveMenu,
    embedded,
  } = params;

  if (gameOverlayReveal) {
    return false;
  }
  if (isFullscreenHidden && isD3dExclusive) {
    return true;
  }
  const hiddenMode = autoHide || isFullscreenHidden;
  if (!hiddenMode) {
    return false;
  }
  if (isDragging || hasActiveMenu) {
    return false;
  }
  if (!embedded && typeof edgeRevealActive === "boolean") {
    return !edgeRevealActive;
  }
  return !autoHideVisible && !edgeRevealActive;
}
