import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  DOCK_METRICS,
  computeDockMagnificationArchLift,
  computeDockMagnificationScale,
  resolveDockCapsuleRadius,
  resolveDockIndicatorStyle,
} from "../design/dock.tokens";
import type { ResolvedTheme } from "../design/glass.tokens";
import { MOTION_SPRINGS, MOTION_TIMINGS } from "../design/motion.tokens";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  DockContextMenuPayload,
  DockMenuActionEvent,
  DockSettingsState,
  RegionRect,
} from "../shared/ipc/types";
import { LiquidGlassSurface } from "../shared/ui/LiquidGlassSurface";
import {
  clampRectToViewport,
  resolveDockHiddenState,
  stripAnchorSlideTransform,
} from "./dockAutoHide";
import { DockContextMenu } from "./DockContextMenu";
import {
  computeDockMagnificationShifts,
  computeDockRestCenters,
  isDragClearOfDock,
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
  edgeRevealActive?: boolean;
  activeMenu: DockContextMenuPayload | null;
  onDismissMenu: () => void;
  onClickSlot: (item: DockSlotItem) => void;
  onOpenContextMenu: (item: DockSlotItem, anchorX: number, anchorY: number) => void;
  onMenuAction: (action: DockMenuActionEvent) => void;
  onDropFiles: (item: DockSlotItem, paths: string[]) => void;
  onReorderPinned: (sourceSlotId: string, targetPinnedIndex: number) => void;
  onRemovePinned: (item: DockSlotItem, poofX: number, poofY: number) => void;
  onClickThroughRectsChange?: (rects: RegionRect[]) => void;
  onGlassCapsuleRectChange?: (rect: RegionRect | null) => void;
  onDockRestRectChange?: (rect: RegionRect | null, pointerInsideDock: boolean) => void;
  onDraggingChange?: (dragging: boolean) => void;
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
}

