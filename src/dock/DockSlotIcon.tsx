import { DockSampleIcon } from "../assets/slots/icons";
import { SquircleFrame } from "../shared/ui/SquircleFrame";
import type { DockSlotItem } from "./dockTypes";

const MONOGRAM_PALETTES: ReadonlyArray<readonly [string, string]> = [
  ["#3b82f6", "#1d4ed8"],
  ["#10b981", "#047857"],
  ["#f59e0b", "#d97706"],
  ["#8b5cf6", "#6d28d9"],
  ["#ec4899", "#be185d"],
  ["#06b6d4", "#0e7490"],
];

function pickPalette(label: string): readonly [string, string] {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % MONOGRAM_PALETTES.length;
  return MONOGRAM_PALETTES[idx] ?? MONOGRAM_PALETTES[0]!;
}

function deriveSmartInitials(label: string): string {
  const words = label
    .trim()
    .split(/[\s\-_.]+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]!.charAt(0)}${words[1]!.charAt(0)}`.toUpperCase();
  }
  const single = words[0] ?? "A";
  const caps = single.slice(1).match(/[A-Z]/);
  if (caps && caps[0]) {
    return `${single.charAt(0).toUpperCase()}${caps[0]}`;
  }
  return single.charAt(0).toUpperCase();
}

export function DockSlotIcon({
  item,
  size,
}: {
  item: Pick<DockSlotItem, "label" | "iconKey" | "iconDataUrl" | "iconFullBleed" | "kind" | "trashFull">;
  size: number;
}) {
  if (item.iconDataUrl) {
    const plated = !item.iconFullBleed;
    return (
      <SquircleFrame size={size} fullBleed={item.iconFullBleed}>
        <img
          src={item.iconDataUrl}
          alt=""
          draggable={false}
          className={`gg-dock-icon-img ${plated ? "gg-dock-icon-img--plated" : ""}`}
        />
      </SquircleFrame>
    );
  }

  if (item.kind === "trash" || item.iconKey === "trash") {
    return (
      <SquircleFrame size={size} fullBleed className="gg-dock-trash-frame">
        <DockSampleIcon kind="trash" size={size} trashFull={Boolean(item.trashFull)} />
      </SquircleFrame>
    );
  }

  if (item.kind === "finder" || item.iconKey === "finder") {
    return (
      <SquircleFrame size={size} fullBleed className="gg-dock-finder-frame">
        <DockSampleIcon kind="finder" size={size} />
      </SquircleFrame>
    );
  }

  if (
    item.iconKey === "browser" ||
    item.iconKey === "terminal" ||
    item.iconKey === "music" ||
    item.iconKey === "notes" ||
    item.iconKey === "settings" ||
    item.iconKey === "legacy-win"
  ) {
    const innerSize = item.iconFullBleed ? size : Math.round(size * 0.72);
    return (
      <SquircleFrame size={size} fullBleed={item.iconFullBleed}>
        <DockSampleIcon kind={item.iconKey} size={innerSize} />
      </SquircleFrame>
    );
  }

  const [c1, c2] = pickPalette(item.label);
  const initials = deriveSmartInitials(item.label);
  return (
    <SquircleFrame size={size} fullBleed={item.iconFullBleed}>
      <span
        className="gg-dock-fallback-tile"
        style={{
          background: item.iconFullBleed
            ? `linear-gradient(155deg, ${c1}, ${c2})`
            : `linear-gradient(155deg, ${c1}e8, ${c2}eb)`,
          width: item.iconFullBleed ? "100%" : "72%",
          height: item.iconFullBleed ? "100%" : "72%",
          borderRadius: item.iconFullBleed ? undefined : `${Math.round(size * 0.16)}px`,
        }}
      >
        {initials}
      </span>
    </SquircleFrame>
  );
}
