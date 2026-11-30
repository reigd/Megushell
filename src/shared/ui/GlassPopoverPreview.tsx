import { useState, type RefObject } from "react";
import { motion } from "motion/react";
import type { ResolvedTheme } from "../../design/glass.tokens";
import { MENUBAR_METRICS } from "../../design/menubar.tokens";
import { MOTION_SPRINGS, MOTION_TIMINGS, resolveTransition } from "../../design/motion.tokens";
import { VolumeStatusIcon } from "../../assets/slots/icons";
import type { GlassSurfaceBackdrop, GlassSurfaceRenderer } from "./GlassSurface";
import { LiquidGlassSurface } from "./LiquidGlassSurface";

export interface GlassPopoverPreviewProps {
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency?: boolean;
  reduceMotion?: boolean;
  wallpaperLuminance?: number;
  width?: number;
  renderer?: GlassSurfaceRenderer;
  backdrop?: RefObject<GlassSurfaceBackdrop | null> | null;
}

export function GlassPopoverPreview({
  slider,
  theme,
  reduceTransparency = false,
  reduceMotion = false,
  wallpaperLuminance,
  width = 256,
  renderer = "svg",
  backdrop = null,
}: GlassPopoverPreviewProps) {
  const [volume, setVolume] = useState(72);
  const transition = resolveTransition(MOTION_SPRINGS.popoverAppear, reduceMotion);

  return (
    <motion.div
      className="gg-popover-shell"
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: MOTION_TIMINGS.popover.initialScale, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: MOTION_TIMINGS.popover.exitDurationSec } }}
      transition={transition}
    >
      <LiquidGlassSurface
        slider={slider}
        theme={theme}
        reduceTransparency={reduceTransparency}
        kind="popover"
        wallpaperLuminance={wallpaperLuminance}
        width={width}
        borderRadius={MENUBAR_METRICS.popoverRadius}
        padding={MENUBAR_METRICS.popoverPadding}
        renderer={renderer}
        backdrop={backdrop}
      >
        <div className="gg-popover-body">
          <div className="gg-popover-header">
            <span className="gg-popover-title">Sound</span>
            <span className="gg-popover-meta">{volume}%</span>
          </div>

          <div className="gg-popover-slider-row">
            <VolumeStatusIcon size={15} level={volume / 100} />
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              aria-label="Output volume preview"
              className="gg-apple-range"
              onChange={(e) => setVolume(Number(e.target.value))}
            />
          </div>

          <div className="gg-popover-divider" />

          <div className="gg-popover-section-label">Output</div>
          <div className="gg-popover-device is-selected">
            <span className="gg-popover-device-dot" aria-hidden="true" />
            <span>Studio Display Speakers</span>
          </div>
          <div className="gg-popover-device">
            <span className="gg-popover-device-dot is-off" aria-hidden="true" />
            <span>Desk DAC Line Out</span>
          </div>
        </div>
      </LiquidGlassSurface>
    </motion.div>
  );
}
