import type { CSSProperties, ReactNode } from "react";
import { resolveIconSquircleRadius } from "../../design/dock.tokens";
import { needsIconGlassPlate } from "../../design/squircle";

export interface SquircleFrameProps {
  size: number;
  fullBleed?: boolean;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/**
 * Continuous-corner app icon frame matching macOS 27 icon normalization:
 * full-bleed rounded-square artwork stays unplated; non-squircle silhouettes rest inside a glass plate.
 */
export function SquircleFrame({
  size,
  fullBleed = true,
  children,
  className = "",
  style,
}: SquircleFrameProps) {
  const radius = resolveIconSquircleRadius(size);
  const plated = needsIconGlassPlate(fullBleed);

  return (
    <span
      className={`gg-squircle-icon ${plated ? "gg-squircle-icon--plated" : ""} ${className}`.trim()}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: `${radius}px`,
        ...style,
      }}
    >
      {children}
    </span>
  );
}
