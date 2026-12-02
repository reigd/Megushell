import { useEffect, useRef, useState, type RefObject } from "react";
import { motion } from "motion/react";
import { Check, ChevronRight } from "lucide-react";
import type { ResolvedTheme } from "../../design/glass.tokens";
import { MENUBAR_METRICS, formatShortcutGlyphs, type ShortcutSpec } from "../../design/menubar.tokens";
import { buildJellyCloseTransition, buildJellyOpenTransition, MOTION_TIMINGS } from "../../design/motion.tokens";
import type { GlassSurfaceBackdrop, GlassSurfaceRenderer } from "./GlassSurface";
import { LiquidGlassSurface } from "./LiquidGlassSurface";

export type MenuEntry =
  | {
      type: "item";
      id: string;
      label: string;
      shortcut?: ShortcutSpec;
      disabled?: boolean;
      checked?: boolean;
      hasSubmenu?: boolean;
    }
  | { type: "separator"; id: string };

export const SAMPLE_APP_MENU_ITEMS: readonly MenuEntry[] = [
  { type: "item", id: "about", label: "About This PC" },
  { type: "separator", id: "sep-1" },
  { type: "item", id: "settings", label: "GGShell Settings...", shortcut: { ctrl: true, key: "," } },
  { type: "item", id: "system-settings", label: "System Settings..." },
  { type: "separator", id: "sep-2" },
  { type: "item", id: "undo", label: "Undo", shortcut: { ctrl: true, key: "Z" } },
  { type: "item", id: "redo", label: "Redo", shortcut: { ctrl: true, shift: true, key: "Z" }, disabled: true },
  { type: "separator", id: "sep-3" },
  { type: "item", id: "recent", label: "Recent Items", hasSubmenu: true },
  { type: "item", id: "keep-in-dock", label: "Keep in Dock", checked: true },
  { type: "separator", id: "sep-4" },
  { type: "item", id: "quit", label: "Quit Safari", shortcut: { alt: true, key: "F4" } },
];

export interface GlassMenuDropdownProps {
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency?: boolean;
  reduceMotion?: boolean;
  wallpaperLuminance?: number;
  items?: readonly MenuEntry[];
  width?: number;
  highlightedId?: string | null;
  renderer?: GlassSurfaceRenderer;
  backdrop?: RefObject<GlassSurfaceBackdrop | null> | null;
  onSelect?: (id: string) => void;
}

export function GlassMenuDropdown({
  slider,
  theme,
  reduceTransparency = false,
  reduceMotion = false,
  wallpaperLuminance,
  items = SAMPLE_APP_MENU_ITEMS,
  width = MENUBAR_METRICS.menuMinWidth,
  highlightedId = "settings",
  renderer = "svg",
  backdrop = null,
  onSelect,
}: GlassMenuDropdownProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(highlightedId);
  const [blinkingId, setBlinkingId] = useState<string | null>(null);
  const blinkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (blinkTimerRef.current !== null) {
        window.clearTimeout(blinkTimerRef.current);
      }
    };
  }, []);

  const handleClick = (id: string, disabled?: boolean) => {
    if (disabled) return;
    if (blinkTimerRef.current !== null) {
      window.clearTimeout(blinkTimerRef.current);
    }
    setBlinkingId(id);
    blinkTimerRef.current = window.setTimeout(() => {
      blinkTimerRef.current = null;
      setBlinkingId(null);
      onSelect?.(id);
    }, reduceMotion ? 40 : MOTION_TIMINGS.menu.blinkStepMs * MOTION_TIMINGS.menu.blinkCount);
  };

  return (
    <motion.div
      className="gg-menu-motion-shell"
      style={{ transformOrigin: "18% 0%" }}
      initial={
        reduceMotion
          ? { opacity: 0 }
          : {
              opacity: 0,
              scaleX: MOTION_TIMINGS.menu.initialScaleX,
              scaleY: MOTION_TIMINGS.menu.initialScaleY,
              y: MOTION_TIMINGS.menu.initialY,
            }
      }
      animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scaleX: 1, scaleY: 1, y: 0 }}
      exit={{
        ...(reduceMotion
          ? { opacity: 0 }
          : {
              opacity: 0,
              scaleX: MOTION_TIMINGS.menu.closeScaleX,
              scaleY: MOTION_TIMINGS.menu.closeScaleY,
              y: MOTION_TIMINGS.menu.closeY,
            }),
        transition: buildJellyCloseTransition("menu", reduceMotion),
      }}
      transition={buildJellyOpenTransition("menu", reduceMotion)}
    >
      <LiquidGlassSurface
        slider={slider}
        theme={theme}
        reduceTransparency={reduceTransparency}
        kind="menu"
        wallpaperLuminance={wallpaperLuminance}
        width={width}
        borderRadius={MENUBAR_METRICS.menuRadius}
        padding={MENUBAR_METRICS.menuPadding}
        renderer={renderer}
        backdrop={backdrop}
      >
        <div className="gg-menu-list" role="menu" aria-label="Sample Menu">
          {items.map((entry) => {
            if (entry.type === "separator") {
              return <div key={entry.id} className="gg-menu-separator" role="separator" />;
            }

            const isActive = !entry.disabled && (hoveredId === entry.id || blinkingId === entry.id);
            const isBlinking = blinkingId === entry.id;

            return (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                disabled={entry.disabled}
                className={`gg-menu-row ${isActive ? "is-active" : ""} ${isBlinking ? "is-blinking" : ""} ${
                  entry.disabled ? "is-disabled" : ""
                }`.trim()}
                onMouseEnter={() => !entry.disabled && setHoveredId(entry.id)}
                onClick={() => handleClick(entry.id, entry.disabled)}
              >
                <span className="gg-menu-glyph-col" aria-hidden="true">
                  {entry.checked ? <Check size={12} strokeWidth={2.4} /> : null}
                </span>
                <span className="gg-menu-label">{entry.label}</span>
                {entry.shortcut && (
                  <span className="gg-menu-shortcut">{formatShortcutGlyphs(entry.shortcut)}</span>
                )}
                {entry.hasSubmenu && (
                  <span className="gg-menu-submenu-arrow" aria-hidden="true">
                    <ChevronRight size={13} strokeWidth={2.1} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </LiquidGlassSurface>
    </motion.div>
  );
}
