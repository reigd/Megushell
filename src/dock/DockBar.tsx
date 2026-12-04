import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "motion/react";
import {
  DOCK_METRICS,
  computeDockMagnificationArchLift,
  computeDockMagnificationScale,
  resolveDockCapsuleRadius,
  resolveDockIndicatorStyle,
} from "../design/dock.tokens";
import type { ResolvedTheme } from "../design/glass.tokens";
import { MOTION_SPRINGS, MOTION_TIMINGS } from "../design/motion.tokens";
import { useI18n } from "../shared/i18n";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  DockContextMenuPayload,
  DockMenuActionEvent,
  DockPosition,
  DockSettingsState,
  DockWindowBounds,
  MonitorSnapshot,
  RegionRect,
  ResolvedDropApp,
} from "../shared/ipc/types";
import { LiquidGlassSurface } from "../shared/ui/LiquidGlassSurface";
import {
  clampRectToViewport,
  resolveDockHiddenState,
  stripAnchorSlideTransform,
} from "./dockAutoHide";
import { DockContextMenu } from "./DockContextMenu";
import {
  TRASH_SLOT_ID,
  canonicalAppKey,
  computeDockClickThroughRects,
  computeDockDragShifts,
  computeDockMagnificationShifts,
  computeDockRestCenters,
  computeDragTargetPinnedIndex,
  computeDragVisualCrossOffset,
  computeExternalPinGapCenter,
  isDragClearOfDock,
  isLikelyPinnableAppPath,
  matchesExactPinRecord,
  resolveDockMagnificationFocusOffset,
  resolveHoveredDockSlot,
  type DockTransformLayout,
} from "./dockLayout";
import { DockPoofBurstLayer } from "./DockPoofBurst";
import { DockSlotIcon } from "./DockSlotIcon";
import type { DockRenderEntry, DockSlotItem, PoofParticleBurst } from "./dockTypes";

export interface DockBarProps {
  entries: DockRenderEntry[];
  settings: DockSettingsState;
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  wallpaperLuminance?: number;
  launchingSlotIds: ReadonlySet<string>;
  flashingSlotIds: ReadonlySet<string>;
  poofs: readonly PoofParticleBurst[];
  isFullscreenHidden: boolean;
  isD3dExclusive: boolean;
  gameOverlayReveal?: boolean;
  edgeRevealActive?: boolean;
  activeMenu: DockContextMenuPayload | null;
  onDismissMenu: () => void;
  onClickSlot: (item: DockSlotItem) => void;
  onOpenContextMenu: (item: DockSlotItem, anchorX: number, anchorY: number) => void;
  onMenuAction: (action: DockMenuActionEvent) => void;
  onDropFiles: (item: DockSlotItem, paths: string[]) => void;
  onReorderPinned: (sourceSlotId: string, targetPinnedIndex: number) => void;
  onPinExternalApps?: (apps: ResolvedDropApp[], targetPinnedIndex: number) => void;
  onRemovePinned: (
    item: DockSlotItem,
    poofX: number,
    poofY: number,
    skipLocalPoof?: boolean
  ) => void;
  onClickThroughRectsChange?: (rects: RegionRect[]) => void;
  onGlassCapsuleRectChange?: (rect: RegionRect | null) => void;
  onDockRestRectChange?: (rect: RegionRect | null, pointerInsideDock: boolean) => void;
  onDraggingChange?: (dragging: boolean) => void;
  windowBounds?: DockWindowBounds | null;
  monitorBounds?: Pick<MonitorSnapshot, "left" | "top" | "right" | "bottom"> | null;
  embedded?: boolean;
}

interface SlotMotionState {
  size: number;
  velocity: number;
  lift: number;
  rise: number;
  launchVel: number;
  gravity: number;
  hopping: boolean;
  nextHopAt: number;
  wasFlashing: boolean;
  flashHopsRemaining: number;
  layoutShift: number;
  layoutShiftVel: number;
  crossOffset: number;
  crossOffsetVel: number;
  extraScale: number;
  extraScaleVel: number;
  opacity: number;
}

export interface AttentionBounceQueueState {
  wasFlashing: boolean;
  flashHopsRemaining: number;
  hopping: boolean;
  nextHopAt: number;
}

/**
 * Queues a finite macOS-style attention hop burst on flash rising edge and clears it when dismissed.
 */
export function syncAttentionBounceQueue(
  state: AttentionBounceQueueState,
  isFlashingNow: boolean,
  nowMs: number,
  count: number
): void {
  if (isFlashingNow && !state.wasFlashing) {
    state.flashHopsRemaining = Math.max(0, Math.floor(count));
    if (!state.hopping) {
      state.nextHopAt = nowMs;
    }
  } else if (!isFlashingNow) {
    state.flashHopsRemaining = 0;
  }
  state.wasFlashing = isFlashingNow;
}

function createSlotMotionState(baseSize: number): SlotMotionState {
  return {
    size: baseSize,
    velocity: 0,
    lift: 0,
    rise: 0,
    launchVel: 0,
    gravity: 0,
    hopping: false,
    nextHopAt: 0,
    wasFlashing: false,
    flashHopsRemaining: 0,
    layoutShift: 0,
    layoutShiftVel: 0,
    crossOffset: 0,
    crossOffsetVel: 0,
    extraScale: 1,
    extraScaleVel: 0,
    opacity: 1,
  };
}

interface SpringScalar {
  value: number;
  vel: number;
}

interface ActiveDragState {
  pointerId: number;
  sourceSlotId: string;
  sourceItem: DockSlotItem;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  grabMainOffset: number;
  grabCrossOffset: number;
  active: boolean;
  targetPinnedIndex: number;
  overPinnedZone: boolean;
  clearOfDock: boolean;
}

interface DiscreteDragUiState {
  sourceSlotId: string;
  clearOfDock: boolean;
  removePillBelow?: boolean;
}

interface ExternalDragState {
  generation: number;
  active: boolean;
  phase: "checking" | "app-pin" | "file-open";
  paths: string[];
  inspectPromise: Promise<ResolvedDropApp[]> | null;
  inspectionResolved: boolean;
  resolvedNewApps: ResolvedDropApp[];
  hasAnyPinnableApp: boolean;
  pointerX: number;
  pointerY: number;
  overPinZone: boolean;
  targetPinnedIndex: number;
}

interface PendingDropSettle {
  matchKey: string | null;
  appKey: string;
  visualCenterOffset: number;
  visualCrossOffset: number;
  visualScale: number;
}

interface ExitingGhost {
  key: string;
  item: DockSlotItem;
  centerOffset: number;
}

interface LayoutSnapshot {
  entrySig: string;
  baseSize: number;
  visualLayoutSpan: number;
  visualItemCenters: Map<string, number>;
  visualItemCentersByAppKey: Map<string, number>;
  visualSepCenters: Map<string, number>;
  itemsById: Map<string, DockSlotItem>;
}

function stepSpring(
  val: number,
  vel: number,
  target: number,
  k: number,
  c: number,
  h: number,
  steps: number,
  eps: number
): [number, number, boolean] {
  let v = val;
  let w = vel;
  for (let s = 0; s < steps; s += 1) {
    w = (w + h * k * (target - v)) / (1 + h * c + h * h * k);
    v += w * h;
  }
  if (Math.abs(w) < eps && Math.abs(target - v) < eps) {
    return [target, 0, false];
  }
  return [v, w, true];
}

function toCrossLift(dx: number, dy: number, position: DockPosition): number {
  if (position === "bottom") return -dy;
  if (position === "left") return dx;
  return -dx;
}

function entryKey(entry: DockRenderEntry): string {
  return entry.type === "separator" ? `sep:${entry.id}` : `item:${entry.item.slotId}`;
}

function computeSlotScreenCenter(params: {
  capRect: { left: number; top: number; width: number; height: number };
  position: DockPosition;
  baseSize: number;
  mainCenterOffset: number;
  totalCrossLift: number;
  tileSpan: number;
  windowBounds: DockWindowBounds;
  dpr: number;
}): { screenX: number; screenY: number } {
  const {
    capRect,
    position,
    baseSize,
    mainCenterOffset,
    totalCrossLift,
    tileSpan,
    windowBounds,
    dpr,
  } = params;
  const capCenterMain =
    position === "bottom"
      ? capRect.left + capRect.width * 0.5
      : capRect.top + capRect.height * 0.5;
  const centerMainCss = capCenterMain + mainCenterOffset;
  let centerCssX = 0;
  let centerCssY = 0;
  if (position === "bottom") {
    const tileRestBottom = capRect.top + DOCK_METRICS.capsulePaddingY + baseSize;
    centerCssX = centerMainCss;
    centerCssY = tileRestBottom - totalCrossLift - tileSpan * 0.5;
  } else if (position === "left") {
    const tileRestLeft = capRect.left + 11;
    centerCssX = tileRestLeft + totalCrossLift + tileSpan * 0.5;
    centerCssY = centerMainCss;
  } else {
    const tileRestRight = capRect.left + capRect.width - 11;
    centerCssX = tileRestRight - totalCrossLift - tileSpan * 0.5;
    centerCssY = centerMainCss;
  }
  return {
    screenX: Math.round(windowBounds.left + centerCssX * dpr),
    screenY: Math.round(windowBounds.top + centerCssY * dpr),
  };
}

