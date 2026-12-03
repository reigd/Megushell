import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronRight, Search } from "lucide-react";
import type { ResolvedTheme } from "../design/glass.tokens";
import { formatShortcutGlyphs } from "../design/menubar.tokens";
import {
  buildJellyCloseTransition,
  buildJellyOpenTransition,
  MOTION_SPRINGS,
  MOTION_TIMINGS,
} from "../design/motion.tokens";
import { getNativeBridge } from "../shared/ipc/bridge";
import { useI18n } from "../shared/i18n";
import { LiquidGlassSurface, type LiquidGlassBackdropMode } from "../shared/ui/LiquidGlassSurface";
import type { ScreenBackdropSnapshot } from "../shared/ipc/types";
import {
  computeSubmenuFrame,
  filterHelpSearchEntries,
  findTypeAheadIndex,
  getUntransformedViewportRect,
  isPointInSubmenuCorridor,
  isSelectableMenuItem,
  nextMenuNavIndex,
} from "./menuGeometry";
import type { HelpSearchMatch, MenuActionDescriptor, MenuItemNode, TopMenuDefinition } from "./menuTypes";

export interface MacMenuPanelProps {
  menu: TopMenuDefinition;
  allMenus?: TopMenuDefinition[];
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  altHeld: boolean;
  backdrop?: ScreenBackdropSnapshot | null;
  glassBackdropMode?: LiquidGlassBackdropMode;
  anchorLeftCss?: number;
  anchorTopCss?: number;
  boundsCss?: { left: number; top: number; right: number; bottom: number };
  openReady?: boolean;
  closing?: boolean;
  originXNorm?: number;
  onAction: (action: MenuActionDescriptor) => void;
  onDismiss: () => void;
  onCycleTopMenu?: (delta: 1 | -1) => void;
  onPanelRectsChange?: (rects: Array<{ left: number; top: number; width: number; height: number; radius: number }>) => void;
}

const DEFAULT_BOUNDS = { left: 0, top: 0, right: 1280, bottom: 720 };
const MENU_GLASS_RADIUS = 20;