interface ActiveDragState {
  sourceSlotId: string;
  sourceItem: DockSlotItem;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  active: boolean;
  targetPinnedIndex: number;
  clearOfDock: boolean;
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
  edgeRevealActive = false,
  activeMenu,
  onDismissMenu,
  onClickSlot,
  onOpenContextMenu,
  onMenuAction,
  onDropFiles,
  onReorderPinned,
  onRemovePinned,
  onClickThroughRectsChange,
  onGlassCapsuleRectChange,
  onDockRestRectChange,
  onDraggingChange,
  embedded = false,
}: DockBarProps) {
  const bridge = useMemo(() => getNativeBridge(), []);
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
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);

  const isDockHidden = resolveDockHiddenState({
    autoHide: settings.autoHide,
    isFullscreenHidden,
    isD3dExclusive,
    edgeRevealActive,
    autoHideVisible,
    isDragging: Boolean(dragState?.active),
    hasActiveMenu: Boolean(activeMenu),
    embedded,
  });
  const isHiddenMode = settings.autoHide || (isFullscreenHidden && !isD3dExclusive);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const backingRef = useRef<HTMLDivElement | null>(null);
  const hitShieldRef = useRef<HTMLDivElement | null>(null);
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
  const rafRef = useRef<number>(0);
  const wakeRef = useRef<(() => void) | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  dragRef.current = dragState;
  const suppressClickSlotRef = useRef<string | null>(null);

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
    magnification: settings.magnificationEnabled,
    reduceMotion,
    animateOpening: settings.animateOpeningApplications,
    hasActiveMenu: Boolean(activeMenu),
    isDockHidden,
    isHiddenMode,
    launchingSlotIds,
    flashingSlotIds,
  });
  latestPropsRef.current = {
    entries,
    position,
    vertical,
    baseSize,
    peakSize,
    magnification: settings.magnificationEnabled,
    reduceMotion,
    animateOpening: settings.animateOpeningApplications,
    hasActiveMenu: Boolean(activeMenu),
    isDockHidden,
    isHiddenMode,
    launchingSlotIds,
    flashingSlotIds,
  };

  const syncHoverPillPosition = useCallback(
    (slotId: string | null) => {
      const pill = hoverPillRef.current;
      if (!pill || !slotId) return;
      const p = latestPropsRef.current;
      const { restCenters } = computeDockRestCenters(p.entries, p.baseSize);
      const restCenter = restCenters.get(slotId);
      if (restCenter === undefined) return;
      const shift = lastXformRef.current.itemShifts.get(slotId) ?? 0;
      const liveCenterOffset = restCenter + shift;
      const sz = lastFrameSizesRef.current.get(slotId) ?? p.baseSize;
      const archLift = computeDockMagnificationArchLift(sz, p.baseSize);
      const hopLift = motionMapRef.current.get(slotId)?.lift ?? 0;
      const liveTopRise = Math.max(0, sz - p.baseSize) + archLift + hopLift;

      if (p.position === "bottom") {
        pill.style.transform = `translate3d(calc(-50% + ${liveCenterOffset.toFixed(2)}px), ${(-liveTopRise).toFixed(2)}px, 0)`;
      } else if (p.position === "left") {
        pill.style.transform = `translate3d(${liveTopRise.toFixed(2)}px, calc(-50% + ${liveCenterOffset.toFixed(2)}px), 0)`;
      } else {
        pill.style.transform = `translate3d(${(-liveTopRise).toFixed(2)}px, calc(-50% + ${liveCenterOffset.toFixed(2)}px), 0)`;
      }
    },
    []
  );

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
    (magDeltaOverride?: number) => {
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
      const halfDelta = Math.max(0, magDeltaOverride ?? totalDeltaRef.current) * 0.5;

      if (onDockRestRectChange) {
        const restW = r.width + (vertical ? 0 : halfDelta * 2);
        const restH = r.height + (vertical ? halfDelta * 2 : 0);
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
        onGlassCapsuleRectChange?.(null);
        onClickThroughRectsChange?.([]);
        return;
      }

      if (onGlassCapsuleRectChange) {
        if (reduceTransparency) {
          onGlassCapsuleRectChange(null);
        } else {
          const backingRaw = backingRef.current?.getBoundingClientRect();
          const hasLiveBacking = Boolean(backingRaw && backingRaw.width > 0 && backingRaw.height > 0);
          const liveRect = hasLiveBacking && backingRaw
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
          const clamped = clampRectToViewport(liveRect, window.innerWidth, window.innerHeight);
          if (!clamped) {
            onGlassCapsuleRectChange(null);
          } else {
            const physW = Math.round(clamped.width * dpr);
            const physH = Math.round(clamped.height * dpr);
            const physR = Math.min(Math.round(capsuleRadius * dpr), Math.floor(Math.min(physW, physH) / 2));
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
        const rects: RegionRect[] = [];
        // Include generous interactive headroom when hovering or magnifying so arch-lifted icon tips and labels stay clickable,
        // and extend strictly across the capsule's main-axis span to the screen edge to bridge the 8px margin.
        const magHeadroom = settings.magnificationEnabled
          ? Math.ceil(peakSize - baseSize + computeDockMagnificationArchLift(peakSize, baseSize) + 48)
          : 36;
        if (position === "bottom") {
          const yCss = r.top - magHeadroom;
          rects.push({
            x: Math.floor((r.left - halfDelta - 8) * dpr),
            y: Math.floor(yCss * dpr),
            width: Math.ceil((r.width + halfDelta * 2 + 16) * dpr),
            height: Math.ceil(Math.max(r.height + magHeadroom + 8, window.innerHeight - yCss) * dpr),
            radius: Math.round(capsuleRadius * dpr),
          });
        } else if (position === "left") {
          const rightCss = r.left + r.width + magHeadroom;
          rects.push({
            x: 0,
            y: Math.floor((r.top - halfDelta - 8) * dpr),
            width: Math.ceil(Math.max(r.width + magHeadroom + 8, rightCss) * dpr),
            height: Math.ceil((r.height + halfDelta * 2 + 16) * dpr),
            radius: Math.round(capsuleRadius * dpr),
          });
        } else {
          const xCss = r.left - magHeadroom;
          rects.push({
            x: Math.floor(xCss * dpr),
            y: Math.floor((r.top - halfDelta - 8) * dpr),
            width: Math.ceil(Math.max(r.width + magHeadroom + 8, window.innerWidth - xCss) * dpr),
            height: Math.ceil((r.height + halfDelta * 2 + 16) * dpr),
            radius: Math.round(capsuleRadius * dpr),
          });
        }
        onClickThroughRectsChange(rects);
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
      peakSize,
      position,
      reduceTransparency,
      settings.magnificationEnabled,
      vertical,
    ]
  );

  useLayoutEffect(() => {
    measureRestCapsuleRect();
    reportRegions();
  }, [measureRestCapsuleRect, reportRegions, entries, settings, hoveredSlotId, dragState?.active, stageBounds]);

  useLayoutEffect(() => {
    syncHoverPillPosition(hoveredSlotId);
  }, [hoveredSlotId, entries, position, baseSize, syncHoverPillPosition]);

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

  // Unified spring magnification + launch/attention hop animation loop
  useEffect(() => {
    let alive = true;
    let lastTime = performance.now();

    const getMotion = (slotId: string, base: number): SlotMotionState => {
      let st = motionMapRef.current.get(slotId);
      if (!st) {
        st = {
          size: base,
          velocity: 0,
          lift: 0,
          rise: 0,
          launchVel: 0,
          gravity: 0,
          hopping: false,
          nextHopAt: 0,
        };
        motionMapRef.current.set(slotId, st);
      }
      return st;
    };

    const startHop = (st: SlotMotionState, heightPx: number, durationMs: number) => {
      const durSec = durationMs / 1000;
      st.gravity = (8 * heightPx) / (durSec * durSec);
      st.launchVel = (st.gravity * durSec) / 2;
      st.rise = st.launchVel;
      st.hopping = true;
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

      // Compute uniform rest positions so wave curve never feeds back jitter into neighbor targets
      const { restCenters, separatorRestCenters, restOuterSpan } = computeDockRestCenters(
        p.entries,
        p.baseSize
      );

      const rawOffset = pointerMain - capCenter;
      const inwardCrossPastCapsulePx =
        p.position === "bottom"
          ? capRect.top - pointerPosRef.current.y
          : p.position === "left"
            ? pointerPosRef.current.x - (capRect.left + capRect.width)
            : capRect.left - pointerPosRef.current.x;

      const hasValidCapRect = capRect.width > 0 && capRect.height > 0;
      let effectiveInside = pointerPosRef.current.inside && !dragRef.current?.active;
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
      const k = MOTION_SPRINGS.dockMagnify.stiffness / MOTION_SPRINGS.dockMagnify.mass;
      const c = MOTION_SPRINGS.dockMagnify.damping / MOTION_SPRINGS.dockMagnify.mass;

      const frameSizes = new Map<string, number>();

      for (const { item } of itemEntries) {
        const node = itemRefs.current.get(item.slotId);
        if (!node) continue;

        const st = getMotion(item.slotId, p.baseSize);
        const restCenter = restCenters.get(item.slotId) ?? 0;
        const dist = focusOffset === null ? null : focusOffset - restCenter;
        const isDraggingThis = dragRef.current?.active && dragRef.current.sourceSlotId === item.slotId;

        const scaleTarget =
          isDraggingThis || focusOffset === null
            ? 1
            : computeDockMagnificationScale(dist, p.baseSize, p.peakSize, p.magnification);
        const targetSize = p.baseSize * scaleTarget;

        // Trigger launch or attention bounce cadence
        const wantsLaunchHop =
          p.animateOpening && !p.reduceMotion && p.launchingSlotIds.has(item.slotId);
        const wantsFlashHop = !p.reduceMotion && p.flashingSlotIds.has(item.slotId);

        if ((wantsLaunchHop || wantsFlashHop) && !st.hopping && now >= st.nextHopAt) {
          const hopH = wantsLaunchHop
            ? MOTION_TIMINGS.dockLaunchBounce.hopHeightPx
            : MOTION_TIMINGS.dockAttentionBounce.hopHeightPx;
          const hopDur = wantsLaunchHop
            ? MOTION_TIMINGS.dockLaunchBounce.hopDurationMs
            : MOTION_TIMINGS.dockAttentionBounce.hopDurationMs;
          startHop(st, hopH, hopDur);
          st.nextHopAt =
            now +
            hopDur +
            (wantsLaunchHop ? MOTION_TIMINGS.dockLaunchBounce.pauseBetweenHopsMs : 1400);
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
            st.velocity = (st.velocity + h * k * (targetSize - st.size)) / (1 + h * c + h * h * k);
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

        const safeSize = Math.max(p.baseSize, st.size);
        frameSizes.set(item.slotId, safeSize);
      }

      const xform = computeDockMagnificationShifts(p.entries, p.baseSize, restOuterSpan, frameSizes);
      totalDeltaRef.current = xform.totalDelta;
      lastFrameSizesRef.current = frameSizes;
      lastXformRef.current = xform;

      // Apply pure GPU transforms (translate3d / scale) with zero DOM width/height mutations
      let maxTopRise = 0;
      for (const { item } of itemEntries) {
        const node = itemRefs.current.get(item.slotId);
        if (!node) continue;
        const st = getMotion(item.slotId, p.baseSize);
        const safeSize = frameSizes.get(item.slotId) ?? p.baseSize;
        const scale = safeSize / p.baseSize;
        const shift = xform.itemShifts.get(item.slotId) ?? 0;
        const archLift = computeDockMagnificationArchLift(safeSize, p.baseSize);
        const totalCrossLift = archLift + st.lift;
        const topRise = Math.max(0, safeSize - p.baseSize) + totalCrossLift;
        if (topRise > maxTopRise) maxTopRise = topRise;

        node.style.transform =
          Math.abs(shift) < 0.02
            ? ""
            : p.vertical
              ? `translate3d(0, ${shift.toFixed(2)}px, 0)`
              : `translate3d(${shift.toFixed(2)}px, 0, 0)`;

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

      for (const [sepId, sepShift] of xform.separatorShifts) {
        const sepNode = separatorRefs.current.get(sepId);
        if (!sepNode) continue;
        sepNode.style.transform =
          Math.abs(sepShift) < 0.02
            ? ""
            : p.vertical
              ? `translate3d(0, ${sepShift.toFixed(2)}px, 0)`
              : `translate3d(${sepShift.toFixed(2)}px, 0, 0)`;
      }

      const backingNode = backingRef.current;
      if (backingNode) {
        if (xform.totalDelta < 0.02) {
          backingNode.style.left = "0px";
          backingNode.style.right = "0px";
          backingNode.style.top = "0px";
          backingNode.style.bottom = "0px";
          backingNode.style.transform = "";
        } else if (p.vertical) {
          const expand = `${(-xform.totalDelta * 0.5).toFixed(2)}px`;
          backingNode.style.top = expand;
          backingNode.style.bottom = expand;
          backingNode.style.left = "0px";
          backingNode.style.right = "0px";
          backingNode.style.transform = "";
        } else {
          const expand = `${(-xform.totalDelta * 0.5).toFixed(2)}px`;
          backingNode.style.left = expand;
          backingNode.style.right = expand;
          backingNode.style.top = "0px";
          backingNode.style.bottom = "0px";
          backingNode.style.transform = "";
        }
      }

      const hitShieldNode = hitShieldRef.current;
      if (hitShieldNode) {
        if (effectiveInside && (xform.totalDelta > 0.05 || maxTopRise > 0.5)) {
          const thicknessPx = p.baseSize + DOCK_METRICS.capsulePaddingY + 11;
          const mainScale = restOuterSpan > 0 ? (restOuterSpan + xform.totalDelta + 12) / restOuterSpan : 1;
          const crossScale = thicknessPx > 0 ? (thicknessPx + maxTopRise + 10) / thicknessPx : 1;
          hitShieldNode.style.transform = p.vertical
            ? `scale3d(${crossScale.toFixed(4)}, ${mainScale.toFixed(4)}, 1)`
            : `scale3d(${mainScale.toFixed(4)}, ${crossScale.toFixed(4)}, 1)`;
        } else {
          hitShieldNode.style.transform = "";
        }
      }

      if (pointerPosRef.current.inside && !dragRef.current?.active && !p.hasActiveMenu) {
        if (effectiveInside) {
          const postHover = resolveHoveredDockSlot({
            entries: p.entries,
            restCenters,
            separatorRestCenters,
            itemShifts: xform.itemShifts,
            separatorShifts: xform.separatorShifts,
            itemSizes: frameSizes,
            baseSize: p.baseSize,
            restOuterSpan,
            totalDelta: xform.totalDelta,
            pointerOffsetPx: rawOffset,
            inwardCrossPastCapsulePx,
          });
          setHoveredSlotSync(postHover.slotId);
        } else {
          setHoveredSlotSync(null);
        }
      }
      if (hoveredSlotIdRef.current) {
        syncHoverPillPosition(hoveredSlotIdRef.current);
      }

      const deltaChanged = Math.abs(xform.totalDelta - lastReportedDeltaRef.current) > 0.01;
      if (
        (onClickThroughRectsChange || onGlassCapsuleRectChange) &&
        (anyMoving || pointerPosRef.current.inside || deltaChanged)
      ) {
        lastReportedDeltaRef.current = xform.totalDelta;
        reportRegions(xform.totalDelta);
      }

      if (anyMoving) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (!alive || rafRef.current) return;
      lastTime = performance.now();
      rafRef.current = requestAnimationFrame(tick);
    };

    wakeRef.current = wake;
    wake();

    return () => {
      alive = false;
      wakeRef.current = null;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [measureRestCapsuleRect, onClickThroughRectsChange, reportRegions, setHoveredSlotSync, syncHoverPillPosition]);

  // Wake animation loop whenever inputs or settings change
  useEffect(() => {
    wakeRef.current?.();
  }, [entries, settings, launchingSlotIds, flashingSlotIds, dragState?.active]);

  // Sync live companion backdrop blur while sliding in and reset hover state when hidden
  const prevHiddenRef = useRef<boolean>(isDockHidden);
  useEffect(() => {
    const wasHidden = prevHiddenRef.current;
    prevHiddenRef.current = isDockHidden;

    if (isDockHidden) {
      pointerPosRef.current.inside = false;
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
  }, [isDockHidden, onGlassCapsuleRectChange, reduceMotion, reportRegions]);

  useEffect(() => {
    onDraggingChange?.(Boolean(dragState?.active));
  }, [dragState?.active, onDraggingChange]);

  // Auto-hide hover reveal management (sandbox + native)
  useEffect(() => {
    if (!isHiddenMode) {
      setAutoHideVisible(true);
      return;
    }
    if (edgeRevealActive || hoveredSlotId || activeMenu || dragState?.active) {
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
  }, [activeMenu, dragState?.active, edgeRevealActive, hoveredSlotId, isHiddenMode]);

  // Tauri native file drop listener
  useEffect(() => {
    if (!bridge.isNative) return;
    let alive = true;
    let unlisten: (() => void) | null = null;

    const findSlotAtPoint = (clientX: number, clientY: number): DockSlotItem | null => {
      for (const entry of latestPropsRef.current.entries) {
        if (entry.type !== "item") continue;
        const el = itemRefs.current.get(entry.item.slotId);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (clientX >= r.left - 6 && clientX <= r.right + 6 && clientY >= r.top - 16 && clientY <= r.bottom + 6) {
          return entry.item;
        }
      }
      return null;
    };

    void bridge
      .onNativeFileDrop((ev) => {
        if (!alive) return;
        const dpr = window.devicePixelRatio || 1;
        const cx = ev.x / dpr;
        const cy = ev.y / dpr;
        if (ev.phase === "leave") {
          setDropTargetSlotId(null);
          return;
        }
        const hit = findSlotAtPoint(cx, cy);
        if (ev.phase === "enter" || ev.phase === "over") {
          setDropTargetSlotId(hit && hit.kind !== "trash" ? hit.slotId : null);
          return;
        }
        if (ev.phase === "drop") {
          setDropTargetSlotId(null);
          if (hit && hit.kind !== "trash" && ev.paths.length > 0) {
            onDropFiles(hit, ev.paths);
          }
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
  }, [bridge, onDropFiles]);

  // Pointer drag reorder & drag-out Remove handler
  const computeTargetPinnedIndex = useCallback(
    (clientX: number, clientY: number): number => {
      const pinnedIds = entries
        .filter((e): e is { type: "item"; item: DockSlotItem } => e.type === "item" && e.item.section === "pinned")
        .map((e) => e.item.slotId);

      if (pinnedIds.length === 0) return 0;
      const pointerAxis = vertical ? clientY : clientX;
      let targetIdx = 0;

      for (let i = 0; i < pinnedIds.length; i += 1) {
        const sid = pinnedIds[i];
        if (!sid) continue;
        const el = itemRefs.current.get(sid);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const mid = vertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
        if (pointerAxis > mid) {
          targetIdx = i + 1;
        }
      }
      return Math.max(0, Math.min(pinnedIds.length, targetIdx));
    },
    [entries, vertical]
  );

  const handleSlotPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    item: DockSlotItem
  ) => {
    if (event.button !== 0 || item.kind === "finder" || item.kind === "trash") return;
    if (activeMenu) onDismissMenu();

    const startX = event.clientX;
    const startY = event.clientY;
    const initial: ActiveDragState = {
      sourceSlotId: item.slotId,
      sourceItem: item,
      startX,
      startY,
      currentX: startX,
      currentY: startY,
      active: false,
      targetPinnedIndex: 0,
      clearOfDock: false,
    };
    dragRef.current = initial;

    const onMove = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
      if (!cur.active && dist < 7) return;

      const capRect = capsuleRef.current?.getBoundingClientRect() ?? {
        left: 0,
        top: 0,
        right: window.innerWidth,
        bottom: window.innerHeight,
      };
      const clear =
        item.isPinned && item.kind === "app"
          ? isDragClearOfDock(ev.clientX, ev.clientY, capRect, position, baseSize)
          : false;
      const targetPinnedIndex = computeTargetPinnedIndex(ev.clientX, ev.clientY);

      const next: ActiveDragState = {
        ...cur,
        active: true,
        currentX: ev.clientX,
        currentY: ev.clientY,
        targetPinnedIndex,
        clearOfDock: clear,
      };
      dragRef.current = next;
      setDragState(next);
      setHoveredSlotSync(null);
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      const cur = dragRef.current;
      dragRef.current = null;
      setDragState(null);

      if (!cur || !cur.active) return;
      suppressClickSlotRef.current = item.slotId;
      window.setTimeout(() => {
        if (suppressClickSlotRef.current === item.slotId) {
          suppressClickSlotRef.current = null;
        }
      }, 150);

      if (cur.clearOfDock && item.isPinned) {
        onRemovePinned(item, ev.clientX, ev.clientY);
        return;
      }

      // Compute final drop slot index inside pinned section
      const pinnedCount = entries.filter(
        (e) => e.type === "item" && e.item.section === "pinned"
      ).length;
      if (item.section === "pinned") {
        const fromIdx = entries
          .filter((e): e is { type: "item"; item: DockSlotItem } => e.type === "item" && e.item.section === "pinned")
          .findIndex((e) => e.item.slotId === item.slotId);
        if (fromIdx >= 0) {
          const adjusted =
            cur.targetPinnedIndex > fromIdx
              ? cur.targetPinnedIndex - 1
              : cur.targetPinnedIndex;
          onReorderPinned(item.slotId, Math.max(0, Math.min(pinnedCount - 1, adjusted)));
        }
      } else {
        // Pinning a running/recent app only when dropped inside/near pinned area (not clear of dock)
        const capRect = capsuleRef.current?.getBoundingClientRect();
        if (
          capRect &&
          ev.clientX >= capRect.left - 18 &&
          ev.clientX <= capRect.right + 18 &&
          ev.clientY >= capRect.top - 24 &&
          ev.clientY <= capRect.bottom + 24
        ) {
          onReorderPinned(item.slotId, cur.targetPinnedIndex);
        }
      }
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
    if (isHiddenMode && !pointerPosRef.current.inside && !dragRef.current?.active && !activeMenu) {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = null;
        setAutoHideVisible(false);
      }, MOTION_TIMINGS.dockAutoHide.hideDelayMs);
    }
  };

  const pinnedItems = useMemo(
    () =>
      entries
        .filter((e): e is { type: "item"; item: DockSlotItem } => e.type === "item" && e.item.section === "pinned")
        .map((e) => e.item),
    [entries]
  );

  // Determine where a drag gap should open inside the pinned list
  const dragGapSlotIndex =
    dragState?.active && !dragState.clearOfDock ? dragState.targetPinnedIndex : null;

  const isSourcePinned = dragState?.active && dragState.sourceItem.section === "pinned";
  const draggedSourcePinnedIdx = isSourcePinned
    ? pinnedItems.findIndex((p) => p.slotId === dragState?.sourceSlotId)
    : -1;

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
          aria-label="GGShell Dock"
          aria-orientation={vertical ? "vertical" : "horizontal"}
          onPointerMove={(e) => {
            pointerPosRef.current = { x: e.clientX, y: e.clientY, inside: true };
            setAutoHideVisible(true);
            wakeRef.current?.();
          }}
          onPointerEnter={(e) => {
            pointerPosRef.current = { x: e.clientX, y: e.clientY, inside: true };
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
            smoothPointerMainRef.current = null;
            setHoveredSlotSync(null);
            reportRegions();
            wakeRef.current?.();
            if (isHiddenMode && !dragRef.current?.active && !activeMenu) {
              if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
              hideTimerRef.current = window.setTimeout(() => {
                hideTimerRef.current = null;
                setAutoHideVisible(false);
              }, MOTION_TIMINGS.dockAutoHide.hideDelayMs);
            }
          }}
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

          <div className={`gg-dock-track gg-dock-track--${position}`}>
            {entries.map((entry, idx) => {
              if (entry.type === "separator") {
                return (
                  <Fragment key={entry.id}>
                    {entry.id === "sep-left" &&
                    dragGapSlotIndex !== null &&
                    dragGapSlotIndex >= pinnedItems.length ? (
                      <span
                        className="gg-dock-drag-gap"
                        style={
                          vertical
                            ? { height: `${baseSize * 0.78}px`, width: `${baseSize}px` }
                            : { width: `${baseSize * 0.78}px`, height: `${baseSize}px` }
                        }
                      />
                    ) : null}
                    <span
                      ref={(el) => {
                        if (el) separatorRefs.current.set(entry.id, el);
                        else separatorRefs.current.delete(entry.id);
                      }}
                      className={`gg-dock-separator gg-dock-separator--${position}`}
                      aria-hidden="true"
                    />
                  </Fragment>
                );
              }

              const { item } = entry;
              const isDraggedAway =
                dragState?.active &&
                dragState.sourceSlotId === item.slotId &&
                (dragState.clearOfDock || item.section === "pinned");

              const pinnedOrdinal =
                item.section === "pinned"
                  ? pinnedItems.findIndex((p) => p.slotId === item.slotId)
                  : -1;

              const showGapBefore =
                item.section === "pinned" &&
                dragGapSlotIndex !== null &&
                pinnedOrdinal === dragGapSlotIndex &&
                (!isSourcePinned ||
                  (draggedSourcePinnedIdx !== dragGapSlotIndex &&
                    draggedSourcePinnedIdx + 1 !== dragGapSlotIndex));

              // Also handle closing gap when only Trash separator follows (no running section)
              const nextEntry = entries[idx + 1];
              const isLastBeforeRightSep =
                nextEntry?.type === "separator" &&
                nextEntry.id === "sep-right" &&
                item.section === "pinned" &&
                dragGapSlotIndex !== null &&
                dragGapSlotIndex >= pinnedItems.length;

              const indicatorStyle = settings.showIndicators
                ? resolveDockIndicatorStyle(item.indicator, theme)
                : null;
              const isDropTarget = dropTargetSlotId === item.slotId;

              return (
                <Fragment key={item.slotId}>
                  {showGapBefore ? (
                    <span
                      className="gg-dock-drag-gap"
                      style={
                        vertical
                          ? { height: `${baseSize * 0.78}px`, width: `${baseSize}px` }
                          : { width: `${baseSize * 0.78}px`, height: `${baseSize}px` }
                      }
                    />
                  ) : null}

                  <div
                    ref={(el) => {
                      if (el) itemRefs.current.set(item.slotId, el);
                      else itemRefs.current.delete(item.slotId);
                    }}
                    className={`gg-dock-slot-item gg-dock-slot-item--${position} ${
                      isDraggedAway ? "gg-dock-slot-item--dragged-hidden" : ""
                    } ${isDropTarget ? "gg-dock-slot-item--drop-target" : ""}`}
                    style={{ width: `${baseSize}px`, height: `${baseSize}px` }}
                  >
                    <button
                      type="button"
                      aria-label={
                        item.indicator === "background"
                          ? `${item.label} — Running in Background`
                          : item.label
                      }
                      className="gg-dock-slot"
                      onPointerDown={(ev) => handleSlotPointerDown(ev, item)}
                      onFocus={() => {
                        if (!pointerPosRef.current.inside && !dragRef.current?.active) {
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
                      onDragOver={(ev) => {
                        if (item.kind === "trash") return;
                        ev.preventDefault();
                        setDropTargetSlotId(item.slotId);
                      }}
                      onDragLeave={() => {
                        setDropTargetSlotId((cur) => (cur === item.slotId ? null : cur));
                      }}
                      onDrop={(ev) => {
                        ev.preventDefault();
                        setDropTargetSlotId(null);
                        if (item.kind === "trash") return;
                        const mockFile = ev.dataTransfer.getData("text/ggshell-file");
                        const fileNames: string[] = [];
                        if (mockFile) {
                          fileNames.push(mockFile);
                        } else if (ev.dataTransfer.files.length > 0) {
                          for (let i = 0; i < ev.dataTransfer.files.length; i += 1) {
                            const f = ev.dataTransfer.files.item(i);
                            if (f) fileNames.push(f.name);
                          }
                        }
                        if (fileNames.length > 0) {
                          onDropFiles(item, fileNames);
                        }
                      }}
                    >
                      <span className="gg-dock-tile" style={{ width: `${baseSize}px`, height: `${baseSize}px` }}>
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

                  {isLastBeforeRightSep ? (
                    <span
                      className="gg-dock-drag-gap"
                      style={
                        vertical
                          ? { height: `${baseSize * 0.78}px`, width: `${baseSize}px` }
                          : { width: `${baseSize * 0.78}px`, height: `${baseSize}px` }
                      }
                    />
                  ) : null}
                </Fragment>
              );
            })}
          </div>

          {hoveredItem && !dragState?.active && !activeMenu ? (
            <span
              ref={hoverPillRef}
              className={`gg-dock-hover-pill gg-dock-hover-pill--${position} ${hoverThemeClass}`}
              role="tooltip"
            >
              <span className="gg-dock-hover-pill__title">{hoveredItem.label}</span>
              {hoveredItem.indicator === "background" ? (
                <span className="gg-dock-hover-pill__sub">Running in Background</span>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>

      {/* Floating dragged icon ghost + "Remove" badge */}
      {dragState?.active && typeof document !== "undefined"
        ? createPortal(
            <div
              className="gg-dock-drag-ghost"
              style={{
                left: `${dragState.currentX}px`,
                top: `${dragState.currentY}px`,
                width: `${baseSize}px`,
                height: `${baseSize}px`,
              }}
            >
              {dragState.clearOfDock ? (
                <span className={`gg-dock-remove-pill ${hoverThemeClass}`}>Remove</span>
              ) : null}
              <DockSlotIcon item={dragState.sourceItem} size={baseSize} />
            </div>,
            document.body
          )
        : null}

      {/* Procedural Remove Poof burst */}
      {typeof document !== "undefined"
        ? createPortal(
            <DockPoofBurstLayer bursts={poofs} reduceMotion={reduceMotion} />,
            document.body
          )
        : null}

      {/* Sandbox Context Menu Portal (in Native mode rendered via reusable Popover Tauri window) */}
      {activeMenu && typeof document !== "undefined"
        ? createPortal(
            <DockContextMenu
              payload={activeMenu}
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              reduceMotion={reduceMotion}
              onAction={onMenuAction}
              onDismiss={onDismissMenu}
            />,
            shellRef.current?.closest(".gg-sandbox-page") ?? document.body
          )
        : null}
    </>
  );
}
