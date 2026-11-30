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
import { DockContextMenu } from "./DockContextMenu";
import { computeDockMagnificationShifts, isDragClearOfDock } from "./dockLayout";
import { DockPoofBurstLayer } from "./DockPoofBurst";
import { DockSlotIcon } from "./DockSlotIcon";
import type { DockRenderEntry, DockSlotItem, PoofParticleBurst } from "./dockTypes";

export interface DockWallpaperBackdrop {
  dataUrl: string;
  monLeft: number;
  monTop: number;
  monWidth: number;
  monHeight: number;
  winLeft: number;
  winTop: number;
}

export interface DockBarProps {
  entries: DockRenderEntry[];
  settings: DockSettingsState;
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  wallpaperLuminance?: number;
  nativeBackdrop?: DockWallpaperBackdrop | null;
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
  nativeBackdrop = null,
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

  const shellRef = useRef<HTMLDivElement | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const backingRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const separatorRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const restCapRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(
    null
  );
  const totalDeltaRef = useRef<number>(0);
  const pointerPosRef = useRef<{ x: number; y: number; inside: boolean }>({
    x: 0,
    y: 0,
    inside: false,
  });
  const motionMapRef = useRef<Map<string, SlotMotionState>>(new Map());
  const rafRef = useRef<number>(0);
  const wakeRef = useRef<(() => void) | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  dragRef.current = dragState;
  const suppressClickSlotRef = useRef<string | null>(null);

