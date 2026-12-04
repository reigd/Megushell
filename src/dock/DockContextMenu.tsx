import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ResolvedTheme } from "../design/glass.tokens";
import { MENUBAR_METRICS } from "../design/menubar.tokens";
import {
  buildJellyCloseTransition,
  buildJellyOpenTransition,
  MOTION_SPRINGS,
  MOTION_TIMINGS,
} from "../design/motion.tokens";
import { getUntransformedViewportRect } from "../menubar/menuGeometry";
import { translate, useI18n } from "../shared/i18n";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  DockContextMenuPayload,
  DockMenuActionEvent,
  ScreenBackdropSnapshot,
} from "../shared/ipc/types";
import { GlassBackdropCard } from "../shared/ui/GlassBackdropCard";
import type { LiquidGlassBackdropMode } from "../shared/ui/LiquidGlassSurface";

export interface DockMenuPanelRect {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}

interface MenuRowDef {
  id: string;
  label: string;
  action?: DockMenuActionEvent["action"];
  hwnd?: number;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  hasSubmenu?: boolean;
}

export interface DockContextMenuProps {
  payload: DockContextMenuPayload;
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  openReady?: boolean;
  closing?: boolean;
  backdrop?: ScreenBackdropSnapshot | null;
  glassBackdropMode?: LiquidGlassBackdropMode;
  positionMode?: "fixed" | "anchored";
  flipped?: boolean;
  onPanelRectsChange?: (rects: DockMenuPanelRect[]) => void;
  onAction: (action: DockMenuActionEvent) => void;
  onDismiss: () => void;
}

