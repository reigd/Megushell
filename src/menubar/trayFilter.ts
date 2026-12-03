import type { TrayIconEntry } from "../shared/ipc/types";

export const MAX_HIDDEN_TRAY_ICONS = 256;

export type TrayIconFilterIdentity = Pick<
  TrayIconEntry,
  "id" | "exePath" | "uid" | "appName" | "tooltip"
>;

/**
 * Returns a persistent filter key for a Windows tray icon.
 * Prefers GUID (`g:...`), then normalized executable path + uid (`exe:...#uid`),
 * then display name/tooltip + uid (`name:...#uid`), so hiding survives restarts
 * even when the backing `HWND` changes.
 */
export function getTrayIconFilterKey(icon: TrayIconFilterIdentity): string {
  const idLower = icon.id.trim().toLowerCase();
  if (idLower.startsWith("g:")) {
    return idLower;
  }

  const exeNorm = icon.exePath.trim().replace(/\//g, "\\").toLowerCase();
  if (exeNorm.length > 0) {
    return `exe:${exeNorm}#${icon.uid}`;
  }

  const label = (icon.appName || icon.tooltip).trim().toLowerCase();
  if (label.length > 0) {
    return `name:${label}#${icon.uid}`;
  }

  return idLower;
}

export function normalizeHiddenTrayIcons(raw?: readonly string[]): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const normalized = item.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= MAX_HIDDEN_TRAY_ICONS) break;
  }
  return out;
}

export function isTrayIconHidden(
  icon: TrayIconFilterIdentity,
  hiddenKeys?: readonly string[]
): boolean {
  if (!hiddenKeys?.length) return false;
  const normalized = normalizeHiddenTrayIcons(hiddenKeys);
  if (normalized.length === 0) return false;
  const set = new Set(normalized);
  return set.has(getTrayIconFilterKey(icon)) || set.has(icon.id.trim().toLowerCase());
}

export function filterVisibleTrayIcons<T extends TrayIconFilterIdentity>(
  icons: readonly T[],
  hiddenKeys?: readonly string[]
): T[] {
  if (!hiddenKeys?.length) {
    return icons.slice();
  }
  const normalized = normalizeHiddenTrayIcons(hiddenKeys);
  if (normalized.length === 0) {
    return icons.slice();
  }
  const set = new Set(normalized);
  return icons.filter(
    (icon) => !set.has(getTrayIconFilterKey(icon)) && !set.has(icon.id.trim().toLowerCase())
  );
}

export function formatHiddenTrayKeyLabel(key: string): { title: string; subtitle: string } {
  const trimmed = key.trim();
  const lower = trimmed.toLowerCase();

  if (lower.startsWith("exe:")) {
    const payload = trimmed.slice(4);
    const hashIdx = payload.lastIndexOf("#");
    const pathPart = hashIdx > 0 ? payload.slice(0, hashIdx) : payload;
    const slashIdx = Math.max(pathPart.lastIndexOf("\\"), pathPart.lastIndexOf("/"));
    const basename = slashIdx >= 0 ? pathPart.slice(slashIdx + 1) : pathPart;
    return {
      title: basename || pathPart || trimmed,
      subtitle: pathPart,
    };
  }

  if (lower.startsWith("name:")) {
    const payload = trimmed.slice(5);
    const hashIdx = payload.lastIndexOf("#");
    const namePart = hashIdx > 0 ? payload.slice(0, hashIdx) : payload;
    return {
      title: namePart || trimmed,
      subtitle: "",
    };
  }

  if (lower.startsWith("g:")) {
    return {
      title: trimmed.slice(2).toUpperCase() || trimmed,
      subtitle: "GUID",
    };
  }

  return {
    title: trimmed,
    subtitle: "",
  };
}