  const latestPropsRef = useRef({
    entries,
    position,
    vertical,
    baseSize,
    peakSize,
    magnification: settings.magnificationEnabled,
    reduceMotion,
    animateOpening: settings.animateOpeningApplications,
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
    launchingSlotIds,
    flashingSlotIds,
  };

  const measureRestCapsuleRect = useCallback(() => {
    const cap = capsuleRef.current;
    if (!cap) return null;
    const r = cap.getBoundingClientRect();
    const measured = { left: r.left, top: r.top, width: r.width, height: r.height };
    restCapRectRef.current = measured;
    return measured;
  }, []);

  // Emit interactive non-click-through rects to native Tauri shell when active
  const reportRegions = useCallback(
    (magDeltaOverride?: number) => {
      if (!onClickThroughRectsChange) return;
      const cap = capsuleRef.current;
      if (!cap) {
        onClickThroughRectsChange([]);
        return;
      }
      const hidden =
        (isFullscreenHidden && (isD3dExclusive || !edgeRevealActive)) ||
        (settings.autoHide && !autoHideVisible && !pointerPosRef.current.inside && !edgeRevealActive);
      const dpr = window.devicePixelRatio || 1;
      if (hidden) {
        // Leave a 3px thin sensor strip along screen edge (scaled to physical px) so mouse hover reveals auto-hide Dock
        if (settings.autoHide || (isFullscreenHidden && !isD3dExclusive)) {
          const w = Math.ceil(window.innerWidth * dpr);
          const h = Math.ceil(window.innerHeight * dpr);
          const strip = Math.max(2, Math.round(3 * dpr));
          if (position === "bottom") {
            onClickThroughRectsChange([{ x: 0, y: Math.max(0, h - strip), width: w, height: strip, radius: 0 }]);
          } else if (position === "left") {
            onClickThroughRectsChange([{ x: 0, y: 0, width: strip, height: h, radius: 0 }]);
          } else {
            onClickThroughRectsChange([{ x: Math.max(0, w - strip), y: 0, width: strip, height: h, radius: 0 }]);
          }
        } else {
          onClickThroughRectsChange([]);
        }
        return;
      }

      const r = restCapRectRef.current ?? measureRestCapsuleRect();
      if (!r) return;
      const halfDelta = Math.max(0, magDeltaOverride ?? totalDeltaRef.current) * 0.5;
      const rects: RegionRect[] = [];
      // Include generous interactive headroom when hovering or magnifying so magnified icon tips stay clickable
      const magHeadroom = settings.magnificationEnabled ? Math.max(0, peakSize - baseSize) + 8 : 4;
      if (position === "bottom") {
        rects.push({
          x: Math.floor((r.left - halfDelta - 8) * dpr),
          y: Math.floor((r.top - magHeadroom) * dpr),
          width: Math.ceil((r.width + halfDelta * 2 + 16) * dpr),
          height: Math.ceil((r.height + magHeadroom + 8) * dpr),
          radius: Math.round(capsuleRadius * dpr),
        });
      } else if (position === "left") {
        rects.push({
          x: Math.floor((r.left - 4) * dpr),
          y: Math.floor((r.top - halfDelta - 8) * dpr),
          width: Math.ceil((r.width + magHeadroom + 8) * dpr),
          height: Math.ceil((r.height + halfDelta * 2 + 16) * dpr),
          radius: Math.round(capsuleRadius * dpr),
        });
      } else {
        rects.push({
          x: Math.floor((r.left - magHeadroom) * dpr),
          y: Math.floor((r.top - halfDelta - 8) * dpr),
          width: Math.ceil((r.width + magHeadroom + 8) * dpr),
          height: Math.ceil((r.height + halfDelta * 2 + 16) * dpr),
          radius: Math.round(capsuleRadius * dpr),
        });
      }
      onClickThroughRectsChange(rects);
    },
    [
      autoHideVisible,
      baseSize,
      capsuleRadius,
      edgeRevealActive,
      isD3dExclusive,
      isFullscreenHidden,
      measureRestCapsuleRect,
      onClickThroughRectsChange,
      peakSize,
      position,
      settings.autoHide,
      settings.magnificationEnabled,
    ]
  );

  useLayoutEffect(() => {
    measureRestCapsuleRect();
    reportRegions();
  }, [measureRestCapsuleRect, reportRegions, entries, settings, hoveredSlotId, dragState?.active, stageBounds]);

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
      const count = p.entries.length;
      const sepCount = count - itemEntries.length;
      const totalSpan =
        itemEntries.length * p.baseSize +
        sepCount * (DOCK_METRICS.separatorWidth + DOCK_METRICS.separatorMarginX * 2) +
        Math.max(0, count - 1) * DOCK_METRICS.capsuleGap;
      const restOuterSpan = totalSpan + DOCK_METRICS.capsulePaddingX * 2;

      let cursor = -totalSpan / 2;
      const restCenters = new Map<string, number>();
      for (const entry of p.entries) {
        if (entry.type === "separator") {
          const w = DOCK_METRICS.separatorWidth + DOCK_METRICS.separatorMarginX * 2;
          cursor += w + DOCK_METRICS.capsuleGap;
        } else {
          restCenters.set(entry.item.slotId, cursor + p.baseSize / 2);
          cursor += p.baseSize + DOCK_METRICS.capsuleGap;
        }
      }

      const pointerOffset = pointerPosRef.current.inside ? pointerMain - capCenter : null;
      const steps = Math.max(1, Math.ceil(dt * 240));
      const h = dt / steps;
      const k = MOTION_SPRINGS.dockMagnify.stiffness / MOTION_SPRINGS.dockMagnify.mass;
      const c = MOTION_SPRINGS.dockMagnify.damping / MOTION_SPRINGS.dockMagnify.mass;

      let anyMoving = false;
      const frameSizes = new Map<string, number>();

      for (const { item } of itemEntries) {
        const node = itemRefs.current.get(item.slotId);
        if (!node) continue;

        const st = getMotion(item.slotId, p.baseSize);
        const restCenter = restCenters.get(item.slotId) ?? 0;
        const dist = pointerOffset === null ? null : pointerOffset - restCenter;
        const isDraggingThis = dragRef.current?.active && dragRef.current.sourceSlotId === item.slotId;

        const scaleTarget =
          isDraggingThis || !pointerPosRef.current.inside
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

        const safeSize = Math.max(DOCK_METRICS.iconSizeMin, st.size);
        frameSizes.set(item.slotId, safeSize);
      }

      const xform = computeDockMagnificationShifts(p.entries, p.baseSize, restOuterSpan, frameSizes);
      totalDeltaRef.current = xform.totalDelta;

      // Apply pure GPU transforms (translate3d / scale) with zero DOM width/height mutations
      for (const { item } of itemEntries) {
        const node = itemRefs.current.get(item.slotId);
        if (!node) continue;
        const st = getMotion(item.slotId, p.baseSize);
        const safeSize = frameSizes.get(item.slotId) ?? p.baseSize;
        const scale = safeSize / p.baseSize;
        const shift = xform.itemShifts.get(item.slotId) ?? 0;

        node.style.transform =
          Math.abs(shift) < 0.02
            ? ""
            : p.vertical
              ? `translate3d(0, ${shift.toFixed(2)}px, 0)`
              : `translate3d(${shift.toFixed(2)}px, 0, 0)`;
        node.style.setProperty("--slot-mag-lift", `${(safeSize - p.baseSize).toFixed(2)}px`);

        const tile = node.querySelector<HTMLElement>(".gg-dock-tile");
        if (tile) {
          if (p.position === "bottom") {
            tile.style.transform = `translate3d(-50%, ${-st.lift.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
          } else if (p.position === "left") {
            tile.style.transform = `translate3d(${st.lift.toFixed(2)}px, -50%, 0) scale(${scale.toFixed(4)})`;
          } else {
            tile.style.transform = `translate3d(${-st.lift.toFixed(2)}px, -50%, 0) scale(${scale.toFixed(4)})`;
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
        backingNode.style.transform =
          xform.totalDelta < 0.02
            ? ""
            : p.vertical
              ? `scale3d(1, ${xform.backingScale.toFixed(5)}, 1)`
              : `scale3d(${xform.backingScale.toFixed(5)}, 1, 1)`;
      }

      if (onClickThroughRectsChange && (anyMoving || pointerPosRef.current.inside)) {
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
  }, [measureRestCapsuleRect, onClickThroughRectsChange, reportRegions]);

  // Wake animation loop whenever inputs or settings change
  useEffect(() => {
    wakeRef.current?.();
  }, [entries, settings, launchingSlotIds, flashingSlotIds, dragState?.active]);

  // Auto-hide hover reveal management (sandbox + native)
  useEffect(() => {
    if (!settings.autoHide) {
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
  }, [activeMenu, dragState?.active, edgeRevealActive, hoveredSlotId, settings.autoHide]);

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
      setHoveredSlotId(null);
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
    if (!settings.autoHide && !isFullscreenHidden) return;
    if (isFullscreenHidden && isD3dExclusive) return;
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
  };

  const isDockHidden =
    (isFullscreenHidden && (isD3dExclusive || !edgeRevealActive)) ||
    (settings.autoHide && !autoHideVisible && !edgeRevealActive && !dragState?.active && !activeMenu);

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

  const backdropStyle: CSSProperties | undefined = nativeBackdrop
    ? {
        backgroundImage: `url("${nativeBackdrop.dataUrl}")`,
        backgroundSize: `${nativeBackdrop.monWidth}px ${nativeBackdrop.monHeight}px`,
        backgroundPosition: `${nativeBackdrop.monLeft - nativeBackdrop.winLeft}px ${nativeBackdrop.monTop - nativeBackdrop.winTop}px`,
      }
    : undefined;

  const hoverThemeClass = theme === "light" ? "gg-dock-pill--light" : "gg-dock-pill--dark";

  return (
    <>
      {(settings.autoHide || (isFullscreenHidden && !isD3dExclusive)) && (
        <div
          className={`gg-dock-edge-sensor gg-dock-edge-sensor--${position} ${
            embedded ? "gg-dock-edge-sensor--embedded" : ""
          }`}
          onPointerEnter={handleSensorEnter}
          onPointerLeave={handleSensorLeave}
        />
      )}

      <div
        ref={shellRef}
        className={`gg-dock-anchor gg-dock-anchor--${position} ${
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
            if (hideTimerRef.current !== null) {
              window.clearTimeout(hideTimerRef.current);
              hideTimerRef.current = null;
            }
            setAutoHideVisible(true);
            wakeRef.current?.();
          }}
          onPointerLeave={() => {
            pointerPosRef.current.inside = false;
            setHoveredSlotId(null);
            wakeRef.current?.();
            if (settings.autoHide && !dragRef.current?.active && !activeMenu) {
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
            {nativeBackdrop ? (
              <div
                className="gg-dock-native-wallpaper-slice"
                style={{ ...backdropStyle, borderRadius: `${capsuleRadius}px` }}
              />
            ) : null}
            <LiquidGlassSurface
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              kind="dock"
              wallpaperLuminance={wallpaperLuminance}
              width="100%"
              height="100%"
              borderRadius={capsuleRadius}
            />
          </div>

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
              const isHovered = hoveredSlotId === item.slotId && !dragState?.active;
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
                    onPointerEnter={() => {
                      if (!dragRef.current?.active) setHoveredSlotId(item.slotId);
                    }}
                    onPointerLeave={() => {
                      setHoveredSlotId((cur) => (cur === item.slotId ? null : cur));
                    }}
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
                        setHoveredSlotId(null);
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

                    {isHovered ? (
                      <span
                        className={`gg-dock-hover-pill gg-dock-hover-pill--${position} ${hoverThemeClass}`}
                        role="tooltip"
                      >
                        <span className="gg-dock-hover-pill__title">{item.label}</span>
                        {item.indicator === "background" ? (
                          <span className="gg-dock-hover-pill__sub">Running in Background</span>
                        ) : null}
                      </span>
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