export function DockContextMenu({
  payload,
  slider,
  theme,
  reduceTransparency,
  reduceMotion,
  openReady = true,
  closing = false,
  backdrop,
  glassBackdropMode = "dom-refraction",
  positionMode = "anchored",
  flipped,
  onPanelRectsChange,
  onAction,
  onDismiss,
}: DockContextMenuProps) {
  const bridge = useMemo(() => getNativeBridge(), []);
  const { language, t } = useI18n();
  const [altPressed, setAltPressed] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const [submenuHighlightId, setSubmenuHighlightId] = useState<string | null>(null);
  const [blinkingId, setBlinkingId] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const mainPanelRef = useRef<HTMLDivElement | null>(null);
  const subPanelRef = useRef<HTMLDivElement | null>(null);
  const submenuTimerRef = useRef<number | null>(null);
  const blinkTimerRef = useRef<number | null>(null);
  const handleNavKeyRef = useRef<(key: string) => void>(() => {});

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.altKey) setAltPressed(true);
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      setAltPressed(ev.altKey);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    const pollId = window.setInterval(() => {
      if (bridge.isNative) {
        void bridge
          .getCursorAndModifiers()
          .then((mod) => setAltPressed(mod.altDown))
          .catch(() => {});
      }
    }, 80);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.clearInterval(pollId);
    };
  }, [bridge]);

  useEffect(() => {
    return () => {
      if (submenuTimerRef.current !== null) window.clearTimeout(submenuTimerRef.current);
      if (blinkTimerRef.current !== null) window.clearTimeout(blinkTimerRef.current);
    };
  }, []);

  const rows: Array<MenuRowDef | { type: "separator"; id: string }> = useMemo(() => {
    const out: Array<MenuRowDef | { type: "separator"; id: string }> = [];

    if (payload.windows.length > 0) {
      for (const win of payload.windows) {
        out.push({
          id: `win:${win.hwnd}`,
          label: win.title.length > 34 ? `${win.title.slice(0, 33)}…` : win.title,
          action: "activate-window",
          hwnd: win.hwnd,
          checked: win.isForeground && !win.isMinimized,
        });
      }
      out.push({ type: "separator", id: "sep-wins" });
    }

    if (payload.kind === "trash") {
      out.push({ id: "open-trash", label: translate(language, "dock.menu.open"), action: "open-trash" });
      out.push({ type: "separator", id: "sep-trash" });
      out.push({
        id: "empty-trash",
        label: translate(language, "dock.menu.emptyTrash"),
        action: "empty-trash",
        disabled: !payload.trashHasItems,
        danger: Boolean(payload.trashHasItems),
      });
      return out;
    }

    if (payload.kind === "app") {
      out.push({
        id: "options",
        label: translate(language, "dock.menu.options"),
        hasSubmenu: true,
      });
      out.push({ type: "separator", id: "sep-opts" });
    }

    if (payload.isBackgroundOnly) {
      out.push({ id: "open", label: translate(language, "dock.menu.open"), action: "open" });
      out.push({
        id: "stop-bg",
        label: translate(language, "dock.menu.stopBackground"),
        action: "stop-background",
      });
      return out;
    }

    if (payload.kind === "finder") {
      out.push({
        id: "open-finder",
        label: translate(language, "dock.menu.newFinderWindow"),
        action: "open",
      });
      if (payload.isRunning) {
        out.push({ id: "hide-finder", label: translate(language, "dock.menu.hide"), action: "hide" });
      }
      return out;
    }

    if (!payload.isRunning) {
      out.push({ id: "open", label: translate(language, "dock.menu.open"), action: "open" });
      return out;
    }

    out.push({ id: "hide", label: translate(language, "dock.menu.hide"), action: "hide" });
    out.push({
      id: "quit",
      label: altPressed ? translate(language, "dock.menu.forceQuit") : translate(language, "dock.menu.quit"),
      action: altPressed ? "force-quit" : "quit",
      danger: altPressed,
    });
    return out;
  }, [altPressed, language, payload]);

  const optionSubRows: MenuRowDef[] = useMemo(
    () => [
      {
        id: "opt-pin",
        label: translate(language, "dock.menu.keepInDock"),
        action: "toggle-pin",
        checked: payload.isPinned,
      },
      ...(!payload.isPinned && !payload.isRunning
        ? [
            {
              id: "opt-remove-recent",
              label: translate(language, "dock.menu.removeFromDock"),
              action: "remove-recent" as const,
            },
          ]
        : []),
      {
        id: "opt-login",
        label: translate(language, "dock.menu.openAtLogin"),
        action: "toggle-open-at-login",
        checked: payload.openAtLogin,
      },
      {
        id: "opt-explorer",
        label: translate(language, "dock.menu.showInExplorer"),
        action: "show-in-explorer",
        disabled: !payload.exePath || payload.exePath.startsWith("shell:"),
      },
    ],
    [language, payload.exePath, payload.isPinned, payload.openAtLogin, payload.isRunning]
  );

  const actionableRows = useMemo(
    () => rows.filter((r): r is MenuRowDef => "label" in r && !r.disabled),
    [rows]
  );

  const triggerRowAction = (row: MenuRowDef) => {
    if (row.disabled) return;
    if (row.hasSubmenu) {
      setSubmenuOpen(true);
      setSubmenuHighlightId(optionSubRows[0]?.id ?? null);
      return;
    }
    if (!row.action) return;

    if (blinkTimerRef.current !== null) window.clearTimeout(blinkTimerRef.current);
    setBlinkingId(row.id);
    const delay = reduceMotion
      ? 30
      : MOTION_TIMINGS.menu.blinkStepMs * MOTION_TIMINGS.menu.blinkCount;
    blinkTimerRef.current = window.setTimeout(() => {
      setBlinkingId(null);
      onAction({
        slotId: payload.slotId,
        action: row.action!,
        hwnd: row.hwnd,
      });
      onDismiss();
    }, delay);
  };

  // Close on outside click + handle keyboard navigation via DOM or native S3 hook
  useEffect(() => {
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      onDismiss();
    };

    const handleNavKey = (key: string) => {
      if (key === "Escape") {
        if (submenuOpen) {
          setSubmenuOpen(false);
          setSubmenuHighlightId(null);
        } else {
          onDismiss();
        }
        return;
      }
      if (submenuOpen) {
        if (key === "ArrowLeft") {
          setSubmenuOpen(false);
          setSubmenuHighlightId(null);
          return;
        }
        const enabled = optionSubRows.filter((r) => !r.disabled);
        const curIdx = enabled.findIndex((r) => r.id === submenuHighlightId);
        if (key === "ArrowDown") {
          setSubmenuHighlightId(enabled[(curIdx + 1) % enabled.length]?.id ?? null);
        } else if (key === "ArrowUp") {
          setSubmenuHighlightId(enabled[(curIdx - 1 + enabled.length) % enabled.length]?.id ?? null);
        } else if (key === "Enter") {
          const picked = enabled[curIdx >= 0 ? curIdx : 0];
          if (picked) triggerRowAction(picked);
        }
        return;
      }

      const curIdx = actionableRows.findIndex((r) => r.id === highlightedId);
      if (actionableRows.length === 0) return;
      if (key === "ArrowDown") {
        setHighlightedId(actionableRows[(curIdx + 1) % actionableRows.length]?.id ?? null);
      } else if (key === "ArrowUp") {
        setHighlightedId(
          actionableRows[(curIdx - 1 + actionableRows.length) % actionableRows.length]?.id ?? null
        );
      } else if (key === "ArrowRight") {
        const picked = actionableRows[curIdx];
        if (picked?.hasSubmenu) {
          setSubmenuOpen(true);
          setSubmenuHighlightId(optionSubRows[0]?.id ?? null);
        }
      } else if (key === "Enter" && curIdx >= 0) {
        const picked = actionableRows[curIdx];
        if (picked) triggerRowAction(picked);
      }
    };

    handleNavKeyRef.current = handleNavKey;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "Escape"].includes(ev.key)) {
        ev.preventDefault();
        handleNavKey(ev.key);
      }
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    actionableRows,
    highlightedId,
    onDismiss,
    optionSubRows,
    submenuHighlightId,
    submenuOpen,
  ]);

  // Arm native outside-click watch + S3 keyboard hook once per open context menu
  useEffect(() => {
    if (!bridge.isNative) return;
    if (positionMode === "fixed") {
      void bridge.setMenuInteractionWatch(true, true).catch(() => {});
    } else {
      void bridge.setMenuKeyboardHook(true, true).catch(() => {});
    }

    let alive = true;
    let unlistenHook: (() => void) | null = null;
    void bridge
      .onMenuKey((mk) => {
        if (!mk.isDown) return;
        setAltPressed(mk.alt);
        const vkMap: Record<number, string> = {
          0x1b: "Escape",
          0x26: "ArrowUp",
          0x28: "ArrowDown",
          0x25: "ArrowLeft",
          0x27: "ArrowRight",
          0x0d: "Enter",
        };
        const mapped = vkMap[mk.vkCode];
        if (mapped) handleNavKeyRef.current(mapped);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenHook = fn;
      });

    return () => {
      alive = false;
      if (unlistenHook) unlistenHook();
      if (positionMode === "fixed") {
        void bridge.setMenuInteractionWatch(false, false).catch(() => {});
      } else {
        void bridge.setMenuKeyboardHook(false, false).catch(() => {});
      }
    };
  }, [bridge, positionMode]);

  const onPanelRectsRef = useRef(onPanelRectsChange);
  onPanelRectsRef.current = onPanelRectsChange;
  const submenuGlassReadyRef = useRef(false);

  const reportPanelRects = useCallback(
    (includeSubmenu = submenuGlassReadyRef.current) => {
      const report = onPanelRectsRef.current;
      if (!report) return;
      const out: DockMenuPanelRect[] = [];
      const pushEl = (el: HTMLDivElement | null) => {
        if (!el) return;
        const r = getUntransformedViewportRect(el);
        if (r.width > 0 && r.height > 0) {
          out.push({
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            radius: MENUBAR_METRICS.menuRadius,
          });
        }
      };
      pushEl(mainPanelRef.current);
      if (includeSubmenu && !closing && submenuOpen) {
        pushEl(subPanelRef.current);
      }
      if (out.length > 0) report(out);
    },
    [closing, submenuOpen]
  );

  const reportPanelRectsRef = useRef(reportPanelRects);
  reportPanelRectsRef.current = reportPanelRects;

  useLayoutEffect(() => {
    if (!onPanelRectsRef.current) return;
    let raf1 = 0;
    let raf2 = 0;

    if (!closing && submenuOpen) {
      if (submenuGlassReadyRef.current) {
        reportPanelRects(true);
        raf1 = window.requestAnimationFrame(() => reportPanelRects(true));
      } else {
        reportPanelRects(false);
        raf1 = window.requestAnimationFrame(() => {
          raf2 = window.requestAnimationFrame(() => {
            submenuGlassReadyRef.current = true;
            reportPanelRects(true);
          });
        });
      }
    } else {
      submenuGlassReadyRef.current = false;
      reportPanelRects(false);
      raf1 = window.requestAnimationFrame(() => reportPanelRects(false));
    }

    const ro = new ResizeObserver(() => reportPanelRects(submenuGlassReadyRef.current));
    if (mainPanelRef.current) ro.observe(mainPanelRef.current);
    if (!closing && submenuOpen && subPanelRef.current) ro.observe(subPanelRef.current);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      ro.disconnect();
    };
  }, [closing, flipped, payload, reportPanelRects, submenuOpen]);

  const computeAnchoredStyle = (): React.CSSProperties => {
    if (positionMode === "fixed") {
      return { position: "relative" };
    }
    if (payload.position === "left") {
      return {
        position: "fixed",
        left: `${payload.anchorScreenX + 10}px`,
        top: `${payload.anchorScreenY}px`,
        transform: "translateY(-50%)",
      };
    }
    if (payload.position === "right") {
      return {
        position: "fixed",
        right: `${Math.max(12, window.innerWidth - payload.anchorScreenX + 10)}px`,
        top: `${payload.anchorScreenY}px`,
        transform: "translateY(-50%)",
      };
    }
    return {
      position: "fixed",
      left: `${payload.anchorScreenX}px`,
      bottom: `${Math.max(12, window.innerHeight - payload.anchorScreenY + 12)}px`,
      transform: "translateX(-50%)",
    };
  };

  const isFlipped =
    flipped ??
    (payload.position === "right" ||
      (positionMode === "anchored" &&
        typeof window !== "undefined" &&
        payload.anchorScreenX > window.innerWidth - 360));

  const dockOrigin =
    payload.position === "left"
      ? "0% 50%"
      : payload.position === "right"
        ? "100% 50%"
        : "50% 100%";
  const dockInitial = reduceMotion
    ? { opacity: 0 }
    : payload.position === "left"
      ? {
          opacity: 0,
          scaleX: MOTION_TIMINGS.menu.initialScaleX,
          scaleY: MOTION_TIMINGS.menu.initialScaleY,
          x: -6,
        }
      : payload.position === "right"
        ? {
            opacity: 0,
            scaleX: MOTION_TIMINGS.menu.initialScaleX,
            scaleY: MOTION_TIMINGS.menu.initialScaleY,
            x: 6,
          }
        : {
            opacity: 0,
            scaleX: MOTION_TIMINGS.menu.initialScaleX,
            scaleY: MOTION_TIMINGS.menu.initialScaleY,
            y: 6,
          };
  const dockTarget = reduceMotion
    ? { opacity: 1 }
    : { opacity: 1, scaleX: 1, scaleY: 1, x: 0, y: 0 };
  const dockExit = reduceMotion
    ? { opacity: 0 }
    : payload.position === "left"
      ? {
          opacity: 0,
          scaleX: MOTION_TIMINGS.menu.closeScaleX,
          scaleY: MOTION_TIMINGS.menu.closeScaleY,
          x: -7,
        }
      : payload.position === "right"
        ? {
            opacity: 0,
            scaleX: MOTION_TIMINGS.menu.closeScaleX,
            scaleY: MOTION_TIMINGS.menu.closeScaleY,
            x: 7,
          }
        : {
            opacity: 0,
            scaleX: MOTION_TIMINGS.menu.closeScaleX,
            scaleY: MOTION_TIMINGS.menu.closeScaleY,
            y: 7,
          };
  const closeTransition = buildJellyCloseTransition("menu", reduceMotion);

  return (
    <div
      ref={rootRef}
      className="gg-dock-menu-anchor"
      style={{
        ...computeAnchoredStyle(),
        ...(closing ? { pointerEvents: "none" } : {}),
      }}
      data-dock-menu=""
    >
      <motion.div
        className="gg-dock-menu-wrap"
        style={{ transformOrigin: dockOrigin }}
        initial={dockInitial}
        animate={closing ? dockExit : openReady ? dockTarget : dockInitial}
        exit={{ ...dockExit, transition: closeTransition }}
        transition={closing ? closeTransition : buildJellyOpenTransition("menu", reduceMotion)}
        onAnimationComplete={() => reportPanelRects()}
      >
        <div
          className={`gg-dock-menu-columns ${isFlipped ? "gg-dock-menu-columns--flip" : ""}`}
        >
          <div ref={mainPanelRef} style={{ borderRadius: MENUBAR_METRICS.menuRadius }}>
            <GlassBackdropCard
              backdrop={backdrop}
              backdropMode={glassBackdropMode}
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              kind="menu"
              width={Math.max(236, MENUBAR_METRICS.menuMinWidth)}
              borderRadius={MENUBAR_METRICS.menuRadius}
              padding={MENUBAR_METRICS.menuPadding}
            >
            <div
              className="gg-menu-list"
              role="menu"
              aria-label={t("dock.menu.aria", {
                label: payload.kind === "trash" ? t("dock.trash") : payload.appLabel,
              })}
            >
              {rows.map((entry) => {
                if (!("label" in entry)) {
                  return <div key={entry.id} className="gg-menu-separator" role="separator" />;
                }
                const active = !entry.disabled && highlightedId === entry.id;
                const blinking = blinkingId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    role="menuitem"
                    disabled={entry.disabled}
                    aria-haspopup={entry.hasSubmenu ? "menu" : undefined}
                    aria-expanded={entry.hasSubmenu ? submenuOpen : undefined}
                    className={`gg-menu-row ${active ? "is-active" : ""} ${
                      blinking ? "is-blinking" : ""
                    } ${entry.disabled ? "is-disabled" : ""} ${entry.danger ? "is-danger" : ""}`}
                    onMouseEnter={() => {
                      if (entry.disabled) return;
                      setHighlightedId(entry.id);
                      if (submenuTimerRef.current !== null) window.clearTimeout(submenuTimerRef.current);
                      if (entry.hasSubmenu) {
                        submenuTimerRef.current = window.setTimeout(() => {
                          setSubmenuOpen(true);
                        }, MOTION_TIMINGS.menu.submenuOpenDelayMs);
                      } else if (submenuOpen) {
                        submenuTimerRef.current = window.setTimeout(() => {
                          setSubmenuOpen(false);
                        }, MOTION_TIMINGS.menu.submenuDiagonalGraceMs);
                      }
                    }}
                    onMouseLeave={() => {
                      if (!entry.hasSubmenu || !submenuOpen) {
                        setHighlightedId((prev) => (prev === entry.id ? null : prev));
                      }
                    }}
                    onClick={() => triggerRowAction(entry)}
                  >
                    <span className="gg-menu-glyph-col" aria-hidden="true">
                      {entry.checked ? <Check size={12} strokeWidth={2.3} /> : null}
                    </span>
                    <span className="gg-menu-label">{entry.label}</span>
                    {entry.hasSubmenu ? (
                      <span className="gg-menu-submenu-arrow" aria-hidden="true">
                        <ChevronRight size={13} strokeWidth={2.1} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            </GlassBackdropCard>
          </div>

          <AnimatePresence onExitComplete={() => reportPanelRectsRef.current(false)}>
            {!closing && submenuOpen ? (
              <motion.div
                key="dock-options-submenu"
                className="gg-dock-submenu"
                style={{ transformOrigin: isFlipped ? "100% 20%" : "0% 20%" }}
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        scaleX: MOTION_TIMINGS.menu.submenuInitialScaleX,
                        scaleY: MOTION_TIMINGS.menu.submenuInitialScaleY,
                        x: isFlipped
                          ? MOTION_TIMINGS.menu.submenuOffsetX
                          : -MOTION_TIMINGS.menu.submenuOffsetX,
                      }
                }
                animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scaleX: 1, scaleY: 1, x: 0 }}
                exit={{
                  ...(reduceMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        scaleX: MOTION_TIMINGS.menu.submenuInitialScaleX,
                        scaleY: MOTION_TIMINGS.menu.submenuInitialScaleY,
                        x: isFlipped
                          ? MOTION_TIMINGS.menu.submenuOffsetX
                          : -MOTION_TIMINGS.menu.submenuOffsetX,
                      }),
                  transition: buildJellyCloseTransition("submenu", reduceMotion),
                }}
                transition={
                  reduceMotion
                    ? { duration: 0.08, ease: "easeOut" }
                    : {
                        ...MOTION_SPRINGS.submenuAppear,
                        opacity: {
                          duration: MOTION_TIMINGS.menu.openDurationSec,
                          ease: MOTION_TIMINGS.easings.macEaseOut,
                        },
                      }
                }
                onAnimationComplete={() => reportPanelRects()}
                onMouseEnter={() => {
                  if (submenuTimerRef.current !== null) window.clearTimeout(submenuTimerRef.current);
                }}
              >
                <div ref={subPanelRef} style={{ borderRadius: MENUBAR_METRICS.menuRadius }}>
                  <GlassBackdropCard
                    backdrop={backdrop}
                    backdropMode={glassBackdropMode}
                    slider={slider}
                    theme={theme}
                    reduceTransparency={reduceTransparency}
                    kind="menu"
                    width={196}
                    borderRadius={MENUBAR_METRICS.menuRadius}
                    padding={MENUBAR_METRICS.menuPadding}
                  >
                  <div className="gg-menu-list" role="menu" aria-label={t("dock.menu.options")}>
                    {optionSubRows.map((sub) => {
                      const active = !sub.disabled && submenuHighlightId === sub.id;
                      const blinking = blinkingId === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={sub.checked}
                          disabled={sub.disabled}
                          className={`gg-menu-row ${active ? "is-active" : ""} ${
                            blinking ? "is-blinking" : ""
                          } ${sub.disabled ? "is-disabled" : ""}`}
                          onMouseEnter={() => {
                            if (!sub.disabled) setSubmenuHighlightId(sub.id);
                          }}
                          onMouseLeave={() => {
                            setSubmenuHighlightId((prev) => (prev === sub.id ? null : prev));
                          }}
                          onClick={() => triggerRowAction(sub)}
                        >
                          <span className="gg-menu-glyph-col" aria-hidden="true">
                            {sub.checked ? <Check size={12} strokeWidth={2.3} /> : null}
                          </span>
                          <span className="gg-menu-label">{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  </GlassBackdropCard>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
}