export function MacMenuPanel({
  menu,
  allMenus = [],
  slider,
  theme,
  reduceTransparency,
  reduceMotion,
  altHeld,
  glassBackdropMode = "dom-refraction",
  anchorLeftCss = 0,
  anchorTopCss = 0,
  boundsCss = DEFAULT_BOUNDS,
  openReady = true,
  closing = false,
  originXNorm = 0.16,
  onAction,
  onDismiss,
  onCycleTopMenu,
  onPanelRectsChange,
}: MacMenuPanelProps) {
  const bridge = useMemo(() => getNativeBridge(), []);
  const { t } = useI18n();
  const primaryRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [highlightIdx, setHighlightIdx] = useState<number>(-1);
  const [subHighlightIdx, setSubHighlightIdx] = useState<number>(-1);
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);
  const [openSubTriggerTop, setOpenSubTriggerTop] = useState<number>(0);
  const [blinkingId, setBlinkingId] = useState<string | null>(null);
  const [helpQuery, setHelpQuery] = useState("");
  const [helpCursor, setHelpCursor] = useState(0);

  const blinkTimerRef = useRef<number | null>(null);
  const subOpenTimerRef = useRef<number | null>(null);
  const subHoldTimerRef = useRef<number | null>(null);
  const typeBufferRef = useRef<{ text: string; ts: number }>({ text: "", ts: 0 });
  const lastCursorRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const submenuAnchorCursorRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const hasHelpSearch = menu.items.some((item) => item.kind === "search-header");
  const helpMatches = useMemo<HelpSearchMatch[]>(() => {
    if (!hasHelpSearch || !helpQuery.trim()) return [];
    return filterHelpSearchEntries(allMenus, helpQuery, 9);
  }, [allMenus, hasHelpSearch, helpQuery]);

  const panelWidth = hasHelpSearch ? 292 : 244;

  // Reset transient highlight & submenu whenever switching to another top-bar menu.
  useEffect(() => {
    setHighlightIdx(-1);
    setSubHighlightIdx(-1);
    setOpenSubmenuId(null);
    setHelpQuery("");
    setHelpCursor(0);
    if (hasHelpSearch) {
      window.setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [menu.key, hasHelpSearch]);

  useEffect(() => {
    return () => {
      if (blinkTimerRef.current !== null) window.clearTimeout(blinkTimerRef.current);
      if (subOpenTimerRef.current !== null) window.clearTimeout(subOpenTimerRef.current);
      if (subHoldTimerRef.current !== null) window.clearTimeout(subHoldTimerRef.current);
    };
  }, []);

  const openSubmenuParent = useMemo(
    () => menu.items.find((i) => i.id === openSubmenuId && i.submenu?.length),
    [menu.items, openSubmenuId]
  );

  const submenuFrame = useMemo(() => {
    if (!openSubmenuParent?.submenu) return null;
    const subHeight = openSubmenuParent.submenu.reduce(
      (acc, n) => acc + (n.kind === "separator" ? 9 : n.kind === "section-header" ? 20 : 25),
      14
    );
    return computeSubmenuFrame(
      { left: anchorLeftCss, top: anchorTopCss, width: panelWidth, height: 320 },
      anchorTopCss + openSubTriggerTop,
      236,
      subHeight,
      boundsCss
    );
  }, [anchorLeftCss, anchorTopCss, boundsCss, openSubTriggerTop, openSubmenuParent, panelWidth]);

  // Report live primary + submenu rects so transparent overlay regions click through and native blur aligns cleanly.
  const onPanelRectsRef = useRef(onPanelRectsChange);
  onPanelRectsRef.current = onPanelRectsChange;
  const submenuGlassReadyIdRef = useRef<string | null>(null);

  const measurePanelRects = useCallback(
    (includeSubmenu: boolean) => {
      const report = onPanelRectsRef.current;
      if (!report) return;
      const rects: Array<{ left: number; top: number; width: number; height: number; radius: number }> = [];
      if (primaryRef.current) {
        const r = getUntransformedViewportRect(primaryRef.current);
        if (r.width > 0 && r.height > 0) {
          rects.push({
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            radius: MENU_GLASS_RADIUS,
          });
        }
      }
      if (
        includeSubmenu &&
        !closing &&
        openSubmenuParent?.submenu &&
        submenuFrame &&
        submenuRef.current
      ) {
        const sr = getUntransformedViewportRect(submenuRef.current);
        if (sr.width > 0 && sr.height > 0) {
          rects.push({
            left: sr.left,
            top: sr.top,
            width: sr.width,
            height: sr.height,
            radius: MENU_GLASS_RADIUS,
          });
        }
      }
      report(rects);
    },
    [closing, openSubmenuParent, submenuFrame]
  );

  const measurePanelRectsRef = useRef(measurePanelRects);
  measurePanelRectsRef.current = measurePanelRects;

  useLayoutEffect(() => {
    const report = onPanelRectsRef.current;
    if (!report) return;
    const hasOpenSubmenu = Boolean(!closing && openSubmenuParent?.submenu && submenuFrame && openSubmenuId);
    let raf1 = 0;
    let raf2 = 0;

    if (hasOpenSubmenu && openSubmenuId) {
      if (submenuGlassReadyIdRef.current === openSubmenuId) {
        measurePanelRects(true);
        raf1 = window.requestAnimationFrame(() => measurePanelRects(true));
      } else {
        measurePanelRects(false);
        raf1 = window.requestAnimationFrame(() => {
          raf2 = window.requestAnimationFrame(() => {
            submenuGlassReadyIdRef.current = openSubmenuId;
            measurePanelRects(true);
          });
        });
      }
    } else {
      submenuGlassReadyIdRef.current = null;
      measurePanelRects(false);
      raf1 = window.requestAnimationFrame(() => measurePanelRects(false));
    }

    const handleResize = () => {
      measurePanelRects(
        Boolean(hasOpenSubmenu && openSubmenuId && submenuGlassReadyIdRef.current === openSubmenuId)
      );
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null;
    if (primaryRef.current) ro?.observe(primaryRef.current);
    if (hasOpenSubmenu && submenuRef.current) ro?.observe(submenuRef.current);
    window.addEventListener("resize", handleResize);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      ro?.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [closing, helpMatches.length, helpQuery, measurePanelRects, menu.key, openSubmenuId, openSubmenuParent, submenuFrame]);

  const triggerActionWithBlink = useCallback(
    (itemId: string, action: MenuActionDescriptor) => {
      if (blinkTimerRef.current !== null) {
        window.clearTimeout(blinkTimerRef.current);
      }
      setBlinkingId(itemId);
      const blinkMs = reduceMotion
        ? 45
        : MOTION_TIMINGS.menu.blinkStepMs * MOTION_TIMINGS.menu.blinkCount;
      blinkTimerRef.current = window.setTimeout(() => {
        blinkTimerRef.current = null;
        setBlinkingId(null);
        onAction(action);
      }, blinkMs);
    },
    [onAction, reduceMotion]
  );

  const activateNode = useCallback(
    (node: MenuItemNode) => {
      if (node.disabled) return;
      if (node.submenu?.length) {
        setOpenSubmenuId(node.id);
        setSubHighlightIdx(nextMenuNavIndex(node.submenu, -1, 1));
        return;
      }
      const chosen = altHeld && node.altAction ? node.altAction : node.action;
      if (!chosen) return;
      triggerActionWithBlink(node.id, chosen);
    },
    [altHeld, triggerActionWithBlink]
  );

  const handleKeyInput = useCallback(
    (opts: { vkCode: number; charText: string; isNativeHook: boolean }) => {
      const { vkCode, charText, isNativeHook } = opts;
      if (vkCode === 0x1b /* VK_ESCAPE */) {
        onDismiss();
        return;
      }

      if (hasHelpSearch && helpQuery.trim().length > 0 && helpMatches.length > 0) {
        if (vkCode === 0x28 /* Down */) {
          setHelpCursor((c) => (c + 1) % helpMatches.length);
          return;
        }
        if (vkCode === 0x26 /* Up */) {
          setHelpCursor((c) => (c - 1 + helpMatches.length) % helpMatches.length);
          return;
        }
        if (vkCode === 0x0d /* Return */) {
          const hit = helpMatches[helpCursor] ?? helpMatches[0];
          if (hit) triggerActionWithBlink(hit.id, hit.action);
          return;
        }
      }

      if (openSubmenuParent?.submenu && subHighlightIdx >= 0) {
        const subItems = openSubmenuParent.submenu;
        if (vkCode === 0x28) {
          setSubHighlightIdx((cur) => nextMenuNavIndex(subItems, cur, 1));
          return;
        }
        if (vkCode === 0x26) {
          setSubHighlightIdx((cur) => nextMenuNavIndex(subItems, cur, -1));
          return;
        }
        if (vkCode === 0x25 /* Left */) {
          setOpenSubmenuId(null);
          setSubHighlightIdx(-1);
          return;
        }
        if (vkCode === 0x0d || vkCode === 0x20) {
          const node = subItems[subHighlightIdx];
          if (node) activateNode(node);
          return;
        }
      }

      if (vkCode === 0x28) {
        setHighlightIdx((cur) => nextMenuNavIndex(menu.items, cur, 1));
        return;
      }
      if (vkCode === 0x26) {
        setHighlightIdx((cur) => nextMenuNavIndex(menu.items, cur, -1));
        return;
      }
      if (vkCode === 0x27 /* Right */) {
        const current = highlightIdx >= 0 ? menu.items[highlightIdx] : undefined;
        if (current?.submenu?.length) {
          setOpenSubmenuId(current.id);
          setSubHighlightIdx(nextMenuNavIndex(current.submenu, -1, 1));
        } else {
          onCycleTopMenu?.(1);
        }
        return;
      }
      if (vkCode === 0x25 /* Left */) {
        if (openSubmenuId) {
          setOpenSubmenuId(null);
          setSubHighlightIdx(-1);
        } else {
          onCycleTopMenu?.(-1);
        }
        return;
      }
      if (vkCode === 0x0d || (vkCode === 0x20 && !hasHelpSearch)) {
        const node = highlightIdx >= 0 ? menu.items[highlightIdx] : undefined;
        if (node && isSelectableMenuItem(node)) {
          activateNode(node);
        }
        return;
      }

      if (hasHelpSearch && isNativeHook) {
        if (vkCode === 0x08 /* Backspace */) {
          setHelpQuery((q) => q.slice(0, -1));
          setHelpCursor(0);
          return;
        }
        if (charText && charText.length === 1 && charText >= " ") {
          setHelpQuery((q) => q + charText);
          setHelpCursor(0);
          return;
        }
      }

      if (!hasHelpSearch && charText && charText.length === 1 && charText.trim().length > 0) {
        const now = performance.now();
        const prev = typeBufferRef.current;
        const nextQuery = now - prev.ts < 450 ? prev.text + charText : charText;
        typeBufferRef.current = { text: nextQuery, ts: now };
        const found = findTypeAheadIndex(menu.items, nextQuery, highlightIdx);
        if (found >= 0) {
          setHighlightIdx(found);
        }
      }
    },
    [
      activateNode,
      hasHelpSearch,
      helpCursor,
      helpMatches,
      helpQuery,
      highlightIdx,
      menu.items,
      onCycleTopMenu,
      onDismiss,
      openSubmenuId,
      openSubmenuParent,
      subHighlightIdx,
      triggerActionWithBlink,
    ]
  );

  // Native WH_KEYBOARD_LL zero-focus keyboard feed
  useEffect(() => {
    if (!bridge.isNative) return;
    let unlisten: (() => void) | null = null;
    let alive = true;
    void bridge
      .onMenuKey((ev) => {
        if (!alive || !ev.isDown) return;
        handleKeyInput({ vkCode: ev.vkCode, charText: ev.charText, isNativeHook: true });
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });
    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [bridge, handleKeyInput]);

  // DOM keyboard support inside browser sandbox (when Help search input isn't consuming text)
  useEffect(() => {
    if (bridge.isNative) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const targetIsInput =
        document.activeElement instanceof HTMLInputElement && e.key !== "Escape" && e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter";
      if (targetIsInput) return;
      const vkMap: Record<string, number> = {
        Escape: 0x1b,
        ArrowDown: 0x28,
        ArrowUp: 0x26,
        ArrowLeft: 0x25,
        ArrowRight: 0x27,
        Enter: 0x0d,
        " ": 0x20,
        Backspace: 0x08,
      };
      const vk = vkMap[e.key] ?? 0;
      if (vk !== 0 || (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        if (vk === 0x28 || vk === 0x26 || vk === 0x25 || vk === 0x27 || vk === 0x0d || vk === 0x1b) {
          e.preventDefault();
        }
        handleKeyInput({
          vkCode: vk,
          charText: e.key.length === 1 ? e.key : "",
          isNativeHook: false,
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bridge.isNative, handleKeyInput]);

  const handleRowMouseMove = (
    idx: number,
    item: MenuItemNode,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    const clientPt = { x: e.clientX, y: e.clientY };
    const prevPt = lastCursorRef.current;
    lastCursorRef.current = clientPt;

    if (openSubmenuParent && submenuFrame && submenuRef.current) {
      const sr = submenuRef.current.getBoundingClientRect();
      if (
        item.id !== openSubmenuParent.id &&
        isPointInSubmenuCorridor(
          clientPt,
          prevPt.x ? prevPt : submenuAnchorCursorRef.current,
          { left: sr.left, top: sr.top, width: sr.width, height: sr.height },
          submenuFrame.openedSide
        )
      ) {
        if (subHoldTimerRef.current !== null) window.clearTimeout(subHoldTimerRef.current);
        subHoldTimerRef.current = window.setTimeout(() => {
          setHighlightIdx(idx);
          if (!item.submenu?.length) setOpenSubmenuId(null);
        }, 240);
        return;
      }
    }

    if (subHoldTimerRef.current !== null) {
      window.clearTimeout(subHoldTimerRef.current);
      subHoldTimerRef.current = null;
    }

    if (!item.disabled) {
      setHighlightIdx(idx);
    }

    if (subOpenTimerRef.current !== null) {
      window.clearTimeout(subOpenTimerRef.current);
      subOpenTimerRef.current = null;
    }

    if (item.submenu?.length && !item.disabled) {
      const btnRect = e.currentTarget.getBoundingClientRect();
      const parentPanelTop = primaryRef.current?.getBoundingClientRect().top ?? 0;
      submenuAnchorCursorRef.current = clientPt;
      const delay = openSubmenuId === item.id ? 0 : 165;
      subOpenTimerRef.current = window.setTimeout(() => {
        setOpenSubTriggerTop(Math.max(0, btnRect.top - parentPanelTop));
        setOpenSubmenuId(item.id);
        setSubHighlightIdx(-1);
      }, delay);
    } else if (openSubmenuId && item.id !== openSubmenuId) {
      setOpenSubmenuId(null);
      setSubHighlightIdx(-1);
    }
  };

  const submenuStyle: CSSProperties | undefined = submenuFrame
    ? {
        left: `${submenuFrame.left - anchorLeftCss}px`,
        top: `${submenuFrame.top - anchorTopCss}px`,
      }
    : undefined;

  const clampedOriginX = Math.max(0.08, Math.min(0.92, Number.isFinite(originXNorm) ? originXNorm : 0.16));
  const primaryInitial = reduceMotion
    ? { opacity: 0 }
    : {
        opacity: 0,
        scaleX: MOTION_TIMINGS.menu.initialScaleX,
        scaleY: MOTION_TIMINGS.menu.initialScaleY,
        y: MOTION_TIMINGS.menu.initialY,
      };
  const primaryTarget = reduceMotion
    ? { opacity: 1 }
    : { opacity: 1, scaleX: 1, scaleY: 1, y: 0 };
  const primaryExit = reduceMotion
    ? { opacity: 0 }
    : {
        opacity: 0,
        scaleX: MOTION_TIMINGS.menu.closeScaleX,
        scaleY: MOTION_TIMINGS.menu.closeScaleY,
        y: MOTION_TIMINGS.menu.closeY,
      };
  const closeTransition = buildJellyCloseTransition("menu", reduceMotion);
  const primaryMotionProps = {
    initial: primaryInitial,
    animate: closing ? primaryExit : openReady ? primaryTarget : primaryInitial,
    exit: {
      ...primaryExit,
      transition: closeTransition,
    },
    transition: closing ? closeTransition : buildJellyOpenTransition("menu", reduceMotion),
  };

  return (
    <div
      className="gg-menu-cascade-root"
      style={{ position: "relative" }}
    >
      <motion.div
        ref={primaryRef}
        className="gg-menu-panel-slot"
        data-cc-glass-tile="true"
        data-cc-radius={MENU_GLASS_RADIUS}
        style={{
          transformOrigin: `${Math.round(clampedOriginX * 100)}% 0%`,
          pointerEvents: closing ? "none" : undefined,
        }}
        {...primaryMotionProps}
      >
        <LiquidGlassSurface
          slider={slider}
          theme={theme}
          reduceTransparency={reduceTransparency}
          kind="dock"
          backdropMode={glassBackdropMode}
          width={panelWidth}
          borderRadius={MENU_GLASS_RADIUS}
          padding={0}
          className="gg-cc-glass-tile gg-menu-glass-tile"
        >
          <div className="gg-menu-list" role="menu" aria-label={menu.title}>
            {menu.items.map((item, idx) => {
              if (item.kind === "separator") {
                return <div key={item.id} className="gg-menu-separator" role="separator" />;
              }

              if (item.kind === "section-header") {
                return (
                  <div key={item.id} className="gg-menu-section-header" role="presentation">
                    {item.label}
                  </div>
                );
              }

              if (item.kind === "search-header") {
                return (
                  <div key={item.id} className="gg-menu-search-header">
                    <span className="gg-menu-search-label">{t("menubar.search.label")}</span>
                    <div className="gg-menu-search-input-wrap">
                      <Search size={12} strokeWidth={2.2} style={{ opacity: 0.65, flexShrink: 0 }} />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={helpQuery}
                        onChange={(e) => {
                          setHelpQuery(e.target.value);
                          setHelpCursor(0);
                        }}
                        placeholder={t("menubar.search.placeholder")}
                        className="gg-menu-search-input"
                        aria-label={t("menubar.search.aria")}
                      />
                    </div>
                  </div>
                );
              }

              const displayLabel = altHeld && item.altLabel ? item.altLabel : item.label;
              const displayShortcut = altHeld && item.altShortcut ? item.altShortcut : item.shortcut;
              const isSelected = !item.disabled && (highlightIdx === idx || blinkingId === item.id || openSubmenuId === item.id);
              const isBlinking = blinkingId === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  className={`gg-menu-row ${isSelected ? "is-active" : ""} ${isBlinking ? "is-blinking" : ""} ${
                    item.disabled ? "is-disabled" : ""
                  } ${item.danger ? "is-danger" : ""}`.trim()}
                  onMouseMove={(e) => handleRowMouseMove(idx, item, e)}
                  onClick={() => activateNode(item)}
                >
                  <span className="gg-menu-glyph-col" aria-hidden="true">
                    {item.checked ? <Check size={12} strokeWidth={2.4} /> : null}
                  </span>
                  <span className="gg-menu-label">{displayLabel}</span>
                  {item.badge && <span className="gg-menu-badge">{item.badge}</span>}
                  {displayShortcut && (
                    <span className="gg-menu-shortcut">{formatShortcutGlyphs(displayShortcut)}</span>
                  )}
                  {item.submenu?.length ? (
                    <span className="gg-menu-submenu-arrow" aria-hidden="true">
                      <ChevronRight size={13} strokeWidth={2.1} />
                    </span>
                  ) : null}
                </button>
              );
            })}

            {hasHelpSearch && helpQuery.trim().length > 0 && (
              <>
                <div className="gg-menu-separator" role="separator" />
                {helpMatches.length === 0 ? (
                  <div className="gg-menu-row is-disabled">
                    <span className="gg-menu-glyph-col" />
                    <span className="gg-menu-label">{t("menubar.search.empty")}</span>
                  </div>
                ) : (
                  helpMatches.map((m, idx) => (
                    <button
                      key={`search-hit-${m.id}`}
                      type="button"
                      role="menuitem"
                      className={`gg-menu-row has-crumb ${helpCursor === idx ? "is-active" : ""} ${
                        blinkingId === m.id ? "is-blinking" : ""
                      }`.trim()}
                      onMouseEnter={() => setHelpCursor(idx)}
                      onClick={() => triggerActionWithBlink(m.id, m.action)}
                    >
                      <span className="gg-menu-glyph-col" aria-hidden="true">
                        <Search size={11} strokeWidth={2.2} />
                      </span>
                      <span className="gg-menu-search-result-text">
                        <span className="gg-menu-label">{m.label}</span>
                        <span className="gg-menu-search-crumb">{m.breadcrumb}</span>
                      </span>
                      {m.shortcut && (
                        <span className="gg-menu-shortcut">{formatShortcutGlyphs(m.shortcut)}</span>
                      )}
                    </button>
                  ))
                )}
              </>
            )}
          </div>
        </LiquidGlassSurface>
      </motion.div>

      <AnimatePresence onExitComplete={() => measurePanelRectsRef.current(false)}>
        {!closing && openSubmenuParent?.submenu && submenuFrame && (
          <motion.div
            key={`submenu-${openSubmenuParent.id}`}
            ref={submenuRef}
            className="gg-menu-submenu-floating"
            style={{
              ...submenuStyle,
              transformOrigin: submenuFrame.openedSide === "right" ? "0% 18%" : "100% 18%",
            }}
            data-cc-glass-tile="true"
            data-cc-radius={MENU_GLASS_RADIUS}
            initial={
              reduceMotion
                ? { opacity: 0 }
                : {
                    opacity: 0,
                    scaleX: MOTION_TIMINGS.menu.submenuInitialScaleX,
                    scaleY: MOTION_TIMINGS.menu.submenuInitialScaleY,
                    x:
                      submenuFrame.openedSide === "right"
                        ? -MOTION_TIMINGS.menu.submenuOffsetX
                        : MOTION_TIMINGS.menu.submenuOffsetX,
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
                    x:
                      submenuFrame.openedSide === "right"
                        ? -MOTION_TIMINGS.menu.submenuOffsetX
                        : MOTION_TIMINGS.menu.submenuOffsetX,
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
            onMouseEnter={() => {
              if (subHoldTimerRef.current !== null) {
                window.clearTimeout(subHoldTimerRef.current);
                subHoldTimerRef.current = null;
              }
            }}
          >
            <LiquidGlassSurface
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              kind="dock"
              backdropMode={glassBackdropMode}
              width={236}
              borderRadius={MENU_GLASS_RADIUS}
              padding={0}
              className="gg-cc-glass-tile gg-menu-glass-tile"
            >
              <div className="gg-menu-list" role="menu" aria-label={openSubmenuParent.label}>
                {openSubmenuParent.submenu.map((subItem, sIdx) => {
                  if (subItem.kind === "separator") {
                    return <div key={subItem.id} className="gg-menu-separator" role="separator" />;
                  }
                  if (subItem.kind === "section-header") {
                    return (
                      <div key={subItem.id} className="gg-menu-section-header" role="presentation">
                        {subItem.label}
                      </div>
                    );
                  }
                  const subSelected = !subItem.disabled && (subHighlightIdx === sIdx || blinkingId === subItem.id);
                  return (
                    <button
                      key={subItem.id}
                      type="button"
                      role="menuitem"
                      disabled={subItem.disabled}
                      className={`gg-menu-row ${subSelected ? "is-active" : ""} ${
                        blinkingId === subItem.id ? "is-blinking" : ""
                      } ${subItem.disabled ? "is-disabled" : ""}`.trim()}
                      onMouseEnter={() => !subItem.disabled && setSubHighlightIdx(sIdx)}
                      onClick={() => activateNode(subItem)}
                    >
                      <span className="gg-menu-glyph-col" aria-hidden="true">
                        {subItem.checked ? <Check size={12} strokeWidth={2.4} /> : null}
                      </span>
                      <span className="gg-menu-label">{subItem.label}</span>
                      {subItem.badge && <span className="gg-menu-badge">{subItem.badge}</span>}
                      {subItem.shortcut && (
                        <span className="gg-menu-shortcut">{formatShortcutGlyphs(subItem.shortcut)}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </LiquidGlassSurface>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
