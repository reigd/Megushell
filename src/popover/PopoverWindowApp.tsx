import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { resolveGlassMaterial } from "../design/glass.tokens";
import { MENUBAR_METRICS } from "../design/menubar.tokens";
import {
  MOTION_TIMINGS,
  resolveJellyNativeCloseAnim,
  resolveJellyNativeOpenAnim,
} from "../design/motion.tokens";
import { DockContextMenu } from "../dock/DockContextMenu";
import { DockPoofBurstLayer } from "../dock/DockPoofBurst";
import { DockSlotIcon } from "../dock/DockSlotIcon";
import { MacMenuPanel } from "../menubar/MacMenuPanel";
import { executeMenuAction } from "../menubar/menuExecutor";
import { MenuBarStatusPopover, type FloatingGlassTileRect } from "../menubar/MenuBarPopovers";
import type { MenuActionDescriptor, TopMenuDefinition, TopMenuKey } from "../menubar/menuTypes";
import { useI18n } from "../shared/i18n";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  DockContextMenuPayload,
  DockDragGhostPayload,
  DockMenuActionEvent,
  MovableStatusItemId,
  PopoverCloseAnimSpec,
  PopoverOpenAnimSpec,
  RegionRect,
  ShellPopoverKind,
  ShellPopoverPayload,
  SystemActionKind,
  SystemStatusSnapshot,
  TrayIconAction,
  TrayIconEntry,
} from "../shared/ipc/types";

const FALLBACK_STATUS: SystemStatusSnapshot = {
  hasBattery: false,
  onAcPower: true,
  isCharging: false,
  batteryPercent: 100,
  batterySecondsRemaining: null,
  networkKind: "wifi",
  wifiSignal: 80,
  networkName: "",
  ipv4: "",
  volumeLevel: 0.7,
  volumeMuted: false,
  audioDevices: [],
  username: "User",
  osPrefers24h: false,
  inputSourceCode: "EN",
  inputSourceName: "English (US)",
  inputSources: [],
  bluetoothAvailable: false,
  bluetoothEnabled: false,
  bluetoothDevices: [],
  brightnessSupported: false,
  brightnessPercent: 100,
  media: { active: false, playing: false, title: "", artist: "", app: "" },
  nearbyShareMode: 0,
};

const isFloatingGlassPopover = (kind?: ShellPopoverKind | null): boolean => Boolean(kind);

function computeMenuPanelAnchorMetrics(payload: ShellPopoverPayload) {
  const allMenus = (payload.menuSnapshot as TopMenuDefinition[] | undefined) ?? [];
  const activeMenu = allMenus.find((m) => m.key === payload.menuKey) ?? allMenus[0];
  const hasHelpSearch = Boolean(activeMenu?.items.some((item) => item.kind === "search-header"));
  const panelWidth = hasHelpSearch ? 292 : 244;
  const dpr = payload._hostRect?.scale || window.devicePixelRatio || 1;
  const hostLeft = payload._hostRect?.left ?? 0;
  const hostWidthCss = (payload._hostRect?.width ?? 760) / dpr;
  const hostHeightCss = (payload._hostRect?.height ?? 600) / dpr;
  const rawAnchorCss = Math.round((payload.anchorScreenX - hostLeft) / dpr);
  const anchorLeftCss = Math.max(8, Math.min(hostWidthCss - panelWidth - 8, rawAnchorCss));
  const anchorTopCss = 6;
  const originXNorm = Math.max(
    0.12,
    Math.min(0.88, (rawAnchorCss - anchorLeftCss + 24) / panelWidth)
  );
  return {
    allMenus,
    activeMenu,
    panelWidth,
    dpr,
    hostWidthCss,
    hostHeightCss,
    anchorLeftCss,
    anchorTopCss,
    originXNorm,
  };
}

function computeDockOriginNorm(dockPayload: DockContextMenuPayload) {
  return {
    originXNorm:
      dockPayload.position === "left" ? 0 : dockPayload.position === "right" ? 1 : 0.5,
    originYNorm: dockPayload.position === "bottom" ? 1 : 0.5,
    dpr: dockPayload._hostRect?.scale || window.devicePixelRatio || 1,
  };
}

function computePopoverOpenAnimSpec(
  shellPayload: ShellPopoverPayload | null,
  dockPayload: DockContextMenuPayload | null,
  reduceMotion: boolean
): PopoverOpenAnimSpec | undefined {
  if (dockPayload) {
    const { originXNorm, originYNorm, dpr } = computeDockOriginNorm(dockPayload);
    return resolveJellyNativeOpenAnim("menu", {
      originXNorm,
      originYNorm,
      dpr,
      reduceMotion,
    });
  }
  if (!shellPayload || !isFloatingGlassPopover(shellPayload.kind)) {
    return undefined;
  }
  const dpr = shellPayload._hostRect?.scale || window.devicePixelRatio || 1;
  if (shellPayload.kind === "menubar-menu") {
    const { originXNorm } = computeMenuPanelAnchorMetrics(shellPayload);
    return resolveJellyNativeOpenAnim("menu", {
      originXNorm,
      originYNorm: 0,
      dpr,
      reduceMotion,
    });
  }
  return resolveJellyNativeOpenAnim("popover", {
    originXNorm: shellPayload.kind === "spotlight" ? 0.5 : 0.88,
    originYNorm: 0,
    dpr,
    reduceMotion,
  });
}

function computePopoverCloseAnimSpec(
  shellPayload: ShellPopoverPayload | null,
  dockPayload: DockContextMenuPayload | null,
  reduceMotion: boolean
): PopoverCloseAnimSpec | undefined {
  if (dockPayload) {
    const { originXNorm, originYNorm, dpr } = computeDockOriginNorm(dockPayload);
    return resolveJellyNativeCloseAnim("menu", {
      originXNorm,
      originYNorm,
      dpr,
      reduceMotion,
    });
  }
  if (!shellPayload || !isFloatingGlassPopover(shellPayload.kind)) {
    return undefined;
  }
  const dpr = shellPayload._hostRect?.scale || window.devicePixelRatio || 1;
  if (shellPayload.kind === "menubar-menu") {
    const { originXNorm } = computeMenuPanelAnchorMetrics(shellPayload);
    return resolveJellyNativeCloseAnim("menu", {
      originXNorm,
      originYNorm: 0,
      dpr,
      reduceMotion,
    });
  }
  return resolveJellyNativeCloseAnim("popover", {
    originXNorm: shellPayload.kind === "spotlight" ? 0.5 : 0.88,
    originYNorm: 0,
    dpr,
    reduceMotion,
  });
}

