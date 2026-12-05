import { useState, type RefObject } from "react";
import { motion } from "motion/react";
import {
  DOCK_METRICS,
  computeDockMagnificationScale,
  resolveDockCapsuleRadius,
  resolveDockIndicatorStyle,
  type DockIndicatorState,
} from "../../design/dock.tokens";
import type { ResolvedTheme } from "../../design/glass.tokens";
import { MOTION_SPRINGS, resolveTransition } from "../../design/motion.tokens";
import { DockSampleIcon } from "../../assets/slots/icons";
import type { GlassSurfaceBackdrop, GlassSurfaceRenderer } from "./GlassSurface";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { SquircleFrame } from "./SquircleFrame";

export interface DockSampleEntry {
  id: string;
  label: string;
  icon: "finder" | "browser" | "terminal" | "music" | "notes" | "settings" | "legacy-win" | "trash";
  fullBleed: boolean;
  indicator: DockIndicatorState;
  dividerAfter?: boolean;
}

export const SAMPLE_DOCK_ENTRIES: readonly DockSampleEntry[] = [
  { id: "finder", label: "Finder", icon: "finder", fullBleed: true, indicator: "running" },
  { id: "browser", label: "Safari", icon: "browser", fullBleed: true, indicator: "running" },
  { id: "terminal", label: "Terminal", icon: "terminal", fullBleed: true, indicator: "running" },
  { id: "notes", label: "Notes", icon: "notes", fullBleed: true, indicator: "background" },
  { id: "legacy", label: "Mixer Utility", icon: "legacy-win", fullBleed: false, indicator: "none" },
  { id: "settings", label: "System Settings", icon: "settings", fullBleed: true, indicator: "none", dividerAfter: true },
  { id: "trash", label: "Trash", icon: "trash", fullBleed: true, indicator: "none" },
];

export interface GlassDockCapsuleProps {
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency?: boolean;
  reduceMotion?: boolean;
  wallpaperLuminance?: number;
  iconSize?: number;
  magnification?: boolean;
  entries?: readonly DockSampleEntry[];
  pinnedHoverLabel?: string | null;
  interactive?: boolean;
  renderer?: GlassSurfaceRenderer;
  backdrop?: RefObject<GlassSurfaceBackdrop | null> | null;
  onActivateItem?: (entry: DockSampleEntry) => void;
}