export function DockBar({
  entries,
  settings,
  slider,
  theme,
  reduceTransparency,
  reduceMotion,
  wallpaperLuminance,
  launchingSlotIds,
  flashingSlotIds,
  poofs,
  isFullscreenHidden,
  isD3dExclusive,
  gameOverlayReveal = false,
  edgeRevealActive = false,
  activeMenu,
  onDismissMenu,
  onClickSlot,
  onOpenContextMenu,
  onMenuAction,
  onDropFiles,
  onReorderPinned,
  onPinExternalApps,
  onRemovePinned,
  onClickThroughRectsChange,
  onGlassCapsuleRectChange,
  onDockRestRectChange,
  onDraggingChange,
  windowBounds = null,
  monitorBounds = null,
  embedded = false,
}: DockBarProps) {
  const bridge = useMemo(() => getNativeBridge(), []);
  const { t } = useI18n();
  const position = settings.position;
  const vertical = position === "left" || position === "right";

  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({
    w: typeof window !== "undefined" ? window.innerWidth : 1440,
    h: typeof window !== "undefined" ? window.innerHeight : 900,
  });

  const requestedBaseSize = Math.max(
    DOCK_METRICS.iconSizeMin,
    Math.min(DOCK_METRICS.iconSizeMax, settings.iconSize)
  );
  const itemEntriesCount = entries.filter((e) => e.type === "item").length;
  const sepEntriesCount = entries.length - itemEntriesCount;
  const fixedMainOverhead =
    DOCK_METRICS.capsulePaddingX * 2 +
    sepEntriesCount * (DOCK_METRICS.separatorWidth + DOCK_METRICS.separatorMarginX * 2) +
    Math.max(0, entries.length - 1) * DOCK_METRICS.capsuleGap;
  const availableMainAxis = vertical
    ? Math.max(120, stageBounds.h - (embedded ? 48 : 42))
    : Math.max(180, stageBounds.w - 32);
  const maxFittingSlot = Math.floor(
    (availableMainAxis - fixedMainOverhead) / Math.max(1, itemEntriesCount)
  );
  const baseSize = Math.max(
    DOCK_METRICS.iconSizeMin,
    Math.min(requestedBaseSize, maxFittingSlot)
  );
  const requestedPeak = settings.magnificationEnabled
    ? Math.max(requestedBaseSize, Math.min(DOCK_METRICS.iconSizeMax, settings.magnifiedSize))
    : requestedBaseSize;
  const peakSize = settings.magnificationEnabled
    ? Math.max(
        baseSize,
        Math.min(
          DOCK_METRICS.iconSizeMax,
          Math.round(requestedPeak * (baseSize / requestedBaseSize))
        )
      )
    : baseSize;

  const padMain = DOCK_METRICS.capsulePaddingX;
  const padCrossLead = DOCK_METRICS.capsulePaddingY;
  const padIndicatorEdge = 11;
  const thickness = baseSize + padCrossLead + padIndicatorEdge;
  const capsuleRadius = resolveDockCapsuleRadius(baseSize);

  const [hoveredSlotId, setHoveredSlotId] = useState<string | null>(null);
  const [dropTargetSlotId, setDropTargetSlotId] = useState<string | null>(null);
  const [autoHideVisible, setAutoHideVisible] = useState<boolean>(!settings.autoHide);
  const [dragUi, setDragUi] = useState<DiscreteDragUiState | null>(null);
  const dragUiRef = useRef<DiscreteDragUiState | null>(null);
  const setDragUiSync = useCallback((next: DiscreteDragUiState | null) => {
    dragUiRef.current = next;
    setDragUi(next);
  }, []);
  const [externalDragActive, setExternalDragActive] = useState<boolean>(false);
  const [externalPreviewApp, setExternalPreviewApp] = useState<ResolvedDropApp | null>(null);
  const [exitingGhosts, setExitingGhosts] = useState<ExitingGhost[]>([]);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const backingRef = useRef<HTMLDivElement | null>(null);
  const hitShieldRef = useRef<HTMLDivElement | null>(null);
  const externalPreviewRef = useRef<HTMLDivElement | null>(null);
  const hoverPillRef = useRef<HTMLSpanElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const separatorRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const restCapRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(
    null
  );
  const totalDeltaRef = useRef<number>(0);
  const lastReportedDeltaRef = useRef<number>(0);
  const pointerPosRef = useRef<{ x: number; y: number; inside: boolean }>({
    x: 0,
    y: 0,
    inside: false,
  });
  const effectiveInsideRef = useRef<boolean>(false);
  const lastReportedEffectiveInsideRef = useRef<boolean>(false);
  const smoothPointerMainRef = useRef<number | null>(null);
  const hoveredSlotIdRef = useRef<string | null>(null);
  const lastFrameSizesRef = useRef<Map<string, number>>(new Map());
  const lastXformRef = useRef<DockTransformLayout>({
    itemShifts: new Map(),
    separatorShifts: new Map(),
    totalDelta: 0,
    backingScale: 1,
  });
  const motionMapRef = useRef<Map<string, SlotMotionState>>(new Map());
  const sepLayoutShiftsRef = useRef<Map<string, SpringScalar>>(new Map());
  const capsuleSpanRef = useRef<SpringScalar>({ value: 0, vel: 0 });
  const dragSourcePresenceRef = useRef<SpringScalar>({ value: 1, vel: 0 });
  const externalGapOpenRef = useRef<SpringScalar>({ value: 0, vel: 0 });
  const externalPreviewPosRef = useRef<{ value: number; vel: number; initialized: boolean }>({
    value: 0,
    vel: 0,
    initialized: false,
  });
  const prevLayoutSnapshotRef = useRef<LayoutSnapshot | null>(null);
  const pendingDropSettleRef = useRef<PendingDropSettle | null>(null);
  const recentlyPoofedSlotIdsRef = useRef<Set<string>>(new Set());
  const cameFromExternalDropKeysRef = useRef<Set<string>>(new Set());
  const lastAppliedDragSpanDeltaRef = useRef<number>(0);
  const html5DragDepthRef = useRef<number>(0);

  const dragGhostSeqRef = useRef<number | null>(null);
  const dragGhostReadyRef = useRef<boolean>(false);
  const readyGhostSeqsRef = useRef<Set<number>>(new Set());
  const dragGhostVisibleRef = useRef<boolean>(false);
  const dragGhostOpeningRef = useRef<boolean>(false);
  const dragGhostGenRef = useRef<number>(0);
  const dragGhostLastStateRef = useRef<{ showRemove: boolean; removePillBelow: boolean } | null>(null);
  const dragGhostMoveInFlightRef = useRef<boolean>(false);
  const dragGhostQueuedMoveRef = useRef<{ seq: number; screenX: number; screenY: number } | null>(
    null
  );
  const dragGhostLastSentPosRef = useRef<{ seq: number; screenX: number; screenY: number } | null>(
    null
  );
  const returningGhostSlotIdRef = useRef<string | null>(null);

  const detachGhostRefs = useCallback(() => {
    dragGhostGenRef.current += 1;
    dragGhostSeqRef.current = null;
    dragGhostReadyRef.current = false;
    readyGhostSeqsRef.current.clear();
    dragGhostVisibleRef.current = false;
    dragGhostOpeningRef.current = false;
    dragGhostLastStateRef.current = null;
    dragGhostQueuedMoveRef.current = null;
    dragGhostLastSentPosRef.current = null;
    returningGhostSlotIdRef.current = null;
  }, []);

  const closeActiveGhost = useCallback(() => {
    const seq = dragGhostSeqRef.current;
    detachGhostRefs();
    if (seq !== null && bridge.isNative) {
      void bridge.closeDockDragGhost(seq).catch(() => {});
    }
  }, [bridge, detachGhostRefs]);

  const enqueueGhostMove = useCallback(
    (seq: number, screenX: number, screenY: number) => {
      if (!bridge.isNative) return;
      const last = dragGhostLastSentPosRef.current;
      if (last && last.seq === seq && last.screenX === screenX && last.screenY === screenY) {
        return;
      }
      if (dragGhostMoveInFlightRef.current) {
        dragGhostQueuedMoveRef.current = { seq, screenX, screenY };
        return;
      }
      dragGhostMoveInFlightRef.current = true;
      dragGhostLastSentPosRef.current = { seq, screenX, screenY };
      void bridge
        .moveDockDragGhost(seq, screenX, screenY)
        .catch(() => {})
        .finally(() => {
          dragGhostMoveInFlightRef.current = false;
          const queued = dragGhostQueuedMoveRef.current;
          dragGhostQueuedMoveRef.current = null;
          if (queued && dragGhostSeqRef.current === queued.seq && dragGhostVisibleRef.current) {
            enqueueGhostMove(queued.seq, queued.screenX, queued.screenY);
          }
        });
    },
    [bridge]
  );

  useEffect(() => {
    if (!bridge.isNative) return;
    let alive = true;
    let unlisten: (() => void) | null = null;
    void bridge
      .onDockDragGhostReady((readySeq) => {
        if (!alive) return;
        readyGhostSeqsRef.current.add(readySeq);
        if (dragGhostSeqRef.current === readySeq) {
          dragGhostReadyRef.current = true;
          wakeRef.current?.();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });
    return () => {
      alive = false;
      if (unlisten) unlisten();
      closeActiveGhost();
    };
  }, [bridge, closeActiveGhost]);

  const rafRef = useRef<number>(0);
  const wakeRef = useRef<(() => void) | null>(null);
  const syncTransformsNowRef = useRef<(() => void) | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  const externalDragRef = useRef<ExternalDragState>({
    generation: 0,
    active: false,
    phase: "file-open",
    paths: [],
    inspectPromise: null,
    inspectionResolved: false,
    resolvedNewApps: [],
    hasAnyPinnableApp: false,
    pointerX: 0,
    pointerY: 0,
    overPinZone: false,
    targetPinnedIndex: 0,
  });
  const suppressClickSlotRef = useRef<string | null>(null);

  const isAnyDragActive = Boolean(dragUi) || externalDragActive;

  const isDockHidden = resolveDockHiddenState({
    autoHide: settings.autoHide,
    isFullscreenHidden,
    isD3dExclusive,
    gameOverlayReveal,
    edgeRevealActive,
    autoHideVisible,
    isDragging: isAnyDragActive,
    hasActiveMenu: Boolean(activeMenu),
    embedded,
  });
  const isHiddenMode = settings.autoHide || (isFullscreenHidden && !isD3dExclusive);

  const setHoveredSlotSync = useCallback((nextId: string | null) => {
    if (hoveredSlotIdRef.current !== nextId) {
      hoveredSlotIdRef.current = nextId;
      setHoveredSlotId(nextId);
    }
  }, []);

  const latestPropsRef = useRef({
    entries,
    position,
    vertical,
    baseSize,
    peakSize,
    capsuleRadius,
    magnification: settings.magnificationEnabled,
    reduceMotion,
    animateOpening: settings.animateOpeningApplications,
    hasActiveMenu: Boolean(activeMenu),
    isDockHidden,
    isHiddenMode,
    launchingSlotIds,
    flashingSlotIds,
    theme,
    windowBounds,
    monitorBounds,
  });
  latestPropsRef.current = {
    entries,
    position,
    vertical,
    baseSize,
    peakSize,
    capsuleRadius,
    magnification: settings.magnificationEnabled,
    reduceMotion,
    animateOpening: settings.animateOpeningApplications,
    hasActiveMenu: Boolean(activeMenu),
    isDockHidden,
    isHiddenMode,
    launchingSlotIds,
    flashingSlotIds,
    theme,
    windowBounds,
    monitorBounds,
  };

  const syncHoverPillPosition = useCallback((slotId: string | null) => {
    const pill = hoverPillRef.current;
    if (!pill || !slotId) return;
    const p = latestPropsRef.current;
    const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
    const restCenter = restCenters.get(slotId);
    if (restCenter === undefined) return;
    const magShift = lastXformRef.current.itemShifts.get(slotId) ?? 0;
    const st = motionMapRef.current.get(slotId);
    const layoutShift = st?.layoutShift ?? 0;
    const liveCenterOffset = restCenter + magShift + layoutShift;
    const sz = lastFrameSizesRef.current.get(slotId) ?? p.baseSize;
    const archLift = computeDockMagnificationArchLift(sz, p.baseSize);
    const hopLift = st?.lift ?? 0;
    const liveTopRise = Math.max(0, sz - p.baseSize) + archLift + hopLift;

    if (p.position === "bottom") {
      pill.style.transform = `translate3d(calc(-50% + ${liveCenterOffset.toFixed(2)}px), ${(-liveTopRise).toFixed(2)}px, 0)`;
    } else if (p.position === "left") {
      pill.style.transform = `translate3d(${liveTopRise.toFixed(2)}px, calc(-50% + ${liveCenterOffset.toFixed(2)}px), 0)`;
    } else {
      pill.style.transform = `translate3d(${(-liveTopRise).toFixed(2)}px, calc(-50% + ${liveCenterOffset.toFixed(2)}px), 0)`;
    }
  }, []);

  const measureRestCapsuleRect = useCallback(() => {
    const cap = capsuleRef.current;
    if (!cap) return null;
    const raw = cap.getBoundingClientRect();
    const shellEl = shellRef.current;
    const computedTransform =
      shellEl && typeof window !== "undefined" ? window.getComputedStyle(shellEl).transform : "";
    const measured = stripAnchorSlideTransform(
      { left: raw.left, top: raw.top, width: raw.width, height: raw.height },
      computedTransform,
      position
    );
    restCapRectRef.current = measured;
    return measured;
  }, [position]);

  // Emit interactive non-click-through rects and exact visual capsule rect to native Tauri shell
  const reportRegions = useCallback(
    (deltaOverride?: number) => {
      if (!onClickThroughRectsChange && !onGlassCapsuleRectChange && !onDockRestRectChange) return;
      const cap = capsuleRef.current;
      if (!cap) {
        onDockRestRectChange?.(null, false);
        onClickThroughRectsChange?.([]);
        onGlassCapsuleRectChange?.(null);
        return;
      }

      const r = restCapRectRef.current ?? measureRestCapsuleRect();
      if (!r) return;
      const dpr = window.devicePixelRatio || 1;
      const combinedDelta = deltaOverride ?? totalDeltaRef.current;
      const halfDelta = combinedDelta * 0.5;

      if (onDockRestRectChange) {
        const restW = Math.max(capsuleRadius * 2 + 4, r.width + (vertical ? 0 : halfDelta * 2));
        const restH = Math.max(capsuleRadius * 2 + 4, r.height + (vertical ? halfDelta * 2 : 0));
        const restX = r.left - (vertical ? 0 : halfDelta);
        const restY = r.top - (vertical ? halfDelta : 0);
        onDockRestRectChange(
          {
            x: Math.round(restX * dpr),
            y: Math.round(restY * dpr),
            width: Math.round(restW * dpr),
            height: Math.round(restH * dpr),
            radius: Math.round(capsuleRadius * dpr),
          },
          pointerPosRef.current.inside
        );
      }

      if (isDockHidden) {
        effectiveInsideRef.current = false;
        lastReportedEffectiveInsideRef.current = false;
        onGlassCapsuleRectChange?.(null);
        onClickThroughRectsChange?.([]);
        return;
      }

      const backingRaw = backingRef.current?.getBoundingClientRect();
      const hasLiveBacking = Boolean(backingRaw && backingRaw.width > 0 && backingRaw.height > 0);
      const liveCapsuleRect =
        hasLiveBacking && backingRaw
          ? {
              left: backingRaw.left,
              top: backingRaw.top,
              width: backingRaw.width,
              height: backingRaw.height,
            }
          : (() => {
              const liveRaw = cap.getBoundingClientRect();
              return {
                left: liveRaw.left - (vertical ? 0 : halfDelta),
                top: liveRaw.top - (vertical ? halfDelta : 0),
                width: liveRaw.width + (vertical ? 0 : halfDelta * 2),
                height: liveRaw.height + (vertical ? halfDelta * 2 : 0),
              };
            })();

      if (onGlassCapsuleRectChange) {
        if (reduceTransparency) {
          onGlassCapsuleRectChange(null);
        } else {
          const clamped = clampRectToViewport(liveCapsuleRect, window.innerWidth, window.innerHeight);
          if (!clamped) {
            onGlassCapsuleRectChange(null);
          } else {
            const physW = Math.round(clamped.width * dpr);
            const physH = Math.round(clamped.height * dpr);
            const physR = Math.min(
              Math.round(capsuleRadius * dpr),
              Math.floor(Math.min(physW, physH) / 2)
            );
            onGlassCapsuleRectChange({
              x: Math.round(clamped.left * dpr),
              y: Math.round(clamped.top * dpr),
              width: physW,
              height: physH,
              radius: physR,
            });
          }
        }
      }

      if (onClickThroughRectsChange) {
        const p = latestPropsRef.current;
        const { restCenters } = computeDockRestCenters(p.entries, baseSize);
        const itemLayoutShifts = new Map<string, number>();
        if (effectiveInsideRef.current) {
          for (const entry of p.entries) {
            if (entry.type !== "item") continue;
            const st = motionMapRef.current.get(entry.item.slotId);
            if (st && st.layoutShift !== 0) {
              itemLayoutShifts.set(entry.item.slotId, st.layoutShift);
            }
          }
        }
        lastReportedEffectiveInsideRef.current = effectiveInsideRef.current;
        onClickThroughRectsChange(
          computeDockClickThroughRects({
            capsuleRect: liveCapsuleRect,
            restCapsuleRect: r,
            capsuleRadius,
            position,
            baseSize,
            dpr,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            entries: p.entries,
            restCenters,
            itemShifts: lastXformRef.current.itemShifts,
            itemLayoutShifts,
            itemSizes: lastFrameSizesRef.current,
            pointerInside: effectiveInsideRef.current,
            externalDragActive: externalDragRef.current.active,
          })
        );
      }
    },
    [
      baseSize,
      capsuleRadius,
      isDockHidden,
      measureRestCapsuleRect,
      onClickThroughRectsChange,
      onDockRestRectChange,
      onGlassCapsuleRectChange,
      position,
      reduceTransparency,
      vertical,
    ]
  );

  // FLIP + entering/exiting slot transitions whenever `entries` changes
  const entrySig = useMemo(() => entries.map(entryKey).join("|"), [entries]);

  useLayoutEffect(() => {
    const prev = prevLayoutSnapshotRef.current;
    const { restCenters, separatorRestCenters, restOuterSpan } = computeDockRestCenters(entries, baseSize);

    if (prev && prev.baseSize === baseSize) {
      const structuralChange =
        prev.entrySig !== entrySig ||
        (!dragRef.current?.active &&
          !externalDragRef.current.active &&
          Math.abs(lastAppliedDragSpanDeltaRef.current) > 0.1) ||
        pendingDropSettleRef.current !== null;

      if (structuralChange) {
        if (reduceMotion) {
          capsuleSpanRef.current = { value: 0, vel: 0 };
          dragSourcePresenceRef.current = { value: 1, vel: 0 };
          externalGapOpenRef.current = { value: 0, vel: 0 };
          pendingDropSettleRef.current = null;
          recentlyPoofedSlotIdsRef.current.clear();
          cameFromExternalDropKeysRef.current.clear();
          for (const e of entries) {
            if (e.type === "separator") {
              sepLayoutShiftsRef.current.set(e.id, { value: 0, vel: 0 });
            } else {
              const st = motionMapRef.current.get(e.item.slotId);
              if (st) {
                st.layoutShift = 0;
                st.layoutShiftVel = 0;
                st.crossOffset = 0;
                st.crossOffsetVel = 0;
                st.extraScale = 1;
                st.extraScaleVel = 0;
                st.opacity = 1;
              }
            }
          }
        } else {
          // Transfer any open drag gap / drag collapse seamlessly into FLIP capsuleSpan & per-item shifts
          dragSourcePresenceRef.current = { value: 1, vel: 0 };
          externalGapOpenRef.current = { value: 0, vel: 0 };

          const minDelta = -(restOuterSpan - capsuleRadius * 2 - 4);
          const rawSpanDiff = prev.visualLayoutSpan - restOuterSpan;
          capsuleSpanRef.current = {
            value: Math.max(minDelta, Math.min(480, rawSpanDiff)),
            vel: 0,
          };

          const matchedPrevSlotIds = new Set<string>();
          const matchedPrevAppKeys = new Set<string>();
          const pendingDrop = pendingDropSettleRef.current;
          pendingDropSettleRef.current = null;

          for (const e of entries) {
            if (e.type === "separator") {
              const newC = separatorRestCenters.get(e.id) ?? 0;
              const prevC = prev.visualSepCenters.get(e.id);
              sepLayoutShiftsRef.current.set(e.id, {
                value: prevC !== undefined ? prevC - newC : 0,
                vel: 0,
              });
              continue;
            }

            const item = e.item;
            const newC = restCenters.get(item.slotId) ?? 0;
            const appKey = canonicalAppKey(item.exePath, item.aumid);

            let st = motionMapRef.current.get(item.slotId);
            if (!st) {
              st = createSlotMotionState(baseSize);
              motionMapRef.current.set(item.slotId, st);
            }

            const matchesPendingDrop =
              pendingDrop &&
              ((pendingDrop.matchKey && pendingDrop.matchKey === item.slotId) ||
                (pendingDrop.appKey && pendingDrop.appKey === appKey));

            if (matchesPendingDrop && pendingDrop) {
              st.layoutShift = pendingDrop.visualCenterOffset - newC;
              st.layoutShiftVel = 0;
              st.crossOffset = pendingDrop.visualCrossOffset;
              st.crossOffsetVel = 0;
              st.extraScale = pendingDrop.visualScale;
              st.extraScaleVel = 0;
              st.opacity = 1;
              matchedPrevSlotIds.add(item.slotId);
              if (appKey) matchedPrevAppKeys.add(appKey);
              continue;
            }

            const prevById = prev.visualItemCenters.get(item.slotId);
            const prevByApp =
              prevById === undefined && appKey ? prev.visualItemCentersByAppKey.get(appKey) : undefined;
            const prevC = prevById ?? prevByApp;

            if (prevC !== undefined) {
              st.layoutShift = prevC - newC;
              st.layoutShiftVel = 0;
              st.opacity = 1;
              matchedPrevSlotIds.add(item.slotId);
              if (appKey) matchedPrevAppKeys.add(appKey);
            } else {
              // Newly added item
              const fromExt =
                (appKey && cameFromExternalDropKeysRef.current.has(appKey)) ||
                cameFromExternalDropKeysRef.current.has(item.slotId);
              st.layoutShift = 0;
              st.layoutShiftVel = 0;
              st.crossOffset = 0;
              st.crossOffsetVel = 0;
              st.extraScale = fromExt ? 1 : 0.38;
              st.extraScaleVel = 0;
              st.opacity = fromExt ? 1 : 0.04;
            }
          }

          cameFromExternalDropKeysRef.current.clear();

          // Spawn exiting ghosts for non-poofed removed items (e.g. context menu unpin)
          const newlyExiting: ExitingGhost[] = [];
          for (const [oldSlotId, oldItem] of prev.itemsById) {
            const oldKey = canonicalAppKey(oldItem.exePath, oldItem.aumid);
            if (matchedPrevSlotIds.has(oldSlotId)) continue;
            if (oldKey && matchedPrevAppKeys.has(oldKey)) continue;
            if (recentlyPoofedSlotIdsRef.current.has(oldSlotId)) {
              recentlyPoofedSlotIdsRef.current.delete(oldSlotId);
              continue;
            }
            const oldCenter = prev.visualItemCenters.get(oldSlotId);
            if (oldCenter === undefined) continue;
            newlyExiting.push({
              key: `${oldSlotId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              item: oldItem,
              centerOffset: oldCenter,
            });
          }
          recentlyPoofedSlotIdsRef.current.clear();

          if (newlyExiting.length > 0) {
            setExitingGhosts((cur) => [...cur, ...newlyExiting]);
            window.setTimeout(() => {
              const expiredKeys = new Set(newlyExiting.map((g) => g.key));
              setExitingGhosts((cur) => cur.filter((g) => !expiredKeys.has(g.key)));
            }, MOTION_TIMINGS.dockDrag.slotExitDurationMs + 30);
          }
        }
      }
    }

    measureRestCapsuleRect();
    syncTransformsNowRef.current?.();
    reportRegions(totalDeltaRef.current);
  }, [
    baseSize,
    capsuleRadius,
    entries,
    entrySig,
    measureRestCapsuleRect,
    reduceMotion,
    reportRegions,
    settings,
    stageBounds,
  ]);

  useLayoutEffect(() => {
    syncHoverPillPosition(hoveredSlotId);
  }, [hoveredSlotId, entries, position, baseSize, syncHoverPillPosition]);

  useLayoutEffect(() => {
    syncTransformsNowRef.current?.();
    reportRegions(totalDeltaRef.current);
  }, [externalDragActive, externalPreviewApp, reportRegions]);

  useEffect(() => {
    const cap = capsuleRef.current;
    if (!cap) return;
    const stageEl = embedded ? shellRef.current?.parentElement ?? null : null;
    const syncStageBounds = () => {
      const nextW = stageEl ? Math.round(stageEl.clientWidth) : window.innerWidth;
      const nextH = stageEl ? Math.round(stageEl.clientHeight) : window.innerHeight;
      if (nextW <= 0 || nextH <= 0) return;
      setStageBounds((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }));
    };
    syncStageBounds();
    const obs = new ResizeObserver(() => {
      if (stageEl) syncStageBounds();
      measureRestCapsuleRect();
      reportRegions();
    });
    obs.observe(cap);
    if (stageEl) obs.observe(stageEl);
    const onResize = () => {
      syncStageBounds();
      measureRestCapsuleRect();
      reportRegions();
    };
    window.addEventListener("resize", onResize);
    return () => {
      obs.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [embedded, measureRestCapsuleRect, reportRegions]);

  // Unified spring magnification, drag reorder, capsule resize & launch/attention hop loop
  useEffect(() => {
    let alive = true;
    let lastTime = performance.now();

    const getMotion = (slotId: string, base: number): SlotMotionState => {
      let st = motionMapRef.current.get(slotId);
      if (!st) {
        st = createSlotMotionState(base);
        motionMapRef.current.set(slotId, st);
      }
      return st;
    };

    const getSepSpring = (sepId: string): SpringScalar => {
      let s = sepLayoutShiftsRef.current.get(sepId);
      if (!s) {
        s = { value: 0, vel: 0 };
        sepLayoutShiftsRef.current.set(sepId, s);
      }
      return s;
    };

    const startHop = (st: SlotMotionState, heightPx: number, durationMs: number) => {
      const durSec = durationMs / 1000;
      st.gravity = (8 * heightPx) / (durSec * durSec);
      st.launchVel = (st.gravity * durSec) / 2;
      st.rise = st.launchVel;
      st.hopping = true;
    };

    const applyDomTransforms = (
      p: typeof latestPropsRef.current,
      restCenters: ReadonlyMap<string, number>,
      separatorRestCenters: ReadonlyMap<string, number>,
      restOuterSpan: number,
      frameSizes: ReadonlyMap<string, number>,
      magXform: DockTransformLayout,
      dragSpanDelta: number,
      externalGapCenter: number | null
    ): number => {
      const minDelta = -(restOuterSpan - p.capsuleRadius * 2 - 4);
      const combinedDelta = Math.max(
        minDelta,
        magXform.totalDelta + dragSpanDelta + capsuleSpanRef.current.value
      );
      lastAppliedDragSpanDeltaRef.current = dragSpanDelta;

      const visualItemCenters = new Map<string, number>();
      const visualItemCentersByAppKey = new Map<string, number>();
      const visualSepCenters = new Map<string, number>();
      const itemsById = new Map<string, DockSlotItem>();

      const itemEntries = p.entries.filter(
        (e): e is { type: "item"; item: DockSlotItem } => e.type === "item"
      );
      let maxTopRise = 0;

      for (const { item } of itemEntries) {
        itemsById.set(item.slotId, item);
        const st = getMotion(item.slotId, p.baseSize);
        const restCenter = restCenters.get(item.slotId) ?? 0;
        const layoutShift = st.layoutShift;
        visualItemCenters.set(item.slotId, restCenter + layoutShift);
        const appKey = canonicalAppKey(item.exePath, item.aumid);
        if (appKey && !visualItemCentersByAppKey.has(appKey)) {
          visualItemCentersByAppKey.set(appKey, restCenter + layoutShift);
        }

        const node = itemRefs.current.get(item.slotId);
        if (!node) continue;

        const safeSize = frameSizes.get(item.slotId) ?? p.baseSize;
        const magShift = magXform.itemShifts.get(item.slotId) ?? 0;
        const totalShift = magShift + layoutShift;
        const scale = (safeSize / p.baseSize) * st.extraScale;
        const archLift = computeDockMagnificationArchLift(safeSize, p.baseSize);
        const totalCrossLift = archLift + st.lift + st.crossOffset;
        const topRise = Math.max(0, safeSize * st.extraScale - p.baseSize) + Math.max(0, totalCrossLift);
        if (topRise > maxTopRise) maxTopRise = topRise;

        node.style.transform =
          Math.abs(totalShift) < 0.02
            ? ""
            : p.vertical
              ? `translate3d(0, ${totalShift.toFixed(2)}px, 0)`
              : `translate3d(${totalShift.toFixed(2)}px, 0, 0)`;

        const isBeingDragged = dragRef.current?.active && dragRef.current.sourceSlotId === item.slotId;
        const isGhostActiveForSlot =
          dragGhostVisibleRef.current &&
          (isBeingDragged || returningGhostSlotIdRef.current === item.slotId);
        if (isGhostActiveForSlot) {
          node.style.opacity = "0";
        } else if (isBeingDragged && dragRef.current?.clearOfDock) {
          node.style.opacity = "0.94";
        } else {
          node.style.opacity = st.opacity >= 0.995 ? "" : st.opacity.toFixed(3);
        }

        const tile = node.querySelector<HTMLElement>(".gg-dock-tile");
        if (tile) {
          if (p.position === "bottom") {
            tile.style.transform = `translate3d(-50%, ${-totalCrossLift.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
          } else if (p.position === "left") {
            tile.style.transform = `translate3d(${totalCrossLift.toFixed(2)}px, -50%, 0) scale(${scale.toFixed(4)})`;
          } else {
            tile.style.transform = `translate3d(${-totalCrossLift.toFixed(2)}px, -50%, 0) scale(${scale.toFixed(4)})`;
          }
        }
      }

      for (const e of p.entries) {
        if (e.type !== "separator") continue;
        const sepId = e.id;
        const sepRest = separatorRestCenters.get(sepId) ?? 0;
        const sepLayout = getSepSpring(sepId).value;
        visualSepCenters.set(sepId, sepRest + sepLayout);

        const sepNode = separatorRefs.current.get(sepId);
        if (!sepNode) continue;
        const magSepShift = magXform.separatorShifts.get(sepId) ?? 0;
        const totalSepShift = magSepShift + sepLayout;
        sepNode.style.transform =
          Math.abs(totalSepShift) < 0.02
            ? ""
            : p.vertical
              ? `translate3d(0, ${totalSepShift.toFixed(2)}px, 0)`
              : `translate3d(${totalSepShift.toFixed(2)}px, 0, 0)`;
      }

      prevLayoutSnapshotRef.current = {
        entrySig: p.entries.map(entryKey).join("|"),
        baseSize: p.baseSize,
        visualLayoutSpan: Math.max(p.capsuleRadius * 2 + 4, restOuterSpan + dragSpanDelta + capsuleSpanRef.current.value),
        visualItemCenters,
        visualItemCentersByAppKey,
        visualSepCenters,
        itemsById,
      };

      const backingNode = backingRef.current;
      if (backingNode) {
        if (Math.abs(combinedDelta) < 0.02) {
          backingNode.style.left = "0px";
          backingNode.style.right = "0px";
          backingNode.style.top = "0px";
          backingNode.style.bottom = "0px";
          backingNode.style.transform = "";
        } else if (p.vertical) {
          const expand = `${(-combinedDelta * 0.5).toFixed(2)}px`;
          backingNode.style.top = expand;
          backingNode.style.bottom = expand;
          backingNode.style.left = "0px";
          backingNode.style.right = "0px";
          backingNode.style.transform = "";
        } else {
          const expand = `${(-combinedDelta * 0.5).toFixed(2)}px`;
          backingNode.style.left = expand;
          backingNode.style.right = expand;
          backingNode.style.top = "0px";
          backingNode.style.bottom = "0px";
          backingNode.style.transform = "";
        }
      }

      const hitShieldNode = hitShieldRef.current;
      if (hitShieldNode) {
        const effectiveInside =
          pointerPosRef.current.inside && !dragRef.current?.active && !externalDragRef.current.active;
        if (effectiveInside && (combinedDelta > 0.05 || maxTopRise > 0.5)) {
          const thicknessPx = p.baseSize + DOCK_METRICS.capsulePaddingY + 11;
          const mainScale = restOuterSpan > 0 ? (restOuterSpan + combinedDelta + 12) / restOuterSpan : 1;
          const crossScale = thicknessPx > 0 ? (thicknessPx + maxTopRise + 10) / thicknessPx : 1;
          hitShieldNode.style.transform = p.vertical
            ? `scale3d(${crossScale.toFixed(4)}, ${mainScale.toFixed(4)}, 1)`
            : `scale3d(${mainScale.toFixed(4)}, ${crossScale.toFixed(4)}, 1)`;
        } else {
          hitShieldNode.style.transform = "";
        }
      }

      const previewNode = externalPreviewRef.current;
      if (previewNode) {
        const curExt = externalDragRef.current;
        const gapOpen = externalGapOpenRef.current.value;
        const showPreview =
          curExt.active &&
          curExt.phase === "app-pin" &&
          gapOpen > 0.01 &&
          externalGapCenter !== null;

        if (!showPreview) {
          previewNode.style.opacity = "0";
          previewNode.style.transform = "";
        } else {
          const pos = externalPreviewPosRef.current.initialized
            ? externalPreviewPosRef.current.value
            : externalGapCenter;
          const previewScale = 0.62 + 0.38 * gapOpen;
          const previewOpacity = Math.min(1, gapOpen * 1.15);
          previewNode.style.transform = p.vertical
            ? `translate3d(0px, calc(-50% + ${pos.toFixed(2)}px), 0) scale(${previewScale.toFixed(4)})`
            : `translate3d(calc(-50% + ${pos.toFixed(2)}px), 0px, 0) scale(${previewScale.toFixed(4)})`;
          previewNode.style.opacity = previewOpacity.toFixed(3);
        }
      }

      return combinedDelta;
    };

    const tick = (now: number) => {
      rafRef.current = 0;
      if (!alive) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const p = latestPropsRef.current;
      if (!p.isHiddenMode && !p.isDockHidden) {
        const freshCap = capsuleRef.current?.getBoundingClientRect();
        if (freshCap && freshCap.width > 0 && freshCap.height > 0) {
          restCapRectRef.current = {
            left: freshCap.left,
            top: freshCap.top,
            width: freshCap.width,
            height: freshCap.height,
          };
        }
      }
      const capRect = restCapRectRef.current ?? measureRestCapsuleRect();
      if (!capRect) return;
      const capCenter = p.vertical
        ? capRect.top + capRect.height / 2
        : capRect.left + capRect.width / 2;
      const pointerMain = p.vertical ? pointerPosRef.current.y : pointerPosRef.current.x;

      const itemEntries = p.entries.filter(
        (e): e is { type: "item"; item: DockSlotItem } => e.type === "item"
      );
      const { restCenters, separatorRestCenters, restOuterSpan } = computeDockRestCenters(
        p.entries,
        p.baseSize
      );

      const curDrag = dragRef.current;
      const curExt = externalDragRef.current;
      const dragLock = Boolean(curDrag?.active) || curExt.active;

      const rawOffset = pointerMain - capCenter;
      const inwardCrossPastCapsulePx =
        p.position === "bottom"
          ? capRect.top - pointerPosRef.current.y
          : p.position === "left"
            ? pointerPosRef.current.x - (capRect.left + capRect.width)
            : capRect.left - pointerPosRef.current.x;

      const hasValidCapRect = capRect.width > 0 && capRect.height > 0;
      let effectiveInside = pointerPosRef.current.inside && !dragLock;
      if (effectiveInside && hasValidCapRect) {
        const preHover = resolveHoveredDockSlot({
          entries: p.entries,
          restCenters,
          separatorRestCenters,
          itemShifts: lastXformRef.current.itemShifts,
          separatorShifts: lastXformRef.current.separatorShifts,
          itemSizes: lastFrameSizesRef.current,
          baseSize: p.baseSize,
          restOuterSpan,
          totalDelta: lastXformRef.current.totalDelta,
          pointerOffsetPx: rawOffset,
          inwardCrossPastCapsulePx,
        });
        effectiveInside = preHover.withinLocalEnvelope;
      }
      effectiveInsideRef.current = effectiveInside;

      let anyMoving = false;
      let focusOffset: number | null = null;
      if (effectiveInside) {
        if (smoothPointerMainRef.current === null || p.reduceMotion) {
          smoothPointerMainRef.current = pointerMain;
        } else {
          const alpha = 1 - Math.exp(-dt / MOTION_TIMINGS.dockMagnification.pointerSmoothTauSec);
          smoothPointerMainRef.current += (pointerMain - smoothPointerMainRef.current) * alpha;
        }
        if (Math.abs(pointerMain - smoothPointerMainRef.current) > 0.05) {
          anyMoving = true;
        }
        const smoothOffset = smoothPointerMainRef.current - capCenter;
        focusOffset = resolveDockMagnificationFocusOffset(
          p.entries,
          smoothOffset,
          p.baseSize,
          p.peakSize,
          p.magnification
        );
      } else {
        smoothPointerMainRef.current = null;
      }

      const steps = Math.max(1, Math.ceil(dt * 240));
      const h = dt / steps;
      const magK = MOTION_SPRINGS.dockMagnify.stiffness / MOTION_SPRINGS.dockMagnify.mass;
      const magC = MOTION_SPRINGS.dockMagnify.damping / MOTION_SPRINGS.dockMagnify.mass;
      const resizeK = MOTION_SPRINGS.dockCapsuleResize.stiffness / MOTION_SPRINGS.dockCapsuleResize.mass;
      const resizeC = MOTION_SPRINGS.dockCapsuleResize.damping / MOTION_SPRINGS.dockCapsuleResize.mass;
      const gapK = MOTION_SPRINGS.dockDragGap.stiffness / MOTION_SPRINGS.dockDragGap.mass;
      const gapC = MOTION_SPRINGS.dockDragGap.damping / MOTION_SPRINGS.dockDragGap.mass;
      const reorderK = MOTION_SPRINGS.dockDragReorder.stiffness / MOTION_SPRINGS.dockDragReorder.mass;
      const reorderC = MOTION_SPRINGS.dockDragReorder.damping / MOTION_SPRINGS.dockDragReorder.mass;

      // 1. Step capsule-level resize / gap / collapse springs
      const sourcePresenceTarget =
        curDrag?.active &&
        (curDrag.clearOfDock ||
          (curDrag.sourceItem.section !== "pinned" && curDrag.overPinnedZone))
          ? 0
          : 1;
      const extGapTarget =
        (curExt.active && curExt.phase === "app-pin" && curExt.overPinZone) ||
        (curDrag?.active && curDrag.sourceItem.section !== "pinned" && curDrag.overPinnedZone)
          ? 1
          : 0;

      if (p.reduceMotion) {
        dragSourcePresenceRef.current = { value: sourcePresenceTarget, vel: 0 };
        externalGapOpenRef.current = { value: extGapTarget, vel: 0 };
        capsuleSpanRef.current = { value: 0, vel: 0 };
      } else {
        const [pVal, pVel, pMoved] = stepSpring(
          dragSourcePresenceRef.current.value,
          dragSourcePresenceRef.current.vel,
          sourcePresenceTarget,
          resizeK,
          resizeC,
          h,
          steps,
          0.001
        );
        dragSourcePresenceRef.current = { value: pVal, vel: pVel };
        if (pMoved) anyMoving = true;

        const [gVal, gVel, gMoved] = stepSpring(
          externalGapOpenRef.current.value,
          externalGapOpenRef.current.vel,
          extGapTarget,
          gapK,
          gapC,
          h,
          steps,
          0.001
        );
        externalGapOpenRef.current = { value: gVal, vel: gVel };
        if (gMoved) anyMoving = true;

        const [cVal, cVel, cMoved] = stepSpring(
          capsuleSpanRef.current.value,
          capsuleSpanRef.current.vel,
          0,
          resizeK,
          resizeC,
          h,
          steps,
          0.015
        );
        capsuleSpanRef.current = { value: cVal, vel: cVel };
        if (cMoved) anyMoving = true;
      }

      // 2. Compute drag target layout shifts for all slots & separators
      const dragMode: "none" | "reorder-pinned" | "promote-running" | "remove-slot" | "external-pin" =
        curDrag?.active
          ? curDrag.sourceItem.section === "pinned"
            ? "reorder-pinned"
            : curDrag.overPinnedZone
              ? "promote-running"
              : curDrag.clearOfDock || dragSourcePresenceRef.current.value < 0.999
                ? "remove-slot"
                : "none"
          : curExt.active && curExt.phase === "app-pin"
            ? "external-pin"
            : "none";

      const dragTargetIndex =
        curDrag?.active ? curDrag.targetPinnedIndex : curExt.active ? curExt.targetPinnedIndex : 0;

      const externalGapCenter =
        curExt.active && curExt.phase === "app-pin"
          ? computeExternalPinGapCenter(p.entries, restCenters, p.baseSize, curExt.targetPinnedIndex)
          : null;

      if (curExt.active && curExt.phase === "app-pin" && curExt.overPinZone && externalGapCenter !== null) {
        if (!externalPreviewPosRef.current.initialized || p.reduceMotion) {
          externalPreviewPosRef.current = {
            value: externalGapCenter,
            vel: 0,
            initialized: true,
          };
        } else {
          const [epVal, epVel, epMoved] = stepSpring(
            externalPreviewPosRef.current.value,
            externalPreviewPosRef.current.vel,
            externalGapCenter,
            reorderK,
            reorderC,
            h,
            steps,
            0.02
          );
          externalPreviewPosRef.current = { value: epVal, vel: epVel, initialized: true };
          if (epMoved) anyMoving = true;
        }
      } else if (externalGapOpenRef.current.value < 0.02) {
        externalPreviewPosRef.current.initialized = false;
      }

      const dragShifts = computeDockDragShifts({
        entries: p.entries,
        baseSize: p.baseSize,
        mode: dragMode,
        sourceSlotId: curDrag?.active ? curDrag.sourceSlotId : null,
        targetPinnedIndex: dragTargetIndex,
        sourcePresence: dragSourcePresenceRef.current.value,
        insertGapOpen: externalGapOpenRef.current.value,
      });

      const pinnedRestCenters: number[] = [];
      for (const { item } of itemEntries) {
        if (item.section === "pinned") {
          pinnedRestCenters.push(restCenters.get(item.slotId) ?? 0);
        }
      }

      const frameSizes = new Map<string, number>();

      for (const { item } of itemEntries) {
        const node = itemRefs.current.get(item.slotId);
        if (!node) continue;

        const st = getMotion(item.slotId, p.baseSize);
        const restCenter = restCenters.get(item.slotId) ?? 0;
        const dist = focusOffset === null ? null : focusOffset - restCenter;
        const isDraggingThis = Boolean(curDrag?.active && curDrag.sourceSlotId === item.slotId);

        const scaleTarget =
          isDraggingThis || focusOffset === null
            ? 1
            : computeDockMagnificationScale(dist, p.baseSize, p.peakSize, p.magnification);
        const targetSize = p.baseSize * scaleTarget;

        // Trigger launch or finite macOS-style attention bounce cadence
        const wantsLaunchHop =
          p.animateOpening && !p.reduceMotion && p.launchingSlotIds.has(item.slotId);
        const isFlashingNow = !p.reduceMotion && p.flashingSlotIds.has(item.slotId);
        syncAttentionBounceQueue(st, isFlashingNow, now, MOTION_TIMINGS.dockAttentionBounce.count);
        const wantsFlashHop = isFlashingNow && st.flashHopsRemaining > 0;

        if ((wantsLaunchHop || wantsFlashHop) && !st.hopping && now >= st.nextHopAt) {
          const hopH = wantsLaunchHop
            ? MOTION_TIMINGS.dockLaunchBounce.hopHeightPx
            : MOTION_TIMINGS.dockAttentionBounce.hopHeightPx;
          const hopDur = wantsLaunchHop
            ? MOTION_TIMINGS.dockLaunchBounce.hopDurationMs
            : MOTION_TIMINGS.dockAttentionBounce.hopDurationMs;
          startHop(st, hopH, hopDur);
          if (!wantsLaunchHop) {
            st.flashHopsRemaining = Math.max(0, st.flashHopsRemaining - 1);
          }
          st.nextHopAt =
            now +
            hopDur +
            (wantsLaunchHop
              ? MOTION_TIMINGS.dockLaunchBounce.pauseBetweenHopsMs
              : MOTION_TIMINGS.dockAttentionBounce.pauseBetweenHopsMs);
        }
        if (wantsLaunchHop || wantsFlashHop) {
          anyMoving = true;
        }

        if (p.reduceMotion) {
          st.size = targetSize;
          st.velocity = 0;
          st.lift = 0;
          st.hopping = false;
        } else {
          for (let s = 0; s < steps; s += 1) {
            st.velocity = (st.velocity + h * magK * (targetSize - st.size)) / (1 + h * magC + h * h * magK);
            st.size += st.velocity * h;
            if (!st.hopping && st.size < p.baseSize) {
              st.size = p.baseSize;
              if (st.velocity < 0) st.velocity = 0;
            }

            if (st.hopping) {
              st.rise -= st.gravity * h;
              st.lift += st.rise * h;
              if (st.lift <= 0) {
                st.lift = 0;
                st.rise *= -0.34;
                if (st.rise < st.launchVel * 0.24) {
                  st.rise = 0;
                  st.hopping = false;
                }
              }
            }
          }
        }

        if (Math.abs(st.velocity) < 0.015 && Math.abs(targetSize - st.size) < 0.015) {
          st.size = targetSize;
          st.velocity = 0;
        } else {
          anyMoving = true;
        }
        if (st.hopping) anyMoving = true;
        frameSizes.set(item.slotId, Math.max(p.baseSize, st.size));

        // 3. Per-slot drag / FLIP layoutShift, crossOffset, extraScale, opacity
        if (isDraggingThis && curDrag) {
          const dragMain = p.vertical ? curDrag.currentY : curDrag.currentX;
          const desiredCenterOffset = dragMain - capCenter - curDrag.grabMainOffset;
          const rawCrossLift = toCrossLift(
            curDrag.currentX - curDrag.startX,
            curDrag.currentY - curDrag.startY,
            p.position
          );
          const removeThreshold = Math.max(44, Math.round(p.baseSize * 0.78));
          const mainOutOfCapsulePx = p.vertical
            ? Math.max(
                capRect.top - curDrag.currentY,
                curDrag.currentY - (capRect.top + capRect.height),
                0
              )
            : Math.max(
                capRect.left - curDrag.currentX,
                curDrag.currentX - (capRect.left + capRect.width),
                0
              );
          const { visualCrossLiftPx, liftProgress } = computeDragVisualCrossOffset({
            rawCrossLiftPx: rawCrossLift,
            removeThresholdPx: removeThreshold,
            mainOutOfCapsulePx,
            railDeadzonePx: MOTION_TIMINGS.dockDrag.railCrossDeadzonePx,
            railDamping: MOTION_TIMINGS.dockDrag.railCrossDamping,
            railLiftPx: MOTION_TIMINGS.dockDrag.railLiftPx,
          });

          const cursorCrossLift =
            (p.position === "bottom"
              ? capRect.top + DOCK_METRICS.capsulePaddingY + p.baseSize * 0.5 - curDrag.currentY
              : p.position === "left"
                ? curDrag.currentX - (capRect.left + padIndicatorEdge + p.baseSize * 0.5)
                : capRect.left + capRect.width - padIndicatorEdge - p.baseSize * 0.5 - curDrag.currentX) -
            curDrag.grabCrossOffset;

          const desiredCrossLift =
            liftProgress > 0
              ? visualCrossLiftPx + (cursorCrossLift - rawCrossLift) * liftProgress
              : visualCrossLiftPx;

          const nextScale =
            MOTION_TIMINGS.dockDrag.railScale +
            (MOTION_TIMINGS.dockDrag.liftedScale - MOTION_TIMINGS.dockDrag.railScale) * liftProgress;
          const tileSpan = p.baseSize * nextScale;
          const dpr = window.devicePixelRatio || 1;
          const hasNativeMonitorWindow = Boolean(bridge.isNative && p.windowBounds);
          const monLeftCss =
            hasNativeMonitorWindow && p.windowBounds
              ? p.monitorBounds
                ? (p.monitorBounds.left - p.windowBounds.left) / dpr
                : 0
              : 0;
          const monRightCss =
            hasNativeMonitorWindow && p.windowBounds
              ? p.monitorBounds
                ? (p.monitorBounds.right - p.windowBounds.left) / dpr
                : window.innerWidth
              : window.innerWidth;
          const monTopCss =
            hasNativeMonitorWindow && p.windowBounds
              ? p.monitorBounds
                ? (p.monitorBounds.top - p.windowBounds.top) / dpr
                : Math.min(0, -p.windowBounds.top / dpr)
              : 0;
          const monBotCss =
            hasNativeMonitorWindow && p.windowBounds
              ? p.monitorBounds
                ? (p.monitorBounds.bottom - p.windowBounds.top) / dpr
                : window.innerHeight
              : window.innerHeight;

          let finalMainOffset = desiredCenterOffset;
          if (item.section === "pinned" && pinnedRestCenters.length > 0) {
            const minRail = pinnedRestCenters[0]! - 10;
            const maxRail = pinnedRestCenters[pinnedRestCenters.length - 1]! + 10;
            const clampedRail =
              desiredCenterOffset < minRail
                ? minRail + (desiredCenterOffset - minRail) * 0.25
                : desiredCenterOffset > maxRail
                  ? maxRail + (desiredCenterOffset - maxRail) * 0.25
                  : desiredCenterOffset;
            finalMainOffset = clampedRail + (desiredCenterOffset - clampedRail) * liftProgress;
          }
          if (liftProgress > 0) {
            const boundMinCss = p.vertical ? monTopCss : monLeftCss;
            const boundMaxCss = p.vertical ? monBotCss : monRightCss;
            const minMain = tileSpan * 0.5 + 4 + boundMinCss - capCenter;
            const maxMain = boundMaxCss - tileSpan * 0.5 - 4 - capCenter;
            if (maxMain >= minMain) {
              const clampedScreenMain = Math.max(minMain, Math.min(maxMain, finalMainOffset));
              finalMainOffset = finalMainOffset + (clampedScreenMain - finalMainOffset) * liftProgress;
            }
          }

          let minCross = -10;
          let maxCross = removeThreshold + 28;
          let tileTop = 0;
          let clampedCross = desiredCrossLift;
          if (p.position === "bottom") {
            const tileRestBottom = capRect.top + DOCK_METRICS.capsulePaddingY + p.baseSize;
            maxCross = Math.max(removeThreshold + 28, tileRestBottom - tileSpan - (monTopCss + 4));
            minCross = Math.min(-10, tileRestBottom - (monBotCss - 4));
            clampedCross = Math.max(minCross, Math.min(maxCross, desiredCrossLift));
            tileTop = tileRestBottom - tileSpan - clampedCross;
            st.crossOffset = clampedCross;
          } else if (p.position === "left") {
            const tileRestLeft = capRect.left + padIndicatorEdge;
            maxCross = Math.max(removeThreshold + 28, monRightCss - 4 - (tileRestLeft + tileSpan));
            minCross = Math.min(-10, monLeftCss + 4 - tileRestLeft);
            clampedCross = Math.max(minCross, Math.min(maxCross, desiredCrossLift));
            tileTop = capCenter + finalMainOffset - tileSpan * 0.5;
            st.crossOffset = clampedCross;
          } else {
            const tileRestRight = capRect.left + capRect.width - padIndicatorEdge;
            maxCross = Math.max(removeThreshold + 28, tileRestRight - tileSpan - (monLeftCss + 4));
            minCross = Math.min(-10, tileRestRight - (monRightCss - 4));
            clampedCross = Math.max(minCross, Math.min(maxCross, desiredCrossLift));
            tileTop = capCenter + finalMainOffset - tileSpan * 0.5;
            st.crossOffset = clampedCross;
          }

          const wantsPillBelow = curDrag.clearOfDock && tileTop < monTopCss + 42;
          if (dragUiRef.current && Boolean(dragUiRef.current.removePillBelow) !== wantsPillBelow) {
            setDragUiSync({ ...dragUiRef.current, removePillBelow: wantsPillBelow });
          }

          st.layoutShift = finalMainOffset - restCenter;
          st.layoutShiftVel = 0;
          st.crossOffsetVel = 0;
          st.extraScale = nextScale;
          st.extraScaleVel = 0;
          st.opacity = 1;

          if (hasNativeMonitorWindow && p.windowBounds) {
            const ghostSeq = dragGhostSeqRef.current;
            const wantsGhost =
              ghostSeq !== null && dragGhostReadyRef.current && liftProgress >= 0.15;
            const archLiftLive = computeDockMagnificationArchLift(
              frameSizes.get(item.slotId) ?? p.baseSize,
              p.baseSize
            );
            const { screenX, screenY } = computeSlotScreenCenter({
              capRect,
              position: p.position,
              baseSize: p.baseSize,
              mainCenterOffset: finalMainOffset,
              totalCrossLift: archLiftLive + st.lift + clampedCross,
              tileSpan,
              windowBounds: p.windowBounds,
              dpr,
            });
            if (wantsGhost && ghostSeq !== null) {
              if (!dragGhostVisibleRef.current) {
                dragGhostVisibleRef.current = true;
                dragGhostLastSentPosRef.current = { seq: ghostSeq, screenX, screenY };
                dragGhostLastStateRef.current = {
                  showRemove: curDrag.clearOfDock,
                  removePillBelow: wantsPillBelow,
                };
                void bridge
                  .setDockDragGhostVisible(ghostSeq, true, screenX, screenY)
                  .catch(() => {});
                void bridge
                  .updateDockDragGhost(ghostSeq, curDrag.clearOfDock, wantsPillBelow, false)
                  .catch(() => {});
              } else {
                enqueueGhostMove(ghostSeq, screenX, screenY);
                const prevGhostState = dragGhostLastStateRef.current;
                if (
                  !prevGhostState ||
                  prevGhostState.showRemove !== curDrag.clearOfDock ||
                  prevGhostState.removePillBelow !== wantsPillBelow
                ) {
                  dragGhostLastStateRef.current = {
                    showRemove: curDrag.clearOfDock,
                    removePillBelow: wantsPillBelow,
                  };
                  void bridge
                    .updateDockDragGhost(ghostSeq, curDrag.clearOfDock, wantsPillBelow, false)
                    .catch(() => {});
                }
              }
            } else if (dragGhostVisibleRef.current && ghostSeq !== null) {
              dragGhostVisibleRef.current = false;
              dragGhostQueuedMoveRef.current = null;
              dragGhostLastSentPosRef.current = null;
              void bridge.setDockDragGhostVisible(ghostSeq, false, screenX, screenY).catch(() => {});
            }
          }
        } else {
          const targetLayoutShift = dragShifts.itemTargetShifts.get(item.slotId) ?? 0;
          if (p.reduceMotion) {
            st.layoutShift = targetLayoutShift;
            st.layoutShiftVel = 0;
            st.crossOffset = 0;
            st.crossOffsetVel = 0;
            st.extraScale = 1;
            st.extraScaleVel = 0;
            st.opacity = 1;
          } else {
            const [ls, lsv, lsMoved] = stepSpring(
              st.layoutShift,
              st.layoutShiftVel,
              targetLayoutShift,
              reorderK,
              reorderC,
              h,
              steps,
              0.015
            );
            st.layoutShift = ls;
            st.layoutShiftVel = lsv;
            if (lsMoved) anyMoving = true;

            const [co, cov, coMoved] = stepSpring(
              st.crossOffset,
              st.crossOffsetVel,
              0,
              reorderK,
              reorderC,
              h,
              steps,
              0.015
            );
            st.crossOffset = co;
            st.crossOffsetVel = cov;
            if (coMoved) anyMoving = true;

            const [es, esv, esMoved] = stepSpring(
              st.extraScale,
              st.extraScaleVel,
              1,
              reorderK,
              reorderC,
              h,
              steps,
              0.001
            );
            st.extraScale = es;
            st.extraScaleVel = esv;
            if (esMoved) anyMoving = true;

            if (st.opacity < 0.999) {
              st.opacity = Math.min(1, st.opacity + dt * 6.5);
              if (st.opacity < 0.999) anyMoving = true;
              else st.opacity = 1;
            }
          }

          if (
            bridge.isNative &&
            p.windowBounds &&
            returningGhostSlotIdRef.current === item.slotId &&
            dragGhostVisibleRef.current &&
            dragGhostSeqRef.current !== null
          ) {
            if (Math.abs(st.crossOffset) <= 24) {
              closeActiveGhost();
            } else {
              const dpr = window.devicePixelRatio || 1;
              const sz = frameSizes.get(item.slotId) ?? p.baseSize;
              const archLiftLive = computeDockMagnificationArchLift(sz, p.baseSize);
              const magShift =
                computeDockMagnificationShifts(p.entries, p.baseSize, restOuterSpan, frameSizes).itemShifts.get(
                  item.slotId
                ) ?? 0;
              const { screenX, screenY } = computeSlotScreenCenter({
                capRect,
                position: p.position,
                baseSize: p.baseSize,
                mainCenterOffset: restCenter + magShift + st.layoutShift,
                totalCrossLift: archLiftLive + st.lift + st.crossOffset,
                tileSpan: sz * st.extraScale,
                windowBounds: p.windowBounds,
                dpr,
              });
              enqueueGhostMove(dragGhostSeqRef.current, screenX, screenY);
            }
          }
        }
      }

      // 4. Step separator layout shifts
      for (const e of p.entries) {
        if (e.type !== "separator") continue;
        const sepSpring = getSepSpring(e.id);
        const sepTarget = dragShifts.separatorTargetShifts.get(e.id) ?? 0;
        if (p.reduceMotion) {
          sepSpring.value = sepTarget;
          sepSpring.vel = 0;
        } else {
          const [sv, sw, sMoved] = stepSpring(
            sepSpring.value,
            sepSpring.vel,
            sepTarget,
            reorderK,
            reorderC,
            h,
            steps,
            0.015
          );
          sepSpring.value = sv;
          sepSpring.vel = sw;
          if (sMoved) anyMoving = true;
        }
      }

      const magXform = computeDockMagnificationShifts(p.entries, p.baseSize, restOuterSpan, frameSizes);
      lastFrameSizesRef.current = frameSizes;
      lastXformRef.current = magXform;

      const combinedDelta = applyDomTransforms(
        p,
        restCenters,
        separatorRestCenters,
        restOuterSpan,
        frameSizes,
        magXform,
        dragShifts.spanDelta,
        externalGapCenter
      );
      totalDeltaRef.current = combinedDelta;

      if (pointerPosRef.current.inside && !dragLock && !p.hasActiveMenu) {
        if (effectiveInside) {
          const postHover = resolveHoveredDockSlot({
            entries: p.entries,
            restCenters,
            separatorRestCenters,
            itemShifts: magXform.itemShifts,
            separatorShifts: magXform.separatorShifts,
            itemSizes: frameSizes,
            baseSize: p.baseSize,
            restOuterSpan,
            totalDelta: magXform.totalDelta,
            pointerOffsetPx: rawOffset,
            inwardCrossPastCapsulePx,
          });
          setHoveredSlotSync(postHover.slotId);
        } else {
          setHoveredSlotSync(null);
        }
      } else if (dragLock) {
        setHoveredSlotSync(null);
      }

      if (hoveredSlotIdRef.current) {
        syncHoverPillPosition(hoveredSlotIdRef.current);
      }

      const deltaChanged = Math.abs(combinedDelta - lastReportedDeltaRef.current) > 0.01;
      const insideChanged = effectiveInside !== lastReportedEffectiveInsideRef.current;
      if (
        (onClickThroughRectsChange || onGlassCapsuleRectChange) &&
        (anyMoving || pointerPosRef.current.inside || deltaChanged || insideChanged)
      ) {
        lastReportedDeltaRef.current = combinedDelta;
        lastReportedEffectiveInsideRef.current = effectiveInside;
        reportRegions(combinedDelta);
      }

      if (anyMoving) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    const syncTransformsNow = () => {
      if (!alive) return;
      const p = latestPropsRef.current;
      const { restCenters, separatorRestCenters, restOuterSpan } = computeDockRestCenters(
        p.entries,
        p.baseSize
      );
      const frameSizes = new Map<string, number>();
      for (const entry of p.entries) {
        if (entry.type !== "item") continue;
        const st = getMotion(entry.item.slotId, p.baseSize);
        if (st.size < p.baseSize) st.size = p.baseSize;
        frameSizes.set(entry.item.slotId, Math.max(p.baseSize, st.size));
      }

      const curDrag = dragRef.current;
      const curExt = externalDragRef.current;
      const dragMode: "none" | "reorder-pinned" | "promote-running" | "remove-slot" | "external-pin" =
        curDrag?.active
          ? curDrag.sourceItem.section === "pinned"
            ? "reorder-pinned"
            : curDrag.overPinnedZone
              ? "promote-running"
              : curDrag.clearOfDock || dragSourcePresenceRef.current.value < 0.999
                ? "remove-slot"
                : "none"
          : curExt.active && curExt.phase === "app-pin"
            ? "external-pin"
            : "none";
      const dragShifts = computeDockDragShifts({
        entries: p.entries,
        baseSize: p.baseSize,
        mode: dragMode,
        sourceSlotId: curDrag?.active ? curDrag.sourceSlotId : null,
        targetPinnedIndex: curDrag?.active ? curDrag.targetPinnedIndex : curExt.targetPinnedIndex,
        sourcePresence: dragSourcePresenceRef.current.value,
        insertGapOpen: externalGapOpenRef.current.value,
      });

      const externalGapCenter =
        curExt.active && curExt.phase === "app-pin"
          ? computeExternalPinGapCenter(p.entries, restCenters, p.baseSize, curExt.targetPinnedIndex)
          : null;
      if (externalGapCenter === null) {
        externalPreviewPosRef.current.initialized = false;
      } else if (curExt.overPinZone && !externalPreviewPosRef.current.initialized) {
        externalPreviewPosRef.current = {
          value: externalGapCenter,
          vel: 0,
          initialized: true,
        };
      }

      const magXform = computeDockMagnificationShifts(p.entries, p.baseSize, restOuterSpan, frameSizes);
      lastFrameSizesRef.current = frameSizes;
      lastXformRef.current = magXform;

      const combinedDelta = applyDomTransforms(
        p,
        restCenters,
        separatorRestCenters,
        restOuterSpan,
        frameSizes,
        magXform,
        dragShifts.spanDelta,
        externalGapCenter
      );
      totalDeltaRef.current = combinedDelta;
      lastReportedDeltaRef.current = combinedDelta;
      if (hoveredSlotIdRef.current) {
        syncHoverPillPosition(hoveredSlotIdRef.current);
      }
    };

    const wake = () => {
      if (!alive || rafRef.current) return;
      lastTime = performance.now();
      rafRef.current = requestAnimationFrame(tick);
    };

    syncTransformsNowRef.current = syncTransformsNow;
    wakeRef.current = wake;
    wake();

    return () => {
      alive = false;
      syncTransformsNowRef.current = null;
      wakeRef.current = null;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [
    bridge,
    closeActiveGhost,
    enqueueGhostMove,
    measureRestCapsuleRect,
    onClickThroughRectsChange,
    reportRegions,
    setHoveredSlotSync,
    syncHoverPillPosition,
  ]);

  // Wake animation loop whenever inputs or settings change
  useEffect(() => {
    wakeRef.current?.();
  }, [entries, settings, launchingSlotIds, flashingSlotIds, dragUi, externalDragActive, externalPreviewApp]);

  // Sync live companion backdrop blur while sliding in and reset hover state when hidden
  const prevHiddenRef = useRef<boolean>(isDockHidden);
  useEffect(() => {
    const wasHidden = prevHiddenRef.current;
    prevHiddenRef.current = isDockHidden;

    if (isDockHidden) {
      pointerPosRef.current.inside = false;
      effectiveInsideRef.current = false;
      lastReportedEffectiveInsideRef.current = false;
      smoothPointerMainRef.current = null;
      setHoveredSlotSync(null);
      return;
    }

    if (!wasHidden || !onGlassCapsuleRectChange || reduceMotion) return;

    let alive = true;
    let rafId = 0;
    const startedAt = performance.now();
    const shellEl = shellRef.current;

    const stopLoop = () => {
      alive = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (shellEl) {
        shellEl.removeEventListener("transitionend", onTransitionEnd);
      }
    };

    const onTransitionEnd = (ev: TransitionEvent) => {
      if (ev.target === shellEl && ev.propertyName === "transform") {
        reportRegions();
        stopLoop();
      }
    };

    if (shellEl) {
      shellEl.addEventListener("transitionend", onTransitionEnd);
    }

    const step = () => {
      if (!alive) return;
      reportRegions();
      if (performance.now() - startedAt < 450) {
        rafId = requestAnimationFrame(step);
      } else {
        stopLoop();
      }
    };
    rafId = requestAnimationFrame(step);

    return () => {
      stopLoop();
    };
  }, [isDockHidden, onGlassCapsuleRectChange, reduceMotion, reportRegions, setHoveredSlotSync]);

  useEffect(() => {
    onDraggingChange?.(isAnyDragActive);
  }, [isAnyDragActive, onDraggingChange]);

  // Auto-hide hover reveal management (sandbox + native)
  useEffect(() => {
    if (!isHiddenMode) {
      setAutoHideVisible(true);
      return;
    }
    if (edgeRevealActive || hoveredSlotId || activeMenu || isAnyDragActive) {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setAutoHideVisible(true);
    } else if (!pointerPosRef.current.inside) {
      if (hideTimerRef.current === null) {
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          setAutoHideVisible(false);
        }, MOTION_TIMINGS.dockAutoHide.hideDelayMs);
      }
    }
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [activeMenu, edgeRevealActive, hoveredSlotId, isAnyDragActive, isHiddenMode]);

  // Shared helper for finding document drop slot (live visual center + size)
  const findFileDropSlotAtPoint = useCallback((clientX: number, clientY: number): DockSlotItem | null => {
    const p = latestPropsRef.current;
    const capRect = restCapRectRef.current ?? measureRestCapsuleRect();
    if (!capRect) return null;
    const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
    const capCenterMain = p.vertical
      ? capRect.top + capRect.height / 2
      : capRect.left + capRect.width / 2;
    const pointerMain = p.vertical ? clientY : clientX;
    const pointerCross = p.vertical ? clientX : clientY;
    const capCrossMin = p.vertical ? capRect.left - 18 : capRect.top - 22;
    const capCrossMax = p.vertical
      ? capRect.left + capRect.width + 18
      : capRect.top + capRect.height + 14;
    if (pointerCross < capCrossMin || pointerCross > capCrossMax) return null;

    for (const entry of p.entries) {
      if (entry.type !== "item") continue;
      const rc = restCenters.get(entry.item.slotId);
      if (rc === undefined) continue;
      const st = motionMapRef.current.get(entry.item.slotId);
      const magShift = lastXformRef.current.itemShifts.get(entry.item.slotId) ?? 0;
      const center = capCenterMain + rc + magShift + (st?.layoutShift ?? 0);
      const sz = lastFrameSizesRef.current.get(entry.item.slotId) ?? p.baseSize;
      if (Math.abs(pointerMain - center) <= sz * 0.5 + 6) {
        return entry.item;
      }
    }
    return null;
  }, [measureRestCapsuleRect]);

  const filterUnpinnedResolvedApps = useCallback((apps: ResolvedDropApp[]): ResolvedDropApp[] => {
    const p = latestPropsRef.current;
    const currentPinned = p.entries
      .filter((e): e is { type: "item"; item: DockSlotItem } => e.type === "item" && e.item.section === "pinned")
      .map((e) => e.item);
    const seen: ResolvedDropApp[] = [];
    for (const app of apps) {
      if (!app.isPinnableApp) continue;
      if (
        currentPinned.some((pin) =>
          matchesExactPinRecord(
            { exePath: pin.exePath, aumid: pin.aumid, args: pin.args },
            { exePath: app.exePath, aumid: app.aumid, args: app.args }
          )
        )
      ) {
        continue;
      }
      if (
        seen.some((prev) =>
          matchesExactPinRecord(
            { exePath: prev.exePath, aumid: prev.aumid, args: prev.args },
            { exePath: app.exePath, aumid: app.aumid, args: app.args }
          )
        )
      ) {
        continue;
      }
      seen.push(app);
    }
    return seen;
  }, []);

  const isPointInExternalCapsuleBand = useCallback(
    (clientX: number, clientY: number, capRect: { left: number; top: number; width: number; height: number } | null): boolean => {
      if (!capRect) return false;
      const backingRaw = backingRef.current?.getBoundingClientRect();
      const visualLeft = backingRaw && backingRaw.width > 0 ? Math.min(capRect.left, backingRaw.left) : capRect.left;
      const visualRight =
        backingRaw && backingRaw.width > 0
          ? Math.max(capRect.left + capRect.width, backingRaw.right)
          : capRect.left + capRect.width;
      const visualTop = backingRaw && backingRaw.height > 0 ? Math.min(capRect.top, backingRaw.top) : capRect.top;
      const visualBottom =
        backingRaw && backingRaw.height > 0
          ? Math.max(capRect.top + capRect.height, backingRaw.bottom)
          : capRect.top + capRect.height;

      return (
        clientX >= visualLeft - 28 &&
        clientX <= visualRight + 28 &&
        clientY >= visualTop - 30 &&
        clientY <= visualBottom + 24
      );
    },
    []
  );

  const evaluateExternalDragPoint = useCallback(
    (clientX: number, clientY: number) => {
      const ext = externalDragRef.current;
      ext.pointerX = clientX;
      ext.pointerY = clientY;
      if (!ext.active) return;

      const p = latestPropsRef.current;
      const capRect = restCapRectRef.current ?? measureRestCapsuleRect();
      if (!capRect) return;

      const inCapsuleBand = isPointInExternalCapsuleBand(clientX, clientY, capRect);

      if (ext.phase === "app-pin") {
        setDropTargetSlotId(null);

        // If inspection confirmed all dropped apps are already pinned, don't open a gap
        if (ext.inspectionResolved && ext.hasAnyPinnableApp && ext.resolvedNewApps.length === 0) {
          ext.overPinZone = false;
          wakeRef.current?.();
          return;
        }

        const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
        const capCenterMain = p.vertical
          ? capRect.top + capRect.height / 2
          : capRect.left + capRect.width / 2;
        const pointerMain = p.vertical ? clientY : clientX;
        const pointerCenterOffset = pointerMain - capCenterMain;

        // Exclude Trash end of Dock from pin-insertion zone
        const trashRest = restCenters.get(TRASH_SLOT_ID);
        const trashBoundary =
          trashRest !== undefined ? trashRest - p.baseSize * 0.55 : Number.POSITIVE_INFINITY;

        if (inCapsuleBand && pointerCenterOffset < trashBoundary) {
          const pinnedRestCenters: number[] = [];
          for (const e of p.entries) {
            if (e.type === "item" && e.item.section === "pinned") {
              pinnedRestCenters.push(restCenters.get(e.item.slotId) ?? 0);
            }
          }
          const slotPitch = p.baseSize + DOCK_METRICS.capsuleGap;
          ext.overPinZone = true;
          ext.targetPinnedIndex = computeDragTargetPinnedIndex({
            pinnedRestCenters,
            pointerCenterOffset,
            slotPitch,
            currentTargetIndex: ext.targetPinnedIndex,
            mode: "insert",
            hysteresisRatio: 0.06,
          });
        } else {
          ext.overPinZone = false;
        }
        wakeRef.current?.();
        return;
      }

      ext.overPinZone = false;
      const hit = findFileDropSlotAtPoint(clientX, clientY);
      setDropTargetSlotId(hit && hit.kind !== "trash" ? hit.slotId : null);
      wakeRef.current?.();
    },
    [findFileDropSlotAtPoint, isPointInExternalCapsuleBand, measureRestCapsuleRect]
  );

  // Tauri native file & app shortcut drag-drop listener
  useEffect(() => {
    if (!bridge.isNative) return;
    let alive = true;
    let unlisten: (() => void) | null = null;

    void bridge
      .onNativeFileDrop((ev) => {
        if (!alive) return;
        const dpr = window.devicePixelRatio || 1;
        const cx = ev.x / dpr;
        const cy = ev.y / dpr;
        const ext = externalDragRef.current;

        if (ev.phase === "leave") {
          ext.generation += 1;
          ext.active = false;
          ext.overPinZone = false;
          ext.paths = [];
          ext.inspectPromise = null;
          ext.inspectionResolved = false;
          ext.resolvedNewApps = [];
          ext.hasAnyPinnableApp = false;
          externalPreviewPosRef.current.initialized = false;
          setExternalPreviewApp(null);
          setExternalDragActive(false);
          setDropTargetSlotId(null);
          wakeRef.current?.();
          return;
        }

        if (ev.phase === "enter") {
          if (
            ext.active &&
            ev.paths.length === ext.paths.length &&
            ev.paths.every((path, idx) => path === ext.paths[idx])
          ) {
            setAutoHideVisible(true);
            evaluateExternalDragPoint(cx, cy);
            return;
          }

          const nextGen = ext.generation + 1;
          const tentativeAppPin = ev.paths.some(isLikelyPinnableAppPath);
          const inspectPromise =
            ev.paths.length > 0 ? bridge.inspectDropPaths(ev.paths).catch(() => [] as ResolvedDropApp[]) : null;

          ext.generation = nextGen;
          ext.active = true;
          ext.phase = tentativeAppPin ? "app-pin" : "file-open";
          ext.paths = ev.paths;
          ext.inspectPromise = inspectPromise;
          ext.inspectionResolved = false;
          ext.resolvedNewApps = [];
          ext.hasAnyPinnableApp = tentativeAppPin;
          ext.overPinZone = false;
          externalPreviewPosRef.current.initialized = false;
          setExternalPreviewApp(null);
          setExternalDragActive(true);
          setHoveredSlotSync(null);
          setAutoHideVisible(true);
          evaluateExternalDragPoint(cx, cy);

          if (inspectPromise) {
            void inspectPromise.then((resolved) => {
              if (!alive || externalDragRef.current.generation !== nextGen) return;
              externalDragRef.current.inspectPromise = null;
              externalDragRef.current.inspectionResolved = true;
              const anyPinnable = resolved.some((r) => r.isPinnableApp);
              const pinnableNew = filterUnpinnedResolvedApps(resolved);
              externalDragRef.current.hasAnyPinnableApp = anyPinnable;
              externalDragRef.current.resolvedNewApps = pinnableNew;
              externalDragRef.current.phase = anyPinnable ? "app-pin" : "file-open";
              setExternalPreviewApp(pinnableNew[0] ?? null);
              evaluateExternalDragPoint(
                externalDragRef.current.pointerX,
                externalDragRef.current.pointerY
              );
            });
          }
          return;
        }

        if (ev.phase === "over") {
          if (!ext.active) {
            ext.active = true;
            setExternalDragActive(true);
          }
          setAutoHideVisible(true);
          evaluateExternalDragPoint(cx, cy);
          return;
        }

        if (ev.phase === "drop") {
          const dropGen = ext.generation;
          const dropPaths = ev.paths.length > 0 ? ev.paths : ext.paths;
          const pendingInspect =
            ext.inspectPromise ??
            (dropPaths.length > 0
              ? bridge.inspectDropPaths(dropPaths).catch(() => [] as ResolvedDropApp[])
              : Promise.resolve([] as ResolvedDropApp[]));
          const fallbackTargetIdx = ext.targetPinnedIndex;

          void pendingInspect.then((resolved) => {
            if (!alive) return;
            if (externalDragRef.current.generation !== dropGen && externalDragRef.current.active) {
              return;
            }
            const anyPinnable = resolved.some((r) => r.isPinnableApp);
            const pinnableNew = filterUnpinnedResolvedApps(resolved);

            const p = latestPropsRef.current;
            const capRect = restCapRectRef.current ?? measureRestCapsuleRect();
            const dropInCapsuleBand = isPointInExternalCapsuleBand(cx, cy, capRect);
            const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
            const trashRest = restCenters.get(TRASH_SLOT_ID);
            const capCenterMain = capRect
              ? p.vertical
                ? capRect.top + capRect.height / 2
                : capRect.left + capRect.width / 2
              : 0;
            const pointerOffset = (p.vertical ? cy : cx) - capCenterMain;
            const overTrash = trashRest !== undefined && pointerOffset >= trashRest - p.baseSize * 0.55;

            externalDragRef.current.generation += 1;
            externalDragRef.current.active = false;
            externalDragRef.current.overPinZone = false;
            externalDragRef.current.paths = [];
            externalDragRef.current.inspectPromise = null;
            externalDragRef.current.inspectionResolved = false;
            externalDragRef.current.resolvedNewApps = [];
            externalDragRef.current.hasAnyPinnableApp = false;
            externalPreviewPosRef.current.initialized = false;
            setExternalPreviewApp(null);
            setExternalDragActive(false);
            setDropTargetSlotId(null);

            if (anyPinnable) {
              // Pin external app(s) WITHOUT launching; never fall through to onDropFiles
              if (pinnableNew.length > 0 && dropInCapsuleBand && !overTrash) {
                for (const app of pinnableNew) {
                  const key = canonicalAppKey(app.exePath, app.aumid);
                  if (key) cameFromExternalDropKeysRef.current.add(key);
                  if (app.id) cameFromExternalDropKeysRef.current.add(`pin:${app.id}`);
                }
                onPinExternalApps?.(pinnableNew, fallbackTargetIdx);
              }
              wakeRef.current?.();
              return;
            }

            const hit = findFileDropSlotAtPoint(cx, cy);
            if (hit && hit.kind !== "trash" && dropPaths.length > 0) {
              onDropFiles(hit, dropPaths);
            }
            wakeRef.current?.();
          });
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });

    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [
    bridge,
    evaluateExternalDragPoint,
    filterUnpinnedResolvedApps,
    findFileDropSlotAtPoint,
    isPointInExternalCapsuleBand,
    measureRestCapsuleRect,
    onDropFiles,
    onPinExternalApps,
    setHoveredSlotSync,
  ]);

  // Pointer drag reorder (smooth horizontal rail without lifting) & drag-out Remove handler
  const handleSlotPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    item: DockSlotItem
  ) => {
    if (event.button !== 0 || item.kind === "finder" || item.kind === "trash") return;
    if (activeMenu) onDismissMenu();

    const buttonEl = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;

    const capRect0 = restCapRectRef.current ?? measureRestCapsuleRect();
    const { restCenters: restCenters0 } = computeDockRestCenters(entries, baseSize);
    const capCenterMain0 = capRect0
      ? vertical
        ? capRect0.top + capRect0.height / 2
        : capRect0.left + capRect0.width / 2
      : 0;
    const itemRestCenter0 = restCenters0.get(item.slotId) ?? 0;
    const currentLiveShift0 =
      (lastXformRef.current.itemShifts.get(item.slotId) ?? 0) +
      (motionMapRef.current.get(item.slotId)?.layoutShift ?? 0);
    const pointerMain0 = vertical ? startY : startX;
    const grabMainOffset = pointerMain0 - capCenterMain0 - (itemRestCenter0 + currentLiveShift0);
    const size0 = lastFrameSizesRef.current.get(item.slotId) ?? baseSize;
    const archLift0 = computeDockMagnificationArchLift(size0, baseSize);
    const st0 = motionMapRef.current.get(item.slotId);
    const liveVisualLift0 =
      archLift0 + (st0?.lift ?? 0) + (st0?.crossOffset ?? 0) + (size0 - baseSize) * 0.5;
    const restCrossCenter0 = capRect0
      ? position === "bottom"
        ? capRect0.top + DOCK_METRICS.capsulePaddingY + baseSize * 0.5
        : position === "left"
          ? capRect0.left + padIndicatorEdge + baseSize * 0.5
          : capRect0.left + capRect0.width - padIndicatorEdge - baseSize * 0.5
      : position === "bottom"
        ? startY
        : startX;
    const rawStartLiftFromRest =
      position === "bottom"
        ? restCrossCenter0 - startY
        : position === "left"
          ? startX - restCrossCenter0
          : restCrossCenter0 - startX;
    const grabCrossOffset = capRect0
      ? Math.max(
          -baseSize * 0.45,
          Math.min(baseSize * 0.45, (rawStartLiftFromRest - liveVisualLift0) * (baseSize / Math.max(1, size0)))
        )
      : 0;

    const pinnedList0 = entries
      .filter((e): e is { type: "item"; item: DockSlotItem } => e.type === "item" && e.item.section === "pinned")
      .map((e) => e.item);
    const initialPinnedIndex = Math.max(
      0,
      pinnedList0.findIndex((p) => p.slotId === item.slotId)
    );

    const initial: ActiveDragState = {
      pointerId,
      sourceSlotId: item.slotId,
      sourceItem: item,
      startX,
      startY,
      currentX: startX,
      currentY: startY,
      grabMainOffset,
      grabCrossOffset,
      active: false,
      targetPinnedIndex: initialPinnedIndex,
      overPinnedZone: false,
      clearOfDock: false,
    };
    dragRef.current = initial;

    const onMove = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur || ev.pointerId !== cur.pointerId) return;

      measureRestCapsuleRect();
      const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
      if (!cur.active && dist < MOTION_TIMINGS.dockDrag.startThresholdPx) return;

      const justActivated = !cur.active;
      if (justActivated) {
        try {
          buttonEl.setPointerCapture(cur.pointerId);
        } catch {
          // Pointer capture may not be active in synthetic jsdom tests
        }
        cur.active = true;
        const p0 = latestPropsRef.current;
        if (bridge.isNative && p0.windowBounds) {
          if (dragGhostSeqRef.current !== null || returningGhostSlotIdRef.current !== null) {
            closeActiveGhost();
          }
          const ghostGen = ++dragGhostGenRef.current;
          dragGhostOpeningRef.current = true;
          dragGhostReadyRef.current = false;
          dragGhostVisibleRef.current = false;
          const cap0 = restCapRectRef.current ?? measureRestCapsuleRect();
          const dpr = window.devicePixelRatio || 1;
          const { restCenters: rc0 } = computeDockRestCenters(p0.entries, p0.baseSize);
          const itemRc0 = rc0.get(item.slotId) ?? 0;
          const stStart = motionMapRef.current.get(item.slotId);
          const szStart = lastFrameSizesRef.current.get(item.slotId) ?? p0.baseSize;
          const archStart = computeDockMagnificationArchLift(szStart, p0.baseSize);
          const initPos = cap0
            ? computeSlotScreenCenter({
                capRect: cap0,
                position: p0.position,
                baseSize: p0.baseSize,
                mainCenterOffset: itemRc0 + (stStart?.layoutShift ?? 0),
                totalCrossLift: archStart + (stStart?.lift ?? 0) + (stStart?.crossOffset ?? 0),
                tileSpan: szStart * (stStart?.extraScale ?? 1),
                windowBounds: p0.windowBounds,
                dpr,
              })
            : {
                screenX: Math.round(p0.windowBounds.left + ev.clientX * dpr),
                screenY: Math.round(p0.windowBounds.top + ev.clientY * dpr),
              };
          void bridge
            .openDockDragGhost({
              slotId: item.slotId,
              kind: item.kind,
              label: item.kind === "trash" ? t("dock.trash") : item.label,
              iconKey: item.iconKey,
              iconDataUrl: item.iconDataUrl,
              iconFullBleed: item.iconFullBleed,
              trashFull: item.trashFull,
              sizePx: Math.round(p0.baseSize * MOTION_TIMINGS.dockDrag.liftedScale),
              screenX: initPos.screenX,
              screenY: initPos.screenY,
              scale: dpr,
              theme: p0.theme,
              showRemove: false,
              removePillBelow: false,
            })
            .then((seq) => {
              if (
                dragGhostGenRef.current !== ghostGen ||
                (!dragRef.current?.active && returningGhostSlotIdRef.current !== item.slotId)
              ) {
                void bridge.closeDockDragGhost(seq).catch(() => {});
                return;
              }
              dragGhostOpeningRef.current = false;
              dragGhostSeqRef.current = seq;
              if (readyGhostSeqsRef.current.has(seq)) {
                dragGhostReadyRef.current = true;
              }
              wakeRef.current?.();
            })
            .catch(() => {
              if (dragGhostGenRef.current === ghostGen) {
                dragGhostOpeningRef.current = false;
              }
            });
        }
      }

      cur.currentX = ev.clientX;
      cur.currentY = ev.clientY;
      pointerPosRef.current = { x: ev.clientX, y: ev.clientY, inside: true };

      const p = latestPropsRef.current;
      const capRect = restCapRectRef.current ?? measureRestCapsuleRect() ?? {
        left: 0,
        top: 0,
        width: window.innerWidth,
        height: window.innerHeight,
      };
      const capBox = {
        left: capRect.left,
        top: capRect.top,
        right: capRect.left + capRect.width,
        bottom: capRect.top + capRect.height,
      };

      const prevClear = cur.clearOfDock;
      const canRemove = item.kind === "app" && (item.isPinned || item.isRecent);
      const clear = canRemove
        ? isDragClearOfDock(ev.clientX, ev.clientY, capBox, p.position, p.baseSize)
        : false;
      cur.clearOfDock = clear;

      const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
      const pinnedRestCenters: number[] = [];
      for (const e of p.entries) {
        if (e.type === "item" && e.item.section === "pinned") {
          pinnedRestCenters.push(restCenters.get(e.item.slotId) ?? 0);
        }
      }
      const capCenterMain = p.vertical
        ? capRect.top + capRect.height / 2
        : capRect.left + capRect.width / 2;
      const pointerMain = p.vertical ? ev.clientY : ev.clientX;
      const pointerCenterOffset = pointerMain - capCenterMain - cur.grabMainOffset;
      const slotPitch = p.baseSize + DOCK_METRICS.capsuleGap;

      if (item.section === "pinned") {
        if (!clear) {
          cur.targetPinnedIndex = computeDragTargetPinnedIndex({
            pinnedRestCenters,
            pointerCenterOffset,
            slotPitch,
            currentTargetIndex: cur.targetPinnedIndex,
            mode: "reorder",
            hysteresisRatio: MOTION_TIMINGS.dockDrag.reorderHysteresisRatio,
          });
        }
        cur.overPinnedZone = false;
      } else {
        const finderRest = restCenters.get(p.entries[0]?.type === "item" ? p.entries[0].item.slotId : "") ?? 0;
        const zoneMin =
          pinnedRestCenters.length > 0
            ? pinnedRestCenters[0]! - slotPitch * 0.65
            : finderRest + slotPitch * 0.35;
        const zoneMax =
          pinnedRestCenters.length > 0
            ? pinnedRestCenters[pinnedRestCenters.length - 1]! + slotPitch * 0.65
            : finderRest + slotPitch * 1.4;
        const rawCross = toCrossLift(ev.clientX - cur.startX, ev.clientY - cur.startY, p.position);
        const removeThreshold = Math.max(44, Math.round(p.baseSize * 0.78));
        const inZone =
          !clear &&
          pointerCenterOffset >= zoneMin &&
          pointerCenterOffset <= zoneMax &&
          rawCross < removeThreshold;
        cur.overPinnedZone = inZone;
        if (inZone) {
          cur.targetPinnedIndex = computeDragTargetPinnedIndex({
            pinnedRestCenters,
            pointerCenterOffset,
            slotPitch,
            currentTargetIndex: cur.targetPinnedIndex,
            mode: "insert",
            hysteresisRatio: MOTION_TIMINGS.dockDrag.reorderHysteresisRatio,
          });
        }
      }

      if (justActivated || prevClear !== clear) {
        setDragUiSync({
          sourceSlotId: item.slotId,
          clearOfDock: clear,
          removePillBelow: dragUiRef.current?.removePillBelow,
        });
      }
      setHoveredSlotSync(null);
      wakeRef.current?.();
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      try {
        if (buttonEl.hasPointerCapture?.(pointerId)) {
          buttonEl.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore release errors when pointer capture was not active
      }

      measureRestCapsuleRect();
      const cur = dragRef.current;
      dragRef.current = null;
      setDragUiSync(null);

      if (!cur || !cur.active) return;

      suppressClickSlotRef.current = item.slotId;
      window.setTimeout(() => {
        if (suppressClickSlotRef.current === item.slotId) {
          suppressClickSlotRef.current = null;
        }
      }, 200);

      pointerPosRef.current = { x: ev.clientX, y: ev.clientY, inside: !cur.clearOfDock };

      const p = latestPropsRef.current;
      const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
      const st = motionMapRef.current.get(item.slotId);
      const restC = restCenters.get(item.slotId) ?? 0;
      const visualCenterOffset = restC + (st?.layoutShift ?? 0);
      const visualCrossOffset = st?.crossOffset ?? 0;
      const visualScale = st?.extraScale ?? 1;

      if (cur.clearOfDock && (item.isPinned || item.isRecent)) {
        const clampedPoofX = Math.max(44, Math.min(window.innerWidth - 44, ev.clientX));
        const clampedPoofY = Math.max(44, Math.min(window.innerHeight - 44, ev.clientY));
        const ghostSeq = dragGhostSeqRef.current;
        if (bridge.isNative && p.windowBounds && dragGhostVisibleRef.current && ghostSeq !== null) {
          const capRect = restCapRectRef.current ?? measureRestCapsuleRect();
          const dpr = window.devicePixelRatio || 1;
          const sz = lastFrameSizesRef.current.get(item.slotId) ?? p.baseSize;
          const archLiftLive = computeDockMagnificationArchLift(sz, p.baseSize);
          if (capRect) {
            const { screenX, screenY } = computeSlotScreenCenter({
              capRect,
              position: p.position,
              baseSize: p.baseSize,
              mainCenterOffset: visualCenterOffset,
              totalCrossLift: archLiftLive + (st?.lift ?? 0) + visualCrossOffset,
              tileSpan: sz * visualScale,
              windowBounds: p.windowBounds,
              dpr,
            });
            enqueueGhostMove(ghostSeq, screenX, screenY);
          }
          void bridge.updateDockDragGhost(ghostSeq, false, false, true).catch(() => {});
          detachGhostRefs();
          recentlyPoofedSlotIdsRef.current.add(item.slotId);
          onRemovePinned(item, clampedPoofX, clampedPoofY, true);
        } else {
          closeActiveGhost();
          recentlyPoofedSlotIdsRef.current.add(item.slotId);
          onRemovePinned(item, clampedPoofX, clampedPoofY, false);
        }
        wakeRef.current?.();
        return;
      }

      if (
        bridge.isNative &&
        p.windowBounds &&
        dragGhostVisibleRef.current &&
        dragGhostSeqRef.current !== null &&
        !cur.overPinnedZone &&
        Math.abs(st?.crossOffset ?? 0) > 24
      ) {
        returningGhostSlotIdRef.current = item.slotId;
        if (dragGhostLastStateRef.current?.showRemove) {
          dragGhostLastStateRef.current = { showRemove: false, removePillBelow: false };
          void bridge.updateDockDragGhost(dragGhostSeqRef.current, false, false, false).catch(() => {});
        }
      } else {
        closeActiveGhost();
      }

      if (item.section === "pinned") {
        const currentPinnedIds = p.entries
          .filter((e): e is { type: "item"; item: DockSlotItem } => e.type === "item" && e.item.section === "pinned")
          .map((e) => e.item.slotId);
        const fromIdx = currentPinnedIds.indexOf(item.slotId);
        const clampedTarget = Math.max(0, Math.min(currentPinnedIds.length - 1, cur.targetPinnedIndex));
        if (fromIdx >= 0 && clampedTarget !== fromIdx) {
          pendingDropSettleRef.current = {
            matchKey: item.slotId,
            appKey: canonicalAppKey(item.exePath, item.aumid),
            visualCenterOffset,
            visualCrossOffset,
            visualScale,
          };
          onReorderPinned(item.slotId, clampedTarget);
        }
        wakeRef.current?.();
        return;
      }

      if (cur.overPinnedZone) {
        pendingDropSettleRef.current = {
          matchKey: null,
          appKey: canonicalAppKey(item.exePath, item.aumid),
          visualCenterOffset,
          visualCrossOffset,
          visualScale,
        };
        onReorderPinned(item.slotId, cur.targetPinnedIndex);
      }
      wakeRef.current?.();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Edge hover sensor for sandbox mode
  const handleSensorEnter = () => {
    if (!isHiddenMode) return;
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      setAutoHideVisible(true);
    }, MOTION_TIMINGS.dockAutoHide.revealDelayMs);
  };

  const handleSensorLeave = () => {
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (isHiddenMode && !pointerPosRef.current.inside && !isAnyDragActive && !activeMenu) {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = null;
        setAutoHideVisible(false);
      }, MOTION_TIMINGS.dockAutoHide.hideDelayMs);
    }
  };

  // Browser sandbox HTML5 external drag-and-drop handlers (app pinning + file drop)
  const handleCapsuleDragEnter = (ev: React.DragEvent<HTMLDivElement>) => {
    if (bridge.isNative) return;
    ev.preventDefault();
    html5DragDepthRef.current += 1;
    const types = Array.from(ev.dataTransfer?.types ?? []);
    const isAppDrag = types.includes("text/ggshell-app-path");
    const appPath = isAppDrag ? ev.dataTransfer?.getData("text/ggshell-app-path") ?? "" : "";
    const ext = externalDragRef.current;
    if (!ext.active) {
      const nextGen = ext.generation + 1;
      ext.generation = nextGen;
      ext.active = true;
      ext.phase = isAppDrag ? "app-pin" : "file-open";
      ext.hasAnyPinnableApp = isAppDrag;
      ext.resolvedNewApps = [];
      ext.inspectPromise = null;
      ext.inspectionResolved = false;
      ext.overPinZone = false;
      externalPreviewPosRef.current.initialized = false;
      setExternalPreviewApp(
        isAppDrag && !appPath
          ? {
              sourcePath: "",
              isPinnableApp: true,
              id: "external-preview",
              label: "App",
              exePath: "",
              aumid: "",
              args: "",
              iconDataUrl: null,
              iconFullBleed: true,
            }
          : null
      );
      if (appPath) {
        void bridge
          .inspectDropPaths([appPath])
          .then((resolved) => {
            if (externalDragRef.current.generation !== nextGen) return;
            const pinnableNew = filterUnpinnedResolvedApps(resolved);
            externalDragRef.current.inspectionResolved = true;
            externalDragRef.current.resolvedNewApps = pinnableNew;
            setExternalPreviewApp(pinnableNew[0] ?? null);
          })
          .catch(() => {});
      }
      setExternalDragActive(true);
      setHoveredSlotSync(null);
      setAutoHideVisible(true);
    } else if (isAppDrag) {
      ext.phase = "app-pin";
      ext.hasAnyPinnableApp = true;
    }
    evaluateExternalDragPoint(ev.clientX, ev.clientY);
  };

  const handleCapsuleDragOver = (ev: React.DragEvent<HTMLDivElement>) => {
    if (bridge.isNative) return;
    ev.preventDefault();
    const types = Array.from(ev.dataTransfer?.types ?? []);
    const isAppDrag = types.includes("text/ggshell-app-path");
    const ext = externalDragRef.current;
    if (!ext.active) {
      ext.generation += 1;
      ext.active = true;
      ext.phase = isAppDrag ? "app-pin" : "file-open";
      ext.hasAnyPinnableApp = isAppDrag;
      ext.inspectPromise = null;
      ext.resolvedNewApps = [];
      ext.inspectionResolved = false;
      ext.overPinZone = false;
      setExternalDragActive(true);
    }
    evaluateExternalDragPoint(ev.clientX, ev.clientY);
  };

  const handleCapsuleDragLeave = (ev: React.DragEvent<HTMLDivElement>) => {
    if (bridge.isNative) return;
    html5DragDepthRef.current = Math.max(0, html5DragDepthRef.current - 1);
    const related = ev.relatedTarget as Node | null;
    if (related && ev.currentTarget.contains(related)) return;
    const r = ev.currentTarget.getBoundingClientRect();
    const stillInsideRect =
      ev.clientX > r.left - 4 &&
      ev.clientX < r.right + 4 &&
      ev.clientY > r.top - 4 &&
      ev.clientY < r.bottom + 4;
    if (html5DragDepthRef.current > 0 && stillInsideRect) return;

    html5DragDepthRef.current = 0;
    const ext = externalDragRef.current;
    ext.generation += 1;
    ext.active = false;
    ext.overPinZone = false;
    ext.inspectPromise = null;
    ext.inspectionResolved = false;
    ext.resolvedNewApps = [];
    ext.hasAnyPinnableApp = false;
    externalPreviewPosRef.current.initialized = false;
    setExternalPreviewApp(null);
    setExternalDragActive(false);
    setDropTargetSlotId(null);
    wakeRef.current?.();
  };

  const handleCapsuleDrop = (ev: React.DragEvent<HTMLDivElement>) => {
    if (bridge.isNative) return;
    ev.preventDefault();
    html5DragDepthRef.current = 0;

    const appPath = ev.dataTransfer?.getData("text/ggshell-app-path") ?? "";
    const mockFile = ev.dataTransfer?.getData("text/ggshell-file") ?? "";
    const dropFiles: string[] = [];
    if (ev.dataTransfer?.files?.length) {
      for (let i = 0; i < ev.dataTransfer.files.length; i += 1) {
        const f = ev.dataTransfer.files.item(i);
        if (f) dropFiles.push(f.name);
      }
    }

    const ext = externalDragRef.current;
    const dropGen = ext.generation;
    const targetIdx = ext.targetPinnedIndex;
    const cx = ev.clientX;
    const cy = ev.clientY;

    const candidatePaths = appPath ? [appPath] : mockFile ? [mockFile] : dropFiles;
    if (candidatePaths.length === 0) {
      ext.generation += 1;
      ext.active = false;
      ext.overPinZone = false;
      ext.inspectPromise = null;
      ext.inspectionResolved = false;
      ext.resolvedNewApps = [];
      ext.hasAnyPinnableApp = false;
      externalPreviewPosRef.current.initialized = false;
      setExternalPreviewApp(null);
      setExternalDragActive(false);
      setDropTargetSlotId(null);
      wakeRef.current?.();
      return;
    }

    if (appPath || candidatePaths.some(isLikelyPinnableAppPath)) {
      void bridge.inspectDropPaths(candidatePaths).then((resolved) => {
        if (externalDragRef.current.generation !== dropGen) return;

        const anyPinnable = resolved.some((r) => r.isPinnableApp);
        const pinnableNew = filterUnpinnedResolvedApps(resolved);

        const p = latestPropsRef.current;
        const capRect = restCapRectRef.current ?? measureRestCapsuleRect();
        const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
        const trashRest = restCenters.get(TRASH_SLOT_ID);
        const capCenterMain = capRect
          ? p.vertical
            ? capRect.top + capRect.height / 2
            : capRect.left + capRect.width / 2
          : 0;
        const pointerOffset = (p.vertical ? cy : cx) - capCenterMain;
        const overTrash = trashRest !== undefined && pointerOffset >= trashRest - p.baseSize * 0.55;

        externalDragRef.current.generation += 1;
        externalDragRef.current.active = false;
        externalDragRef.current.overPinZone = false;
        externalDragRef.current.inspectPromise = null;
        externalDragRef.current.inspectionResolved = false;
        externalDragRef.current.resolvedNewApps = [];
        externalDragRef.current.hasAnyPinnableApp = false;
        externalPreviewPosRef.current.initialized = false;
        setExternalPreviewApp(null);
        setExternalDragActive(false);
        setDropTargetSlotId(null);

        if (anyPinnable) {
          if (pinnableNew.length > 0 && !overTrash) {
            for (const app of pinnableNew) {
              const key = canonicalAppKey(app.exePath, app.aumid);
              if (key) cameFromExternalDropKeysRef.current.add(key);
              if (app.id) cameFromExternalDropKeysRef.current.add(`pin:${app.id}`);
            }
            onPinExternalApps?.(pinnableNew, targetIdx);
          }
          wakeRef.current?.();
          return;
        }
        const hit = findFileDropSlotAtPoint(cx, cy);
        if (hit && hit.kind !== "trash") {
          onDropFiles(hit, candidatePaths);
        }
        wakeRef.current?.();
      });
      return;
    }

    ext.generation += 1;
    ext.active = false;
    ext.overPinZone = false;
    ext.inspectPromise = null;
    ext.inspectionResolved = false;
    ext.resolvedNewApps = [];
    ext.hasAnyPinnableApp = false;
    externalPreviewPosRef.current.initialized = false;
    setExternalPreviewApp(null);
    setExternalDragActive(false);
    setDropTargetSlotId(null);

    const hit = findFileDropSlotAtPoint(cx, cy);
    if (hit && hit.kind !== "trash") {
      onDropFiles(hit, candidatePaths);
    }
    wakeRef.current?.();
  };

  const shellStyle = {
    "--dock-base": `${baseSize}px`,
    "--dock-thickness": `${thickness}px`,
    "--dock-pad-main": `${padMain}px`,
    "--dock-pad-cross-lead": `${padCrossLead}px`,
    "--dock-pad-indicator": `${padIndicatorEdge}px`,
    "--dock-gap": `${DOCK_METRICS.capsuleGap}px`,
    "--dock-radius": `${capsuleRadius}px`,
    "--dock-sep-len": `${Math.round(baseSize * DOCK_METRICS.separatorHeightRatio)}px`,
  } as CSSProperties;

  const hoverThemeClass = theme === "light" ? "gg-dock-pill--light" : "gg-dock-pill--dark";
  const dockThemeClass = theme === "dark" ? "gg-theme-dark" : "gg-theme-light";
  const hoveredItem = useMemo(() => {
    if (!hoveredSlotId) return null;
    const found = entries.find((e) => e.type === "item" && e.item.slotId === hoveredSlotId);
    return found && found.type === "item" ? found.item : null;
  }, [entries, hoveredSlotId]);

  return (
    <>
      {embedded && isHiddenMode && (
        <div
          className={`gg-dock-edge-sensor gg-dock-edge-sensor--${position} gg-dock-edge-sensor--embedded`}
          onPointerEnter={handleSensorEnter}
          onPointerLeave={handleSensorLeave}
        />
      )}

      <div
        ref={shellRef}
        className={`gg-dock-anchor gg-dock-anchor--${position} ${dockThemeClass} ${
          embedded ? "gg-dock-anchor--embedded" : ""
        } ${isDockHidden ? "gg-dock-anchor--hidden" : ""}`}
        style={shellStyle}
      >
        <div
          ref={capsuleRef}
          className={`gg-dock-capsule gg-dock-capsule--${position}`}
          role="toolbar"
          aria-label={t("dock.aria.toolbar")}
          aria-orientation={vertical ? "vertical" : "horizontal"}
          onPointerMove={(e) => {
            pointerPosRef.current = { x: e.clientX, y: e.clientY, inside: true };
            setAutoHideVisible(true);
            wakeRef.current?.();
          }}
          onPointerEnter={(e) => {
            pointerPosRef.current = { x: e.clientX, y: e.clientY, inside: true };
            effectiveInsideRef.current = true;
            smoothPointerMainRef.current = vertical ? e.clientY : e.clientX;
            if (hideTimerRef.current !== null) {
              window.clearTimeout(hideTimerRef.current);
              hideTimerRef.current = null;
            }
            setAutoHideVisible(true);
            reportRegions();
            wakeRef.current?.();
          }}
          onPointerLeave={() => {
            pointerPosRef.current.inside = false;
            effectiveInsideRef.current = false;
            smoothPointerMainRef.current = null;
            setHoveredSlotSync(null);
            reportRegions();
            wakeRef.current?.();
            if (isHiddenMode && !isAnyDragActive && !activeMenu) {
              if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
              hideTimerRef.current = window.setTimeout(() => {
                hideTimerRef.current = null;
                setAutoHideVisible(false);
              }, MOTION_TIMINGS.dockAutoHide.hideDelayMs);
            }
          }}
          onDragEnter={handleCapsuleDragEnter}
          onDragOver={handleCapsuleDragOver}
          onDragLeave={handleCapsuleDragLeave}
          onDrop={handleCapsuleDrop}
        >
          {/* Unclipped Liquid Glass backing behind icons */}
          <div ref={backingRef} className="gg-dock-glass-backing" style={{ borderRadius: `${capsuleRadius}px` }}>
            <LiquidGlassSurface
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              kind="dock"
              backdropMode={embedded ? "dom-refraction" : "native-transparent"}
              wallpaperLuminance={wallpaperLuminance}
              width="100%"
              height="100%"
              borderRadius={capsuleRadius}
            />
          </div>

          {/* Transparent pointer hit-shield spanning magnified gaps & arch lift so sweep never drops mid-dock */}
          <div
            ref={hitShieldRef}
            className={`gg-dock-hit-shield gg-dock-hit-shield--${position}`}
            aria-hidden="true"
          />

          {/* Non-interactive exiting ghosts when an icon is unpinned/removed via context menu */}
          {exitingGhosts.map((ghost) => {
            const tx =
              position === "bottom"
                ? `calc(-50% + ${ghost.centerOffset.toFixed(2)}px)`
                : "0px";
            const ty =
              position === "bottom"
                ? "0px"
                : `calc(-50% + ${ghost.centerOffset.toFixed(2)}px)`;
            return (
              <div
                key={ghost.key}
                className={`gg-dock-exiting-ghost gg-dock-exiting-ghost--${position}`}
                style={
                  {
                    width: `${baseSize}px`,
                    height: `${baseSize}px`,
                    "--exit-tx": tx,
                    "--exit-ty": ty,
                  } as CSSProperties
                }
                aria-hidden="true"
              >
                <DockSlotIcon item={ghost.item} size={baseSize} />
              </div>
            );
          })}

          {/* Live external app drop preview inside the opening Dock gap before LMB release */}
          {externalDragActive && externalPreviewApp ? (
            <div
              ref={externalPreviewRef}
              data-testid="dock-external-drop-preview"
              className={`gg-dock-drop-preview gg-dock-drop-preview--${position}`}
              style={{ width: `${baseSize}px`, height: `${baseSize}px` }}
              aria-hidden="true"
            >
              <DockSlotIcon
                item={{
                  kind: "app",
                  label: externalPreviewApp.label,
                  iconKey: externalPreviewApp.iconKey,
                  iconDataUrl: externalPreviewApp.iconDataUrl,
                  iconFullBleed: externalPreviewApp.iconFullBleed,
                }}
                size={baseSize}
              />
            </div>
          ) : null}

          <div className={`gg-dock-track gg-dock-track--${position}`}>
            {entries.map((entry) => {
              if (entry.type === "separator") {
                return (
                  <span
                    key={entry.id}
                    ref={(el) => {
                      if (el) separatorRefs.current.set(entry.id, el);
                      else separatorRefs.current.delete(entry.id);
                    }}
                    className={`gg-dock-separator gg-dock-separator--${position}`}
                    aria-hidden="true"
                  />
                );
              }

              const { item } = entry;
              const isDraggingThis = dragUi?.sourceSlotId === item.slotId;
              const showRemovePill = Boolean(isDraggingThis && dragUi?.clearOfDock);
              const indicatorStyle = settings.showIndicators
                ? resolveDockIndicatorStyle(item.indicator, theme)
                : null;
              const isDropTarget = dropTargetSlotId === item.slotId;
              const displayLabel = item.kind === "trash" ? t("dock.trash") : item.label;

              return (
                <div
                  key={item.slotId}
                  ref={(el) => {
                    if (el) itemRefs.current.set(item.slotId, el);
                    else itemRefs.current.delete(item.slotId);
                  }}
                  className={`gg-dock-slot-item gg-dock-slot-item--${position} ${
                    isDraggingThis ? "gg-dock-slot-item--dragging" : ""
                  } ${isDropTarget ? "gg-dock-slot-item--drop-target" : ""}`}
                  style={{ width: `${baseSize}px`, height: `${baseSize}px` }}
                >
                  <button
                    type="button"
                    aria-label={
                      item.indicator === "background"
                        ? t("dock.aria.runningInBackground", { label: displayLabel })
                        : displayLabel
                    }
                    className="gg-dock-slot"
                    onPointerDown={(ev) => handleSlotPointerDown(ev, item)}
                    onFocus={() => {
                      if (!pointerPosRef.current.inside && !isAnyDragActive) {
                        setHoveredSlotSync(item.slotId);
                      }
                    }}
                    onBlur={() => {
                      if (!pointerPosRef.current.inside) {
                        setHoveredSlotSync(null);
                      }
                    }}
                    onClick={() => {
                      if (suppressClickSlotRef.current === item.slotId) {
                        suppressClickSlotRef.current = null;
                        return;
                      }
                      onClickSlot(item);
                    }}
                    onContextMenu={(ev) => {
                      ev.preventDefault();
                      closeActiveGhost();
                      const rect = ev.currentTarget.getBoundingClientRect();
                      const anchorX =
                        position === "left"
                          ? rect.right
                          : position === "right"
                            ? rect.left
                            : rect.left + rect.width / 2;
                      const anchorY =
                        position === "bottom" ? rect.top : rect.top + rect.height / 2;
                      setHoveredSlotSync(null);
                      onOpenContextMenu(item, anchorX, anchorY);
                    }}
                  >
                    <span className="gg-dock-tile" style={{ width: `${baseSize}px`, height: `${baseSize}px` }}>
                      {showRemovePill ? (
                        <span
                          className={`gg-dock-remove-pill ${hoverThemeClass} ${
                            dragUi?.removePillBelow ? "gg-dock-remove-pill--below" : ""
                          }`}
                        >
                          {t("dock.remove")}
                        </span>
                      ) : null}
                      <DockSlotIcon item={item} size={baseSize} />
                    </span>
                  </button>

                  {indicatorStyle ? (
                    <span
                      className={`gg-dock-indicator gg-dock-indicator--${position}`}
                      style={{
                        width: `${indicatorStyle.sizePx}px`,
                        height: `${indicatorStyle.sizePx}px`,
                        background: indicatorStyle.background,
                        opacity: indicatorStyle.opacity,
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>

          {hoveredItem && !isAnyDragActive && !activeMenu ? (
            <span
              ref={hoverPillRef}
              className={`gg-dock-hover-pill gg-dock-hover-pill--${position} ${hoverThemeClass}`}
              role="tooltip"
            >
              <span className="gg-dock-hover-pill__title">
                {hoveredItem.kind === "trash" ? t("dock.trash") : hoveredItem.label}
              </span>
              {hoveredItem.indicator === "background" ? (
                <span className="gg-dock-hover-pill__sub">{t("dock.runningInBackground")}</span>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>

      {/* Procedural Remove Poof burst */}
      {typeof document !== "undefined"
        ? createPortal(
            <DockPoofBurstLayer bursts={poofs} reduceMotion={reduceMotion} />,
            document.body
          )
        : null}

      {/* Sandbox Context Menu Portal (in Native mode rendered via reusable Popover Tauri window) */}
      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {activeMenu ? (
                <DockContextMenu
                  key={`dock-ctx-${activeMenu.slotId}`}
                  payload={activeMenu}
                  slider={slider}
                  theme={theme}
                  reduceTransparency={reduceTransparency}
                  reduceMotion={reduceMotion}
                  onAction={onMenuAction}
                  onDismiss={onDismissMenu}
                />
              ) : null}
            </AnimatePresence>,
            shellRef.current?.closest(".gg-sandbox-page") ?? document.body
          )
        : null}
    </>
  );
}