function applyPayloadSettingsSnapshot(payload: ShellPopoverPayload) {
  if (payload.settingsSnapshot) {
    useAppearanceStore.getState().applyShellSettings(payload.settingsSnapshot);
  }
}

export function PopoverWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const { t } = useI18n();
  const store = useAppearanceStore();

  const [dockPayload, setDockPayload] = useState<DockContextMenuPayload | null>(null);
  const [shellPayload, setShellPayload] = useState<ShellPopoverPayload | null>(null);
  const [dragGhostPayload, setDragGhostPayload] = useState<DockDragGhostPayload | null>(null);
  const [altHeld, setAltHeld] = useState(false);
  const [liveStatus, setLiveStatus] = useState<SystemStatusSnapshot>(FALLBACK_STATUS);
  const [liveTrayIcons, setLiveTrayIcons] = useState<TrayIconEntry[]>([]);
  const [revealedSeq, setRevealedSeq] = useState<number | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [prewarmDone, setPrewarmDone] = useState(false);

  const openedAtRef = useRef<number>(0);
  const statusPopoverWrapRef = useRef<HTMLDivElement | null>(null);
  const lastRectSigRef = useRef<string>("__unset__");
  const lastBlurRectsSigRef = useRef<string>("");
  const ccCssRectsRef = useRef<FloatingGlassTileRect[]>([]);
  const revealedSeqRef = useRef<number | null>(null);
  const nativeRevealedSeqRef = useRef<number | null>(null);
  const isClosingRef = useRef<boolean>(false);
  const closingSeqRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const syncFromSystemPromiseRef = useRef<Promise<void> | null>(null);
  const reduceMotionRef = useRef<boolean>(store.reduceMotion);
  reduceMotionRef.current = store.reduceMotion;
  const shellPayloadRef = useRef<ShellPopoverPayload | null>(null);
  shellPayloadRef.current = shellPayload;
  const dockPayloadRef = useRef<DockContextMenuPayload | null>(null);
  dockPayloadRef.current = dockPayload;
  const dragGhostPayloadRef = useRef<DockDragGhostPayload | null>(null);
  dragGhostPayloadRef.current = dragGhostPayload;
  const dragGhostPoofTimerRef = useRef<number | null>(null);
  const activeRevealSeq = dockPayload?._revealSeq ?? shellPayload?._revealSeq ?? null;
  const activeRevealSeqRef = useRef<number | null>(null);
  activeRevealSeqRef.current = activeRevealSeq;

  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);

  const pushClickThroughRects = useCallback(
    (rects: RegionRect[]) => {
      if (!bridge.isNative) return;
      const sig = rects.map((r) => `${r.x},${r.y},${r.width},${r.height},${r.radius}`).join("|");
      if (sig === lastRectSigRef.current) return;
      lastRectSigRef.current = sig;
      void bridge.setWindowClickThroughRects("popover", rects).catch(() => {});
    },
    [bridge]
  );

  const syncPopoverBlurAndRects = useCallback(
    (
      cssRects: FloatingGlassTileRect[],
      hostRect: ShellPopoverPayload["_hostRect"] | DockContextMenuPayload["_hostRect"] | undefined,
      active: boolean
    ): Promise<void> => {
      if (!bridge.isNative) return Promise.resolve();
      if (!active) {
        if (lastBlurRectsSigRef.current !== "disabled") {
          lastBlurRectsSigRef.current = "disabled";
          return bridge
            .syncWindowBackdropBlurRects("popover", {
              enabled: false,
              rects: [],
              blurSigma: 0,
              saturation: 1,
            })
            .catch(() => {});
        }
        return Promise.resolve();
      }

      const dpr = hostRect?.scale || window.devicePixelRatio || 1;
      const hostLeft = hostRect?.left ?? 0;
      const hostTop = hostRect?.top ?? 0;
      const localRects: RegionRect[] = cssRects.map((r) => ({
        x: Math.max(0, Math.floor(r.left * dpr)),
        y: Math.max(0, Math.floor(r.top * dpr)),
        width: Math.ceil(r.width * dpr),
        height: Math.ceil(r.height * dpr),
        radius: Math.round(r.radius * dpr),
      }));
      pushClickThroughRects(localRects);

      const mat = resolveGlassMaterial({
        slider: store.liquidGlass,
        theme: effectiveTheme,
        reduceTransparency: store.reduceTransparency,
        kind: "dock",
      });
      const blurSigma = Math.round(mat.backdropBlurSigmaPx * dpr * 100) / 100;
      const enabled = mat.refractionEnabled && mat.backdropBlurSigmaPx > 0.1 && localRects.length > 0;
      const screenRects: RegionRect[] = enabled
        ? localRects.map((r) => ({
            x: hostLeft + r.x,
            y: hostTop + r.y,
            width: r.width,
            height: r.height,
            radius: r.radius,
          }))
        : [];
      const sig = enabled
        ? `on|${screenRects.map((r) => `${r.x},${r.y},${r.width},${r.height},${r.radius}`).join("|")}|${blurSigma}|${mat.backdropSaturation}`
        : "disabled";
      if (sig === lastBlurRectsSigRef.current) return Promise.resolve();
      lastBlurRectsSigRef.current = sig;
      return bridge
        .syncWindowBackdropBlurRects("popover", {
          enabled,
          rects: screenRects,
          blurSigma: enabled ? blurSigma : 0,
          saturation: mat.backdropSaturation,
        })
        .catch(() => {});
    },
    [bridge, effectiveTheme, pushClickThroughRects, store.liquidGlass, store.reduceTransparency]
  );
  const syncPopoverBlurAndRectsRef = useRef(syncPopoverBlurAndRects);
  syncPopoverBlurAndRectsRef.current = syncPopoverBlurAndRects;

  const handleCcFloatingRects = useCallback(
    (rects: FloatingGlassTileRect[]) => {
      ccCssRectsRef.current = rects;
      if (isClosingRef.current) {
        return;
      }
      const seq = activeRevealSeqRef.current;
      if (seq !== null && revealedSeqRef.current !== seq) {
        return;
      }
      const curShell = shellPayloadRef.current;
      const curDock = dockPayloadRef.current;
      const active = Boolean(curDock) || Boolean(curShell && isFloatingGlassPopover(curShell.kind));
      const hostRect = curDock?._hostRect ?? curShell?._hostRect;
      void syncPopoverBlurAndRects(rects, hostRect, active);
    },
    [syncPopoverBlurAndRects]
  );

  const dismiss = useCallback(() => {
    const curShell = shellPayloadRef.current;
    const curDock = dockPayloadRef.current;
    if (!curShell && !curDock) {
      return;
    }
    const seq = activeRevealSeqRef.current;
    if (isClosingRef.current && closingSeqRef.current === seq) {
      return;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    const reduceMotion = useAppearanceStore.getState().reduceMotion;
    isClosingRef.current = true;
    closingSeqRef.current = seq;
    setIsClosing(true);
    pushClickThroughRects([]);

    const closeAnim = computePopoverCloseAnimSpec(curShell, curDock, reduceMotion);
    void bridge.beginCloseShellPopover(seq ?? undefined, closeAnim).catch(() => {});

    const isMenu = Boolean(curDock) || curShell?.kind === "menubar-menu";
    const closeSec = reduceMotion
      ? 0.08
      : isMenu
        ? MOTION_TIMINGS.menu.closeDurationSec
        : MOTION_TIMINGS.popover.exitDurationSec;
    const waitMs = Math.round(closeSec * 1000) + 25;

    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (activeRevealSeqRef.current !== seq) {
        return;
      }
      isClosingRef.current = false;
      closingSeqRef.current = null;
      revealedSeqRef.current = null;
      nativeRevealedSeqRef.current = null;
      setIsClosing(false);
      setRevealedSeq(null);
      setDockPayload(null);
      setShellPayload(null);
      void bridge.closePopoverWindow(seq ?? undefined);
      void bridge.closeShellPopover(seq ?? undefined);
    }, waitMs);
  }, [bridge, pushClickThroughRects]);

  useEffect(() => {
    document.body.className = "mode-overlay";
    syncFromSystemPromiseRef.current = useAppearanceStore.getState().syncFromSystem().catch(() => {});

    let alive = true;
    let unlistenDockPayload: (() => void) | null = null;
    let unlistenShellPayload: (() => void) | null = null;
    let unlistenShellCloseRequest: (() => void) | null = null;
    let unlistenShellClosed: (() => void) | null = null;
    let unlistenDragGhostPayload: (() => void) | null = null;
    let unlistenDragGhostUpdate: (() => void) | null = null;
    let unlistenDragGhostClosed: (() => void) | null = null;
    let unlistenOutsideClick: (() => void) | null = null;
    let unlistenSettings: (() => void) | null = null;
    let unlistenWin: (() => void) | null = null;
    let unlistenMenuKey: (() => void) | null = null;

    const clearDragGhostPoofTimer = () => {
      if (dragGhostPoofTimerRef.current !== null) {
        window.clearTimeout(dragGhostPoofTimerRef.current);
        dragGhostPoofTimerRef.current = null;
      }
    };

    const resetClosingState = () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      isClosingRef.current = false;
      closingSeqRef.current = null;
      revealedSeqRef.current = null;
      nativeRevealedSeqRef.current = null;
      setIsClosing(false);
      setRevealedSeq(null);
    };

    void bridge
      .onDockContextMenuPayload((next) => {
        if (!alive) return;
        clearDragGhostPoofTimer();
        setDragGhostPayload(null);
        resetClosingState();
        setPrewarmDone(true);
        openedAtRef.current = performance.now();
        lastRectSigRef.current = "__unset__";
        lastBlurRectsSigRef.current = "";
        ccCssRectsRef.current = [];
        setShellPayload(null);
        setDockPayload(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenDockPayload = fn;
      });

    void bridge
      .onShellPopoverPayload((next) => {
        if (!alive) return;
        clearDragGhostPoofTimer();
        setDragGhostPayload(null);
        resetClosingState();
        applyPayloadSettingsSnapshot(next);
        setPrewarmDone(true);
        openedAtRef.current = performance.now();
        lastRectSigRef.current = "__unset__";
        lastBlurRectsSigRef.current = "";
        ccCssRectsRef.current = [];
        setDockPayload(null);
        setShellPayload(next);
        setAltHeld(Boolean(next.altHeld));
        if (next.statusSnapshot) setLiveStatus(next.statusSnapshot);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenShellPayload = fn;
      });

    void bridge
      .onShellPopoverCloseRequest(() => {
        if (alive) {
          dismiss();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenShellCloseRequest = fn;
      });

    void bridge
      .onShellPopoverClosed(() => {
        if (alive) {
          clearDragGhostPoofTimer();
          setDragGhostPayload(null);
          resetClosingState();
          setDockPayload(null);
          setShellPayload(null);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenShellClosed = fn;
      });

    void bridge
      .onDockDragGhostPayload((next) => {
        if (!alive) return;
        clearDragGhostPoofTimer();
        resetClosingState();
        setPrewarmDone(true);
        lastRectSigRef.current = "__unset__";
        lastBlurRectsSigRef.current = "";
        ccCssRectsRef.current = [];
        setDockPayload(null);
        setShellPayload(null);
        setDragGhostPayload(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenDragGhostPayload = fn;
      });

    void bridge
      .onDockDragGhostUpdate((upd) => {
        if (!alive) return;
        setDragGhostPayload((cur) => {
          if (!cur || (cur.seq !== undefined && cur.seq !== upd.seq)) return cur;
          return {
            ...cur,
            showRemove: upd.showRemove,
            removePillBelow: upd.removePillBelow,
            poof: upd.poof,
          };
        });
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenDragGhostUpdate = fn;
      });

    void bridge
      .onDockDragGhostClosed((closedSeq) => {
        if (!alive) return;
        const cur = dragGhostPayloadRef.current;
        if (closedSeq !== null && cur?.seq !== undefined && cur.seq !== closedSeq) return;
        clearDragGhostPoofTimer();
        setDragGhostPayload(null);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenDragGhostClosed = fn;
      });

    void bridge
      .onMenuOutsideClick(() => {
        if (alive && performance.now() - openedAtRef.current > 80) {
          dismiss();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenOutsideClick = fn;
      });

    void bridge
      .onShellSettingsChanged((next) => {
        if (alive) useAppearanceStore.getState().applyShellSettings(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenSettings = fn;
      });

    void bridge
      .onMenuKey((ev) => {
        if (!alive) return;
        setAltHeld(ev.alt);
        const cur = shellPayloadRef.current;
        if (
          ev.isDown &&
          ev.vkCode === 0x1b &&
          cur &&
          cur.kind !== "menubar-menu" &&
          cur.kind !== "spotlight"
        ) {
          dismiss();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenMenuKey = fn;
      });

    void bridge
      .getPendingDockMenuPayload()
      .then((pending) => {
        if (alive && pending) {
          setPrewarmDone(true);
          openedAtRef.current = performance.now();
          if (dockPayloadRef.current === null) {
            lastRectSigRef.current = "__unset__";
            lastBlurRectsSigRef.current = "";
            ccCssRectsRef.current = [];
          }
          setDockPayload((cur) => cur ?? pending);
        }
      })
      .catch(() => {});

    void bridge
      .getPendingShellPopover()
      .then((pending) => {
        if (alive && pending) {
          applyPayloadSettingsSnapshot(pending);
          setPrewarmDone(true);
          openedAtRef.current = performance.now();
          if (shellPayloadRef.current === null) {
            lastRectSigRef.current = "__unset__";
            lastBlurRectsSigRef.current = "";
            ccCssRectsRef.current = [];
          }
          setShellPayload((cur) => cur ?? pending);
          setAltHeld(Boolean(pending.altHeld));
          if (pending.statusSnapshot) setLiveStatus(pending.statusSnapshot);
        }
      })
      .catch(() => {});

    void bridge
      .getPendingDockDragGhost()
      .then((pending) => {
        if (alive && pending) {
          setPrewarmDone(true);
          if (dragGhostPayloadRef.current === null) {
            lastRectSigRef.current = "__unset__";
            lastBlurRectsSigRef.current = "";
            ccCssRectsRef.current = [];
          }
          setDragGhostPayload((cur) => cur ?? pending);
        }
      })
      .catch(() => {});

    void bridge
      .onWindowEvent((ev) => {
        if (!alive) return;
        if (ev.kind === "input-lang") {
          void bridge
            .querySystemStatus()
            .then((fresh) => {
              if (alive) setLiveStatus(fresh);
            })
            .catch(() => {});
          return;
        }
        if (ev.kind === "foreground" && performance.now() - openedAtRef.current > 180) {
          dismiss();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenWin = fn;
      });

    return () => {
      alive = false;
      clearDragGhostPoofTimer();
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (unlistenDockPayload) unlistenDockPayload();
      if (unlistenShellPayload) unlistenShellPayload();
      if (unlistenShellCloseRequest) unlistenShellCloseRequest();
      if (unlistenShellClosed) unlistenShellClosed();
      if (unlistenDragGhostPayload) unlistenDragGhostPayload();
      if (unlistenDragGhostUpdate) unlistenDragGhostUpdate();
      if (unlistenDragGhostClosed) unlistenDragGhostClosed();
      if (unlistenOutsideClick) unlistenOutsideClick();
      if (unlistenSettings) unlistenSettings();
      if (unlistenWin) unlistenWin();
      if (unlistenMenuKey) unlistenMenuKey();
    };
  }, [bridge, dismiss]);

  // Reset native click-through cache once hidden so next open always refreshes SetWindowRgn
  useEffect(() => {
    if (!dockPayload && !shellPayload && !dragGhostPayload) {
      lastRectSigRef.current = "__unset__";
    }
  }, [dockPayload, dragGhostPayload, shellPayload]);

  useEffect(() => {
    setLiveTrayIcons(shellPayload?.trayIcons ?? []);
    if (shellPayload?.kind !== "tray-drawer") return;
    let alive = true;
    let unlisten: (() => void) | null = null;
    void bridge
      .onTrayIconsChanged(() => {
        if (!alive) return;
        void bridge
          .enumerateTrayIcons()
          .then((icons) => {
            if (alive) setLiveTrayIcons(icons);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });
    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [bridge, shellPayload?.kind, shellPayload?.trayIcons]);

  // Keep native multi-rect backdrop blur synced with floating glass popovers and Dock context menus
  useEffect(() => {
    const active = Boolean(dockPayload) || Boolean(shellPayload && isFloatingGlassPopover(shellPayload.kind));
    if (!active) {
      ccCssRectsRef.current = [];
      void syncPopoverBlurAndRects([], undefined, false);
      return;
    }
    const seq = dockPayload?._revealSeq ?? shellPayload?._revealSeq ?? null;
    if (seq !== null && revealedSeqRef.current !== seq) {
      return;
    }
    if (ccCssRectsRef.current.length > 0) {
      void syncPopoverBlurAndRects(
        ccCssRectsRef.current,
        dockPayload?._hostRect ?? shellPayload?._hostRect,
        true
      );
    }
  }, [dockPayload, shellPayload, syncPopoverBlurAndRects]);

  // Stage 1: While cloaked, wait for layout rects, sync native backdrop blur, then arm React openReady
  useEffect(() => {
    if (
      !bridge.isNative ||
      isClosing ||
      activeRevealSeq === null ||
      revealedSeqRef.current === activeRevealSeq
    ) {
      return;
    }
    let alive = true;
    let rafId = 0;
    let layoutWaitCount = 0;
    const armReactOpen = () => {
      if (!alive || isClosingRef.current || activeRevealSeqRef.current !== activeRevealSeq) return;
      revealedSeqRef.current = activeRevealSeq;
      setRevealedSeq(activeRevealSeq);
    };
    const trySyncThenArm = () => {
      if (!alive || isClosingRef.current || activeRevealSeqRef.current !== activeRevealSeq) return;
      const curDock = dockPayloadRef.current;
      const curShell = shellPayloadRef.current;
      const active = Boolean(curDock) || isFloatingGlassPopover(curShell?.kind);
      if (active && ccCssRectsRef.current.length === 0 && layoutWaitCount < 2) {
        layoutWaitCount += 1;
        rafId = window.requestAnimationFrame(trySyncThenArm);
        return;
      }
      if (active && ccCssRectsRef.current.length > 0) {
        void syncPopoverBlurAndRectsRef
          .current(ccCssRectsRef.current, curDock?._hostRect ?? curShell?._hostRect, true)
          .finally(armReactOpen);
      } else {
        armReactOpen();
      }
    };
    rafId = window.requestAnimationFrame(trySyncThenArm);
    return () => {
      alive = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [activeRevealSeq, bridge, isClosing]);

  // Stage 2: After React commits openReady = true, wait two frames so motion/react starts
  // and WebView2 prepares its first visible frame before uncloaking + starting DComp animation.
  useEffect(() => {
    if (
      !bridge.isNative ||
      isClosing ||
      activeRevealSeq === null ||
      revealedSeq !== activeRevealSeq ||
      nativeRevealedSeqRef.current === activeRevealSeq
    ) {
      return;
    }
    let alive = true;
    let raf1 = 0;
    let raf2 = 0;
    const openAnim = computePopoverOpenAnimSpec(
      shellPayloadRef.current,
      dockPayloadRef.current,
      reduceMotionRef.current
    );
    raf1 = window.requestAnimationFrame(() => {
      if (!alive || isClosingRef.current || activeRevealSeqRef.current !== activeRevealSeq) return;
      raf2 = window.requestAnimationFrame(() => {
        if (!alive || isClosingRef.current || activeRevealSeqRef.current !== activeRevealSeq) return;
        nativeRevealedSeqRef.current = activeRevealSeq;
        void bridge.revealPopoverWindow(activeRevealSeq, openAnim).catch(() => {});
      });
    });
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [activeRevealSeq, bridge, isClosing, revealedSeq]);

  // Warm WebView2's DirectWrite/Skia text compositor while cloaked at startup, then hide until first click.
  useEffect(() => {
    if (!bridge.isNative || prewarmDone || dockPayload || shellPayload || dragGhostPayload) {
      return;
    }
    let alive = true;
    let raf1 = 0;
    let raf2 = 0;
    const activeTimers = new Set<number>();

    const awaitBounded = (promise: Promise<unknown> | null | undefined, maxMs: number) => {
      if (!promise) return Promise.resolve();
      return new Promise<void>((resolve) => {
        let settled = false;
        let timerId: number | null = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (timerId !== null) {
            window.clearTimeout(timerId);
            activeTimers.delete(timerId);
            timerId = null;
          }
          resolve();
        };
        timerId = window.setTimeout(finish, maxMs);
        activeTimers.add(timerId);
        void promise.then(finish, finish);
      });
    };

    const fontsReady =
      typeof document !== "undefined" && "fonts" in document && document.fonts?.ready
        ? document.fonts.ready
        : null;

    void Promise.all([
      awaitBounded(syncFromSystemPromiseRef.current, 250),
      awaitBounded(fontsReady, 250),
    ]).then(() => {
      if (
        !alive ||
        dockPayloadRef.current ||
        shellPayloadRef.current ||
        dragGhostPayloadRef.current
      ) {
        return;
      }
      raf1 = window.requestAnimationFrame(() => {
        if (
          !alive ||
          dockPayloadRef.current ||
          shellPayloadRef.current ||
          dragGhostPayloadRef.current
        ) {
          return;
        }
        raf2 = window.requestAnimationFrame(() => {
          if (
            !alive ||
            dockPayloadRef.current ||
            shellPayloadRef.current ||
            dragGhostPayloadRef.current
          ) {
            return;
          }
          setPrewarmDone(true);
          void bridge.finishPopoverPrewarm().catch(() => {});
        });
      });
    });

    return () => {
      alive = false;
      for (const id of activeTimers) {
        window.clearTimeout(id);
      }
      activeTimers.clear();
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [bridge, dockPayload, dragGhostPayload, prewarmDone, shellPayload]);

  useEffect(() => {
    return () => {
      if (bridge.isNative) {
        void bridge
          .syncWindowBackdropBlurRects("popover", {
            enabled: false,
            rects: [],
            blurSigma: 0,
            saturation: 1,
          })
          .catch(() => {});
      }
    };
  }, [bridge]);

  // Report exact clickable bounds for single-panel right-side & Spotlight status popovers
  useEffect(() => {
    if (!shellPayload || shellPayload.kind === "menubar-menu" || isFloatingGlassPopover(shellPayload.kind)) {
      return;
    }
    const el = statusPopoverWrapRef.current;
    if (!el) return;
    const dpr = shellPayload._hostRect?.scale || window.devicePixelRatio || 1;
    const measure = () => {
      if (isClosingRef.current) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      pushClickThroughRects([
        {
          x: Math.floor(r.left * dpr),
          y: Math.floor(r.top * dpr),
          width: Math.ceil(r.width * dpr),
          height: Math.ceil(r.height * dpr),
          radius: Math.round(MENUBAR_METRICS.popoverRadius * dpr),
        },
      ]);
    };
    const raf = window.requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [liveStatus, pushClickThroughRects, shellPayload, store.showBatteryPercent]);

  const handleDockAction = (act: DockMenuActionEvent) => {
    void bridge.dispatchDockMenuAction(act).then(() => {
      dismiss();
    });
  };

  const handleShellMenuAction = useCallback(
    (action: MenuActionDescriptor) => {
      dismiss();
      void executeMenuAction(action, {
        onUpdateShellTheme: (theme) => useAppearanceStore.getState().persistShellPatch({ themePreference: theme }),
      });
    },
    [dismiss]
  );

  const handleCycleTopMenu = useCallback(
    (delta: 1 | -1) => {
      if (!shellPayload || shellPayload.kind !== "menubar-menu") return;
      const menus = (shellPayload.menuSnapshot as TopMenuDefinition[] | undefined) ?? [];
      if (menus.length === 0) return;
      const curIdx = menus.findIndex((m) => m.key === shellPayload.menuKey);
      const nextIdx = (((curIdx < 0 ? 0 : curIdx) + delta) % menus.length + menus.length) % menus.length;
      const nextMenu = menus[nextIdx];
      if (!nextMenu) return;

      const { _revealSeq: _ignoredSeq, _hostRect: _ignoredHostRect, ...restPayload } = shellPayload;
      const nextPayload: ShellPopoverPayload = {
        ...restPayload,
        menuKey: nextMenu.key as TopMenuKey,
        showHelpSearch: false,
      };
      if (!bridge.isNative) {
        setShellPayload(nextPayload);
      }
      void bridge.openShellPopover(nextPayload);
      void bridge.setMenuInteractionWatch(true, false);
    },
    [bridge, shellPayload]
  );

  // Keep drag ghost 100% click-through with zero backdrop blur and notify Dock once 2 frames commit
  const dragGhostSeq = dragGhostPayload?.seq;
  useEffect(() => {
    if (!dragGhostPayload || dragGhostSeq === undefined) return;
    void syncPopoverBlurAndRects([], undefined, false);
    pushClickThroughRects([]);
    let alive = true;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      if (!alive) return;
      raf2 = window.requestAnimationFrame(() => {
        if (!alive) return;
        void bridge.notifyDockDragGhostReady(dragGhostSeq).catch(() => {});
      });
    });
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [bridge, dragGhostPayload, dragGhostSeq, pushClickThroughRects, syncPopoverBlurAndRects]);

  const dragGhostPoof = Boolean(dragGhostPayload?.poof);
  useEffect(() => {
    if (!dragGhostPoof || dragGhostSeq === undefined) return;
    if (dragGhostPoofTimerRef.current !== null) {
      window.clearTimeout(dragGhostPoofTimerRef.current);
    }
    dragGhostPoofTimerRef.current = window.setTimeout(() => {
      dragGhostPoofTimerRef.current = null;
      setDragGhostPayload(null);
      void bridge.closeDockDragGhost(dragGhostSeq).catch(() => {});
    }, MOTION_TIMINGS.dockRemovePoof.durationMs + 80);
    return () => {
      if (dragGhostPoofTimerRef.current !== null) {
        window.clearTimeout(dragGhostPoofTimerRef.current);
        dragGhostPoofTimerRef.current = null;
      }
    };
  }, [bridge, dragGhostPoof, dragGhostSeq]);

  // 0) Floating Dock Drag Ghost + Poof (reuses Popover window without resizing Dock)
  if (dragGhostPayload) {
    const pillThemeClass =
      dragGhostPayload.theme === "light" ? "gg-dock-pill--light" : "gg-dock-pill--dark";
    return (
      <div className="gg-dock-drag-ghost-stage" aria-hidden="true">
        {dragGhostPayload.poof ? (
          <DockPoofBurstLayer
            bursts={[
              {
                id: dragGhostPayload.seq ?? 1,
                x: (window.innerWidth || 240) / 2,
                y: (window.innerHeight || 240) / 2,
              },
            ]}
            reduceMotion={store.reduceMotion}
          />
        ) : (
          <div
            className="gg-dock-drag-ghost-tile"
            style={{
              width: `${dragGhostPayload.sizePx}px`,
              height: `${dragGhostPayload.sizePx}px`,
            }}
          >
            {dragGhostPayload.showRemove ? (
              <span
                className={`gg-dock-remove-pill ${pillThemeClass} ${
                  dragGhostPayload.removePillBelow ? "gg-dock-remove-pill--below" : ""
                }`}
              >
                {t("dock.remove")}
              </span>
            ) : null}
            <DockSlotIcon
              item={{
                kind: dragGhostPayload.kind,
                label: dragGhostPayload.label,
                iconKey: dragGhostPayload.iconKey,
                iconDataUrl: dragGhostPayload.iconDataUrl ?? null,
                iconFullBleed: dragGhostPayload.iconFullBleed,
                trashFull: dragGhostPayload.trashFull,
              }}
              size={dragGhostPayload.sizePx}
            />
          </div>
        )}
      </div>
    );
  }

  // 1) M2 Dock Context Menu Popover
  if (dockPayload) {
    const dpr = dockPayload._hostRect?.scale || window.devicePixelRatio || 1;
    const hostLeft = dockPayload._hostRect?.left ?? 0;
    const hostWidthCss = dockPayload._hostRect?.width
      ? dockPayload._hostRect.width / dpr
      : window.innerWidth || 472;
    const menuWidthCss = Math.max(236, MENUBAR_METRICS.menuMinWidth);
    const reportDockPanelRects = (
      cssRects: Array<{ left: number; top: number; width: number; height: number; radius: number }>
    ) => {
      handleCcFloatingRects(cssRects);
    };

    if (dockPayload.position === "bottom") {
      const anchorCssX = dockPayload._hostRect
        ? (dockPayload.anchorScreenX - hostLeft) / dpr
        : menuWidthCss / 2 + 32;
      const clampedLeft = Math.max(32, Math.min(hostWidthCss - menuWidthCss - 32, anchorCssX - menuWidthCss / 2));
      const roomOnRight = hostWidthCss - (clampedLeft + menuWidthCss);
      const shouldFlip = roomOnRight < 236;
      const boxPosStyle: React.CSSProperties = shouldFlip
        ? {
            position: "absolute",
            bottom: "36px",
            right: `${Math.max(32, roomOnRight)}px`,
          }
        : {
            position: "absolute",
            bottom: "36px",
            left: `${clampedLeft}px`,
          };

      return (
        <div
          style={{
            width: "100vw",
            height: "100vh",
            position: "relative",
            background: "transparent",
          }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) dismiss();
          }}
        >
          <div style={boxPosStyle}>
            <DockContextMenu
              key={`${dockPayload.slotId}:${activeRevealSeq ?? 0}`}
              payload={dockPayload}
              slider={store.liquidGlass}
              theme={effectiveTheme}
              reduceTransparency={store.reduceTransparency}
              reduceMotion={store.reduceMotion}
              openReady={!bridge.isNative || revealedSeq === activeRevealSeq}
              closing={isClosing}
              backdrop={dockPayload._backdrop ?? null}
              glassBackdropMode={bridge.isNative ? "native-transparent" : "dom-refraction"}
              positionMode="fixed"
              flipped={shouldFlip}
              onPanelRectsChange={reportDockPanelRects}
              onAction={handleDockAction}
              onDismiss={dismiss}
            />
          </div>
        </div>
      );
    }

    const justifyContent = dockPayload.position === "right" ? "flex-end" : "flex-start";
    const shouldFlipSide = dockPayload.position === "right";

    return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent,
          padding: "28px 32px",
          background: "transparent",
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        <DockContextMenu
          key={`${dockPayload.slotId}:${activeRevealSeq ?? 0}`}
          payload={dockPayload}
          slider={store.liquidGlass}
          theme={effectiveTheme}
          reduceTransparency={store.reduceTransparency}
          reduceMotion={store.reduceMotion}
          openReady={!bridge.isNative || revealedSeq === activeRevealSeq}
          closing={isClosing}
          backdrop={dockPayload._backdrop ?? null}
          glassBackdropMode={bridge.isNative ? "native-transparent" : "dom-refraction"}
          positionMode="fixed"
          flipped={shouldFlipSide}
          onPanelRectsChange={reportDockPanelRects}
          onAction={handleDockAction}
          onDismiss={dismiss}
        />
      </div>
    );
  }

  // 2) M3 Menu Bar Dropdown Menu + Submenu
  if (shellPayload && shellPayload.kind === "menubar-menu") {
    const {
      allMenus,
      activeMenu,
      hostWidthCss,
      hostHeightCss,
      anchorLeftCss,
      anchorTopCss,
      originXNorm,
    } = computeMenuPanelAnchorMetrics(shellPayload);
    if (!activeMenu) return null;

    return (
      <div
        className={effectiveTheme === "dark" ? "gg-theme-dark" : "gg-theme-light"}
        style={{
          width: "100vw",
          height: "100vh",
          position: "relative",
          background: "transparent",
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        <div
          style={{
            position: "absolute",
            left: `${anchorLeftCss}px`,
            top: `${anchorTopCss}px`,
          }}
        >
          <MacMenuPanel
            key={`${activeMenu.key}:${activeRevealSeq ?? 0}`}
            menu={activeMenu}
            allMenus={allMenus}
            slider={store.liquidGlass}
            theme={effectiveTheme}
            reduceTransparency={store.reduceTransparency}
            reduceMotion={store.reduceMotion}
            openReady={!bridge.isNative || revealedSeq === activeRevealSeq}
            closing={isClosing}
            originXNorm={originXNorm}
            altHeld={altHeld}
            backdrop={shellPayload._backdrop ?? null}
            glassBackdropMode={bridge.isNative ? "native-transparent" : "dom-refraction"}
            anchorLeftCss={anchorLeftCss}
            anchorTopCss={anchorTopCss}
            boundsCss={{
              left: 8,
              top: 0,
              right: Math.max(260, hostWidthCss - 24),
              bottom: Math.max(240, hostHeightCss - 32),
            }}
            onAction={handleShellMenuAction}
            onDismiss={dismiss}
            onCycleTopMenu={handleCycleTopMenu}
            onPanelRectsChange={handleCcFloatingRects}
          />
        </div>
      </div>
    );
  }

  // 3) M3 Right-Side & Spotlight Popovers (Calendar, Network, Battery, Sound, Display, Bluetooth, Input Source, Overflow, Control Center, Spotlight)
  if (shellPayload && shellPayload.kind !== "menubar-menu") {
    const isSpotlight = shellPayload.kind === "spotlight";
    const dpr = shellPayload._hostRect?.scale || window.devicePixelRatio || 1;
    const hostLeft = shellPayload._hostRect?.left ?? 0;
    const hostWidthCss = shellPayload._hostRect?.width ? shellPayload._hostRect.width / dpr : 380;
    const anchorRightCss = shellPayload._hostRect
      ? (shellPayload.anchorScreenRight - hostLeft) / dpr
      : hostWidthCss - 28;
    const rightOffsetCss = Math.max(8, Math.min(hostWidthCss - 120, Math.round(hostWidthCss - anchorRightCss)));
    const statusPosStyle: React.CSSProperties = isSpotlight
      ? {
          position: "absolute",
          left: 0,
          right: 0,
          top: "6px",
          display: "flex",
          justifyContent: "center",
          pointerEvents: "none",
        }
      : {
          position: "absolute",
          right: `${rightOffsetCss}px`,
          top: "6px",
        };

    return (
      <div
        className={effectiveTheme === "dark" ? "gg-theme-dark" : "gg-theme-light"}
        style={{
          width: "100vw",
          height: "100vh",
          position: "relative",
          background: "transparent",
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        <div ref={statusPopoverWrapRef} style={statusPosStyle}>
          <MenuBarStatusPopover
            key={`${shellPayload.kind}:${activeRevealSeq ?? 0}`}
            kind={shellPayload.kind}
            slider={store.liquidGlass}
            theme={effectiveTheme}
            reduceTransparency={store.reduceTransparency}
            reduceMotion={store.reduceMotion}
            openReady={!bridge.isNative || revealedSeq === activeRevealSeq}
            closing={isClosing}
            originXNorm={isSpotlight ? 0.5 : 0.88}
            backdrop={shellPayload._backdrop ?? null}
            glassBackdropMode={
              isFloatingGlassPopover(shellPayload.kind) && bridge.isNative
                ? "native-transparent"
                : "dom-refraction"
            }
            status={liveStatus}
            settings={store.toShellSettingsDto()}
            overflowItems={shellPayload.overflowItems}
            overflowTrayIcons={shellPayload.overflowTrayIcons}
            trayIcons={liveTrayIcons}
            trackedWindows={shellPayload.trackedWindows}
            recentItems={shellPayload.recentItems}
            menus={(shellPayload.menuSnapshot as TopMenuDefinition[] | undefined) ?? []}
            onFloatingGlassRectsChange={
              isFloatingGlassPopover(shellPayload.kind) ? handleCcFloatingRects : undefined
            }
            onVolumeChange={(level, muted) => {
              setLiveStatus((prev) => ({ ...prev, volumeLevel: level, volumeMuted: muted }));
              void bridge.setMasterVolume(level, muted);
            }}
            onSelectAudioDevice={(deviceId) => {
              setLiveStatus((prev) => {
                const hit = prev.audioDevices.find((d) => d.id === deviceId);
                return {
                  ...prev,
                  volumeLevel: hit ? hit.volume : prev.volumeLevel,
                  volumeMuted: hit ? hit.isMuted : prev.volumeMuted,
                  audioDevices: prev.audioDevices.map((d) => ({ ...d, isDefault: d.id === deviceId })),
                };
              });
              void bridge.setDefaultAudioDevice(deviceId).then(() =>
                bridge.querySystemStatus().then((fresh) => setLiveStatus(fresh)).catch(() => {})
              );
            }}
            onBrightnessChange={(percent) => {
              setLiveStatus((prev) =>
                prev.brightnessPercent === percent ? prev : { ...prev, brightnessPercent: percent }
              );
              void bridge.setDisplayBrightness(percent).catch(() => {});
            }}
            onSelectInputSource={(hkl) => {
              const targetHwnd = shellPayload.targetHwnd ?? 0;
              setLiveStatus((prev) => {
                const hit = prev.inputSources?.find((s) => s.hkl === hkl);
                return {
                  ...prev,
                  inputSourceCode: hit?.code ?? prev.inputSourceCode,
                  inputSourceName: hit?.name ?? prev.inputSourceName,
                  inputSources: (prev.inputSources ?? []).map((s) => ({
                    ...s,
                    isActive: s.hkl === hkl,
                  })),
                };
              });
              void bridge.setKeyboardLayout(targetHwnd, hkl).then(() => {
                dismiss();
              });
            }}
            onMediaControl={(action) => {
              void bridge.mediaControl(action).then(() => {
                window.setTimeout(() => {
                  void bridge.querySystemStatus().then((fresh) => setLiveStatus(fresh)).catch(() => {});
                }, 120);
              });
            }}
            onOpenOverflowItem={(id: MovableStatusItemId) => {
              const kindMap: Record<MovableStatusItemId, ShellPopoverKind> = {
                bluetooth: "bluetooth",
                display: "display",
                "input-source": "input-source",
                sound: "sound",
                battery: "battery",
                network: "network",
                spotlight: "spotlight",
              };
              const nextKind = kindMap[id];
              const { _revealSeq: _ignoredSeq, _hostRect: _ignoredHostRect, ...restPayload } =
                shellPayload;
              const nextPayload: ShellPopoverPayload = {
                ...restPayload,
                kind: nextKind,
              };
              if (!bridge.isNative) {
                setShellPayload(nextPayload);
              }
              void bridge.openShellPopover(nextPayload);
              void bridge.setMenuInteractionWatch(true, nextKind === "spotlight");
            }}
            onTrayIconInteract={(
              icon: TrayIconEntry,
              action: TrayIconAction,
              buttonEl: HTMLButtonElement,
              clientX: number,
              clientY: number
            ) => {
              const hostLeft = shellPayload._hostRect?.left ?? 0;
              const hostTop = shellPayload._hostRect?.top ?? 0;
              const r = buttonEl.getBoundingClientRect();
              const screenX = Math.round(hostLeft + clientX * dpr);
              const screenY = Math.round(hostTop + clientY * dpr);
              const rect = {
                left: Math.round(hostLeft + r.left * dpr),
                top: Math.round(hostTop + r.top * dpr),
                right: Math.round(hostLeft + r.right * dpr),
                bottom: Math.round(hostTop + r.bottom * dpr),
              };
              dismiss();
              void bridge.interactTrayIcon(icon.id, action, screenX, screenY, rect).catch(() => {});
            }}
            onRefreshTrayIcons={() => {
              void bridge.refreshTrayIcons().catch(() => {});
            }}
            onUpdateShellSettings={(patch) => void store.persistShellPatch(patch)}
            onOpenSystemAction={(action: SystemActionKind) => {
              dismiss();
              void bridge.openSystemAction(action);
            }}
            onOpenMenuBarSettings={() => {
              dismiss();
              void bridge.openSettingsWindow("menubar");
            }}
            onOpenSettingsPane={(pane) => {
              dismiss();
              void bridge.openSettingsWindow(pane);
            }}
            onExecuteMenuAction={handleShellMenuAction}
            onLaunchDockTarget={(target) => {
              dismiss();
              void bridge.launchDockApp(target);
            }}
            onDismiss={dismiss}
          />
        </div>
      </div>
    );
  }

  if (bridge.isNative && !prewarmDone) {
    return (
      <div
        className="gg-popover-prewarm-probe"
        aria-hidden="true"
        style={{
          position: "fixed",
          left: 0,
          top: 0,
          width: 1,
          height: 1,
          opacity: 0.001,
          overflow: "hidden",
          pointerEvents: "none",
          fontSize: "13px",
        }}
      >
        AaАа01
      </div>
    );
  }

  return null;
}
