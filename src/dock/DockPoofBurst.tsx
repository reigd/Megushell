import type { CSSProperties } from "react";
import type { PoofParticleBurst } from "./dockTypes";

const PUFF_OFFSETS: ReadonlyArray<{ dx: number; dy: number; scale: number; delayMs: number }> = [
  { dx: 0, dy: -22, scale: 1.05, delayMs: 0 },
  { dx: 20, dy: -12, scale: 0.88, delayMs: 22 },
  { dx: 22, dy: 12, scale: 0.92, delayMs: 36 },
  { dx: -20, dy: -14, scale: 0.9, delayMs: 18 },
  { dx: -22, dy: 10, scale: 0.86, delayMs: 42 },
  { dx: 0, dy: 20, scale: 0.82, delayMs: 30 },
];

export function DockPoofBurstLayer({
  bursts,
  reduceMotion = false,
}: {
  bursts: readonly PoofParticleBurst[];
  reduceMotion?: boolean;
}) {
  if (bursts.length === 0) return null;

  return (
    <div className="gg-poof-layer" aria-hidden="true">
      {bursts.map((burst) => (
        <div
          key={burst.id}
          className={`gg-poof-origin ${reduceMotion ? "gg-poof-origin--reduced" : ""}`}
          style={{ left: `${burst.x}px`, top: `${burst.y}px` }}
        >
          <span className="gg-poof-core" />
          {PUFF_OFFSETS.map((puff, index) => (
            <span
              key={index}
              className="gg-poof-puff"
              style={
                {
                  "--poof-dx": `${puff.dx}px`,
                  "--poof-dy": `${puff.dy}px`,
                  "--poof-scale": puff.scale,
                  animationDelay: `${puff.delayMs}ms`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      ))}
    </div>
  );
}