export function GlassDockCapsule({
  slider,
  theme,
  reduceTransparency = false,
  reduceMotion = false,
  wallpaperLuminance,
  iconSize = 52,
  magnification = false,
  entries = SAMPLE_DOCK_ENTRIES,
  pinnedHoverLabel = null,
  interactive = true,
  renderer = "svg",
  backdrop = null,
  onActivateItem,
}: GlassDockCapsuleProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const capsuleRadius = resolveDockCapsuleRadius(iconSize);
  const stepPx = iconSize + DOCK_METRICS.capsuleGap;
  const maxMagSize = Math.min(DOCK_METRICS.iconSizeMax, Math.round(iconSize * 1.55));
  const spring = resolveTransition(MOTION_SPRINGS.dockMagnify, reduceMotion);

  const visibleEntries = entries;
  const computedItems = visibleEntries.map((entry, idx) => {
    const distance = hoveredIdx === null ? null : Math.abs(idx - hoveredIdx) * stepPx;
    const scale = computeDockMagnificationScale(distance, iconSize, maxMagSize, magnification);
    const scaledSize = Math.round(iconSize * scale);
    return { entry, idx, scaledSize };
  });

  const activeLabelIdx =
    hoveredIdx !== null
      ? hoveredIdx
      : pinnedHoverLabel
        ? computedItems.findIndex((c) => c.entry.id === pinnedHoverLabel)
        : -1;

  let activeLabelX = 0;
  let activeLabelBottom = 0;
  let activeLabelText = "";
  if (activeLabelIdx >= 0 && computedItems[activeLabelIdx]) {
    let cursorX = DOCK_METRICS.capsulePaddingX;
    for (let j = 0; j < activeLabelIdx; j++) {
      const item = computedItems[j]!;
      cursorX += item.scaledSize + DOCK_METRICS.capsuleGap;
      if (item.entry.dividerAfter) {
        cursorX += DOCK_METRICS.separatorWidth + 8 + DOCK_METRICS.capsuleGap;
      }
    }
    const target = computedItems[activeLabelIdx]!;
    activeLabelX = cursorX + target.scaledSize / 2;
    activeLabelBottom = 5 + Math.max(iconSize + 9, target.scaledSize + 10) + 12;
    activeLabelText =
      target.entry.indicator === "background"
        ? `${target.entry.label} · Running in Background`
        : target.entry.label;
  }

  return (
    <div
      className="gg-dock-wrap"
      onMouseLeave={() => interactive && setHoveredIdx(null)}
    >
      {activeLabelIdx >= 0 && (
        <div
          className={`gg-dock-hover-pill ${theme === "light" ? "gg-theme-light" : "gg-theme-dark"}`}
          style={{
            left: `${activeLabelX}px`,
            bottom: `${activeLabelBottom}px`,
          }}
        >
          <LiquidGlassSurface
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            kind="popover"
            wallpaperLuminance={wallpaperLuminance}
            borderRadius={DOCK_METRICS.hoverLabelRadius}
            padding={`${DOCK_METRICS.hoverLabelPaddingY}px ${DOCK_METRICS.hoverLabelPaddingX}px`}
            renderer="svg"
          >
            <span className="gg-dock-hover-text">{activeLabelText}</span>
          </LiquidGlassSurface>
        </div>
      )}

      <LiquidGlassSurface
        slider={slider}
        theme={theme}
        reduceTransparency={reduceTransparency}
        kind="dock"
        wallpaperLuminance={wallpaperLuminance}
        borderRadius={capsuleRadius}
        padding={`${DOCK_METRICS.capsulePaddingY}px ${DOCK_METRICS.capsulePaddingX}px 5px`}
        renderer={renderer}
        backdrop={backdrop}
      >
        <div
          className="gg-dock-row"
          role="toolbar"
          aria-label="GGShell Dock"
          style={{ gap: `${DOCK_METRICS.capsuleGap}px` }}
        >
          {computedItems.map(({ entry, idx, scaledSize }) => {
            const isHovered = hoveredIdx === idx;
            const ind = resolveDockIndicatorStyle(entry.indicator, theme);
            const hoverTitle =
              entry.indicator === "background" ? `${entry.label} · Running in Background` : entry.label;

            return (
              <div className="gg-dock-slot-group" key={entry.id}>
                <div
                  className="gg-dock-item-slot"
                  style={{ width: `${scaledSize}px`, height: `${iconSize + 9}px` }}
                >
                  <motion.button
                    type="button"
                    className="gg-dock-item-btn"
                    aria-label={hoverTitle}
                    onMouseEnter={() => interactive && setHoveredIdx(idx)}
                    onClick={() => onActivateItem?.(entry)}
                    animate={{
                      scale: magnification ? 1 : isHovered ? 1.05 : 1,
                      width: scaledSize,
                      height: scaledSize,
                      y: -(scaledSize - iconSize) * (0.5 + DOCK_METRICS.magnificationArchLiftRatio),
                    }}
                    transition={spring}
                  >
                    <SquircleFrame
                      size={scaledSize}
                      fullBleed={entry.fullBleed}
                      className={
                        entry.icon === "trash"
                          ? "gg-dock-trash-frame"
                          : entry.icon === "finder"
                            ? "gg-dock-finder-frame"
                            : undefined
                      }
                    >
                      <DockSampleIcon kind={entry.icon} size={scaledSize} />
                    </SquircleFrame>
                  </motion.button>

                  <span className="gg-dock-indicator-row" aria-hidden="true">
                    {ind && (
                      <span
                        className="gg-dock-dot"
                        style={{
                          width: `${ind.sizePx}px`,
                          height: `${ind.sizePx}px`,
                          background: ind.background,
                          opacity: ind.opacity,
                        }}
                      />
                    )}
                  </span>
                </div>

                {entry.dividerAfter && (
                  <span
                    className="gg-dock-separator"
                    style={{ height: `${Math.round(iconSize * DOCK_METRICS.separatorHeightRatio)}px` }}
                    aria-hidden="true"
                  />
                )}
              </div>
            );
          })}
        </div>
      </LiquidGlassSurface>
    </div>
  );
}
