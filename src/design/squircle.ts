/**
 * Continuous-corner (superellipse) geometry helpers for Liquid Glass capsules, plates, and app icons.
 */
export function clampSquircleRadius(width: number, height: number, radius: number): number {
  const maxR = Math.max(0, Math.min(width, height) / 2);
  if (!Number.isFinite(radius)) return maxR * 0.25;
  return Math.max(0, Math.min(maxR, radius));
}

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

/**
 * Generates an SVG closed path approximation of a macOS continuous-corner squircle.
 * Uses superellipse exponent `n = 4.5` so corners blend curvature smoothly into straight edges.
 */
export function generateSquirclePath(
  width: number,
  height: number,
  radius: number,
  cornerExponent = 4.5,
  stepsPerCorner = 9
): string {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const r = clampSquircleRadius(w, h, radius);
  if (r <= 0.5) {
    return `M 0 0 H ${fmt(w)} V ${fmt(h)} H 0 Z`;
  }

  // Extend the blend zone slightly so a superellipse visually tracks macOS corner fullness.
  const span = Math.min(Math.min(w, h) / 2, r * 1.24);
  const p = 2 / Math.max(2, cornerExponent);
  const pts: string[] = [];

  const pushPoint = (x: number, y: number, cmd: "M" | "L" = "L") => {
    pts.push(`${cmd} ${fmt(x)} ${fmt(y)}`);
  };

  // Top edge -> Top-right corner
  pushPoint(span, 0, "M");
  pushPoint(w - span, 0);
  for (let i = 1; i <= stepsPerCorner; i++) {
    const theta = (i / stepsPerCorner) * (Math.PI / 2);
    const dx = Math.pow(Math.sin(theta), p) * span;
    const dy = span - Math.pow(Math.cos(theta), p) * span;
    pushPoint(w - span + dx, dy);
  }

  // Right edge -> Bottom-right corner
  pushPoint(w, h - span);
  for (let i = 1; i <= stepsPerCorner; i++) {
    const theta = (i / stepsPerCorner) * (Math.PI / 2);
    const dx = span - Math.pow(Math.cos(theta), p) * span;
    const dy = Math.pow(Math.sin(theta), p) * span;
    pushPoint(w - dx, h - span + dy);
  }

  // Bottom edge -> Bottom-left corner
  pushPoint(span, h);
  for (let i = 1; i <= stepsPerCorner; i++) {
    const theta = (i / stepsPerCorner) * (Math.PI / 2);
    const dx = Math.pow(Math.sin(theta), p) * span;
    const dy = span - Math.pow(Math.cos(theta), p) * span;
    pushPoint(span - dx, h - dy);
  }

  // Left edge -> Top-left corner
  pushPoint(0, span);
  for (let i = 1; i <= stepsPerCorner; i++) {
    const theta = (i / stepsPerCorner) * (Math.PI / 2);
    const dx = span - Math.pow(Math.cos(theta), p) * span;
    const dy = Math.pow(Math.sin(theta), p) * span;
    pushPoint(dx, span - dy);
  }

  return `${pts.join(" ")} Z`;
}

export function buildSquircleMaskDataUrl(width: number, height: number, radius: number): string {
  const path = generateSquirclePath(width, height, radius);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><path d="${path}" fill="#ffffff"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Icon normalization decision (per Agent.md section 5):
 * full-bleed rounded-square icons stay unplated; non-squircle silhouettes rest inside a glass plate.
 */
export function needsIconGlassPlate(fullBleedRoundedSquare: boolean): boolean {
  return !fullBleedRoundedSquare;
}
