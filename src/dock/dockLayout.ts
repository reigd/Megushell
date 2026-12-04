import {
  DOCK_METRICS,
  computeDockMagnificationArchLift,
  computeDockMagnificationScale,
  resolveIconSquircleRadius,
} from "../design/dock.tokens";
import type {
  BackgroundAppProcess,
  DockContextMenuPayload,
  DockPersistedConfig,
  DockPinRecord,
  DockPosition,
  DockRecentRecord,
  DockSettingsState,
  DockWindowBounds,
  MonitorSnapshot,
  RegionRect,
  TrackedWindow,
} from "../shared/ipc/types";
import { clampRectToViewport } from "./dockAutoHide";
import type { DockClickAction, DockRenderEntry, DockSlotItem } from "./dockTypes";

export const FINDER_SLOT_ID = "__finder__";
export const TRASH_SLOT_ID = "__trash__";

export function normalizePathKey(value: string): string {
  return value.trim().replace(/^"+|"+$/g, "").replace(/\//g, "\\").toLowerCase();
}

export function canonicalizeHelperExePath(exePath: string): string {
  const clean = exePath.trim().replace(/^"+|"+$/g, "").replace(/\//g, "\\");
  if (!clean) return "";
  return clean.replace(/\\bin(?:\\cef(?:\\[^\\]+)?)?\\steamwebhelper\.exe$/i, "\\steam.exe");
}

export function normalizeAumidKey(value: string): string {
  return value.trim().toLowerCase();
}

export function isExplorerExecutable(exePath: string, args = ""): boolean {
  if (args.trim().length > 0) return false;
  const norm = normalizePathKey(exePath);
  return norm === "c:\\windows\\explorer.exe" || norm.endsWith("\\explorer.exe");
}

export function isExplorerWindow(win: TrackedWindow): boolean {
  const exe = normalizePathKey(win.exePath);
  const aumid = normalizeAumidKey(win.aumid);
  if (aumid === "microsoft.windows.explorer") return true;
  if (exe.endsWith("\\explorer.exe") && win.title.trim().length > 0) return true;
  return false;
}

export function canonicalAppKey(exePath: string, aumid: string): string {
  const normAumid = normalizeAumidKey(aumid);
  if (normAumid) return `aumid:${normAumid}`;
  const normExe = normalizePathKey(canonicalizeHelperExePath(exePath));
  if (normExe) return `exe:${normExe}`;
  return "";
}

export function matchesPinIdentity(
  pin: Pick<DockPinRecord, "exePath" | "aumid" | "args">,
  exePath: string,
  aumid: string
): boolean {
  const pinAumid = normalizeAumidKey(pin.aumid);
  const candAumid = normalizeAumidKey(aumid);
  if (pinAumid && candAumid && pinAumid === candAumid) return true;

  const pinExe = normalizePathKey(canonicalizeHelperExePath(pin.exePath));
  const candExe = normalizePathKey(canonicalizeHelperExePath(exePath));
  if (pinExe && candExe && pinExe === candExe) return true;

  return false;
}

export function matchesExactPinRecord(
  pin: Pick<DockPinRecord, "exePath" | "aumid" | "args">,
  cand: Pick<DockPinRecord, "exePath" | "aumid" | "args">
): boolean {
  const pinAumid = normalizeAumidKey(pin.aumid);
  const candAumid = normalizeAumidKey(cand.aumid);
  if (pinAumid && candAumid) {
    return pinAumid === candAumid && pin.args.trim().toLowerCase() === cand.args.trim().toLowerCase();
  }
  const pinExe = normalizePathKey(pin.exePath);
  const candExe = normalizePathKey(cand.exePath);
  if (pinExe && candExe) {
    return pinExe === candExe && pin.args.trim().toLowerCase() === cand.args.trim().toLowerCase();
  }
  return false;
}

export function isLikelyPinnableAppPath(rawPath: string): boolean {
  const clean = rawPath.trim().replace(/^"+|"+$/g, "").replace(/\//g, "\\");
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (lower === "c:\\windows\\explorer.exe" || lower.endsWith("\\explorer.exe")) {
    return false;
  }
  return (
    lower.endsWith(".exe") ||
    lower.endsWith(".lnk") ||
    lower.endsWith(".appref-ms") ||
    lower.endsWith(".url")
  );
}

export function deriveAppNameFromPath(exePath: string, aumid: string, fallbackTitle: string): string {
  const canonicalExe = canonicalizeHelperExePath(exePath);
  if (canonicalExe.length > 0) {
    const file = canonicalExe.split("\\").pop() ?? "";
    const stripped = file.replace(/\.(exe|lnk)$/i, "").trim();
    if (stripped.toLowerCase() === "steamwebhelper") {
      return "Steam";
    }
    if (stripped.length > 0) {
      return stripped.charAt(0).toUpperCase() + stripped.slice(1);
    }
  }
  if (aumid.trim().length > 0) {
    const pkg = aumid.split("_")[0] ?? aumid;
    const shortPkg = pkg.split(".").pop() ?? pkg;
    if (shortPkg.length > 0) return shortPkg;
  }
  const cleanTitle = fallbackTitle.split("—")[0]?.split("-")[0]?.trim() ?? fallbackTitle.trim();
  return cleanTitle || "Application";
}

function collectPids(windows: TrackedWindow[], bg: BackgroundAppProcess[]): number[] {
  const set = new Set<number>();
  for (const w of windows) {
    if (w.pid > 0) set.add(w.pid);
  }
  for (const b of bg) {
    if (b.pid > 0) set.add(b.pid);
  }
  return Array.from(set);
}

export interface BuildDockInput {
  config: DockPersistedConfig;
  windows: TrackedWindow[];
  backgroundProcesses: BackgroundAppProcess[];
  iconCache?: Map<string, { iconDataUrl: string | null; iconFullBleed: boolean }>;
  trashFull?: boolean;
}

export function buildDockEntries({
  config,
  windows,
  backgroundProcesses,
  iconCache,
  trashFull = false,
}: BuildDockInput): DockRenderEntry[] {
  const usedWindowHwnds = new Set<number>();
  const usedBgPids = new Set<number>();

  // 1. Finder slot (Windows Explorer)
  const explorerWindows = windows.filter((w) => isExplorerWindow(w));
  for (const w of explorerWindows) usedWindowHwnds.add(w.hwnd);
  const explorerBg = backgroundProcesses.filter((b) => isExplorerExecutable(b.exePath));
  for (const b of explorerBg) usedBgPids.add(b.pid);

  const finderSlot: DockSlotItem = {
    slotId: FINDER_SLOT_ID,
    kind: "finder",
    section: "finder",
    label: "Finder",
    exePath: "C:\\Windows\\explorer.exe",
    aumid: "Microsoft.Windows.Explorer",
    args: "",
    iconKey: "finder",
    iconDataUrl: null,
    iconFullBleed: true,
    isPinned: true,
    isRecent: false,
    indicator: explorerWindows.length > 0 ? "running" : "none",
    isForeground: explorerWindows.some((w) => w.isForeground && !w.isMinimized),
    isFlashing: explorerWindows.some((w) => w.isFlashing),
    windows: explorerWindows,
    pids: explorerWindows.map((w) => w.pid).filter((pid) => pid > 0),
  };

  // 2. Pinned apps (filtered so bare Explorer never duplicates Finder)
  const pinnedSlots: DockSlotItem[] = [];
  for (const pin of config.pinnedApps) {
    if (isExplorerExecutable(pin.exePath, pin.args) || normalizeAumidKey(pin.aumid) === "microsoft.windows.explorer") {
      continue;
    }

    const matchedWindows = windows.filter(
      (w) => !usedWindowHwnds.has(w.hwnd) && matchesPinIdentity(pin, w.exePath, w.aumid)
    );
    for (const w of matchedWindows) usedWindowHwnds.add(w.hwnd);

    const matchedBg = backgroundProcesses.filter(
      (b) => !usedBgPids.has(b.pid) && matchesPinIdentity(pin, b.exePath, "")
    );
    for (const b of matchedBg) usedBgPids.add(b.pid);

    const key = canonicalAppKey(pin.exePath, pin.aumid);
    const cachedIcon = key ? iconCache?.get(key) : undefined;
    const firstWinWithIcon = matchedWindows.find((w) => w.iconDataUrl);

    const iconDataUrl = pin.iconDataUrl ?? cachedIcon?.iconDataUrl ?? firstWinWithIcon?.iconDataUrl ?? null;
    const iconFullBleed =
      firstWinWithIcon?.iconFullBleed ?? cachedIcon?.iconFullBleed ?? pin.iconFullBleed;

    const indicator =
      matchedWindows.length > 0 ? "running" : matchedBg.length > 0 ? "background" : "none";

    pinnedSlots.push({
      slotId: `pin:${pin.id}`,
      kind: "app",
      section: "pinned",
      label: pin.label,
      exePath: pin.exePath,
      aumid: pin.aumid,
      args: pin.args,
      iconKey: pin.iconKey,
      iconDataUrl,
      iconFullBleed,
      isPinned: true,
      isRecent: false,
      indicator,
      isForeground: matchedWindows.some((w) => w.isForeground && !w.isMinimized),
      isFlashing: matchedWindows.some((w) => w.isFlashing),
      windows: matchedWindows,
      pids: collectPids(matchedWindows, matchedBg),
    });
  }

  // 3. Running unpinned apps + up to 3 Recents (when enabled)
  const unpinnedGroups = new Map<
    string,
    {
      key: string;
      exePath: string;
      aumid: string;
      label: string;
      windows: TrackedWindow[];
      bg: BackgroundAppProcess[];
    }
  >();

  for (const w of windows) {
    if (usedWindowHwnds.has(w.hwnd)) continue;
    const canonicalExe = canonicalizeHelperExePath(w.exePath) || w.exePath;
    const key = canonicalAppKey(canonicalExe, w.aumid) || `hwnd:${w.hwnd}`;
    let group = unpinnedGroups.get(key);
    if (!group) {
      group = {
        key,
        exePath: canonicalExe,
        aumid: w.aumid,
        label: deriveAppNameFromPath(canonicalExe, w.aumid, w.title),
        windows: [],
        bg: [],
      };
      unpinnedGroups.set(key, group);
    }
    group.windows.push(w);
    usedWindowHwnds.add(w.hwnd);
  }

  // Attach matching background processes to unpinned running groups or recent apps
  for (const group of unpinnedGroups.values()) {
    for (const b of backgroundProcesses) {
      if (usedBgPids.has(b.pid)) continue;
      if (normalizePathKey(b.exePath) === normalizePathKey(group.exePath)) {
        group.bg.push(b);
        usedBgPids.add(b.pid);
      }
    }
  }

  const runningSlots: DockSlotItem[] = Array.from(unpinnedGroups.values()).map((g) => {
    const cached = iconCache?.get(g.key);
    const firstWithIcon = g.windows.find((w) => w.iconDataUrl);
    return {
      slotId: `run:${g.key}`,
      kind: "app",
      section: "running",
      label: g.label,
      exePath: g.exePath,
      aumid: g.aumid,
      args: "",
      iconDataUrl: firstWithIcon?.iconDataUrl ?? cached?.iconDataUrl ?? null,
      iconFullBleed: firstWithIcon?.iconFullBleed ?? cached?.iconFullBleed ?? false,
      isPinned: false,
      isRecent: false,
      indicator: "running",
      isForeground: g.windows.some((w) => w.isForeground && !w.isMinimized),
      isFlashing: g.windows.some((w) => w.isFlashing),
      windows: g.windows,
      pids: collectPids(g.windows, g.bg),
    };
  });

  // Up to 3 recently used unpinned apps
  if (config.settings.showSuggestedAndRecentApps) {
    const sortedRecents = [...config.recentApps]
      .sort((a, b) => b.lastUsedMs - a.lastUsedMs)
      .slice(0, 3);

    for (const recent of sortedRecents) {
      if (
        isExplorerExecutable(recent.exePath, recent.args) ||
        normalizeAumidKey(recent.aumid) === "microsoft.windows.explorer"
      ) {
        continue;
      }
      const alreadyPinned = pinnedSlots.some((p) => matchesPinIdentity(p, recent.exePath, recent.aumid));
      const alreadyRunning = runningSlots.some((r) => matchesPinIdentity(r, recent.exePath, recent.aumid));
      if (alreadyPinned || alreadyRunning) continue;

      const matchedBg = backgroundProcesses.filter(
        (b) => !usedBgPids.has(b.pid) && matchesPinIdentity(recent, b.exePath, "")
      );
      for (const b of matchedBg) usedBgPids.add(b.pid);

      const key = canonicalAppKey(recent.exePath, recent.aumid);
      const cached = key ? iconCache?.get(key) : undefined;
      runningSlots.push({
        slotId: `recent:${recent.id}`,
        kind: "app",
        section: "running",
        label: recent.label,
        exePath: recent.exePath,
        aumid: recent.aumid,
        args: recent.args,
        iconKey: recent.iconKey,
        iconDataUrl: recent.iconDataUrl ?? cached?.iconDataUrl ?? null,
        iconFullBleed: cached?.iconFullBleed ?? recent.iconFullBleed,
        isPinned: false,
        isRecent: true,
        indicator: matchedBg.length > 0 ? "background" : "none",
        isForeground: false,
        isFlashing: false,
        windows: [],
        pids: matchedBg.map((b) => b.pid),
      });
    }
  }

  // 4. Trash slot (Recycle Bin)
  const trashSlot: DockSlotItem = {
    slotId: TRASH_SLOT_ID,
    kind: "trash",
    section: "trash",
    label: "Trash",
    exePath: "shell:RecycleBinFolder",
    aumid: "",
    args: "",
    iconKey: "trash",
    iconDataUrl: null,
    iconFullBleed: true,
    trashFull: Boolean(trashFull),
    isPinned: true,
    isRecent: false,
    indicator: "none",
    isForeground: false,
    isFlashing: false,
    windows: [],
    pids: [],
  };

  const entries: DockRenderEntry[] = [{ type: "item", item: finderSlot }];
  for (const item of pinnedSlots) {
    entries.push({ type: "item", item });
  }
  if (runningSlots.length > 0) {
    entries.push({ type: "separator", id: "sep-left" });
    for (const item of runningSlots) {
      entries.push({ type: "item", item });
    }
  }
  entries.push({ type: "separator", id: "sep-right" });
  entries.push({ type: "item", item: trashSlot });

  return entries;
}

/**
 * macOS Dock click rule:
 * - Never minimize the frontmost active app on click.
 * - Restore minimized windows or activate non-foreground window if running.
 * - Launch or surface a window when not running or running only in background.
 */
export function decideDockClickAction(item: DockSlotItem): DockClickAction {
  if (item.kind === "trash") {
    return { type: "launch" };
  }
  if (item.windows.length === 0) {
    return { type: "launch" };
  }
  if (item.windows.some((w) => w.isForeground && !w.isMinimized)) {
    return { type: "noop" };
  }
  const visible = item.windows.find((w) => !w.isMinimized);
  if (visible) {
    return { type: "activate", hwnd: visible.hwnd };
  }
  const firstMin = item.windows[0];
  return firstMin ? { type: "activate", hwnd: firstMin.hwnd } : { type: "launch" };
}

export function computeDockOverlayWindowBounds(params: {
  monitor: Pick<MonitorSnapshot, "left" | "top" | "right" | "bottom" | "dpiX">;
  settings: Pick<
    DockSettingsState,
    "iconSize" | "magnificationEnabled" | "magnifiedSize" | "position"
  >;
}): DockWindowBounds {
  const { monitor, settings } = params;
  const scale = Math.max(1, (monitor.dpiX || 96) / 96);
  const thickLogical = settings.iconSize + 24;
  const peakLogical = settings.magnificationEnabled
    ? Math.max(settings.iconSize, settings.magnifiedSize)
    : settings.iconSize;
  const archLiftLogical = settings.magnificationEnabled
    ? computeDockMagnificationArchLift(peakLogical, settings.iconSize)
    : 0;
  const magHeadroomLogical = peakLogical + archLiftLogical + 80;
  const totalDepthPx = Math.round((thickLogical + magHeadroomLogical) * scale);

  if (settings.position === "bottom") {
    return {
      left: monitor.left,
      top: Math.max(monitor.top, monitor.bottom - totalDepthPx),
      width: monitor.right - monitor.left,
      height: totalDepthPx,
    };
  }
  if (settings.position === "left") {
    return {
      left: monitor.left,
      top: monitor.top,
      width: totalDepthPx,
      height: monitor.bottom - monitor.top,
    };
  }
  return {
    left: Math.max(monitor.left, monitor.right - totalDepthPx),
    top: monitor.top,
    width: totalDepthPx,
    height: monitor.bottom - monitor.top,
  };
}

export function isDragClearOfDock(
  pointerX: number,
  pointerY: number,
  capsuleRect: { left: number; top: number; right: number; bottom: number },
  position: DockPosition,
  iconSize: number
): boolean {
  const threshold = Math.max(44, Math.round(iconSize * 0.78));
  if (position === "bottom") {
    const mainOut = Math.max(capsuleRect.left - pointerX, pointerX - capsuleRect.right, 0);
    return capsuleRect.top - pointerY >= threshold || mainOut >= threshold;
  }
  if (position === "left") {
    const mainOut = Math.max(capsuleRect.top - pointerY, pointerY - capsuleRect.bottom, 0);
    return pointerX - capsuleRect.right >= threshold || mainOut >= threshold;
  }
  const mainOut = Math.max(capsuleRect.top - pointerY, pointerY - capsuleRect.bottom, 0);
  return capsuleRect.left - pointerX >= threshold || mainOut >= threshold;
}

export function reorderPinnedList(
  pinnedApps: DockPinRecord[],
  fromIndex: number,
  toIndex: number
): DockPinRecord[] {
  if (fromIndex < 0 || fromIndex >= pinnedApps.length) return pinnedApps;
  const clampedTarget = Math.max(0, Math.min(pinnedApps.length - 1, toIndex));
  if (fromIndex === clampedTarget) return pinnedApps;
  const copy = [...pinnedApps];
  const [moved] = copy.splice(fromIndex, 1);
  if (!moved) return pinnedApps;
  copy.splice(clampedTarget, 0, moved);
  return copy;
}

export function recordRecentApp(
  recentApps: DockRecentRecord[],
  entry: Omit<DockRecentRecord, "lastUsedMs">,
  nowMs: number
): DockRecentRecord[] {
  const filtered = recentApps.filter(
    (r) => !matchesPinIdentity(r, entry.exePath, entry.aumid)
  );
  const next: DockRecentRecord[] = [{ ...entry, lastUsedMs: nowMs }, ...filtered];
  return next.slice(0, 3);
}

export interface DockTransformLayout {
  itemShifts: Map<string, number>;
  separatorShifts: Map<string, number>;
  totalDelta: number;
  backingScale: number;
}

export interface DockDragShiftLayout {
  itemTargetShifts: Map<string, number>;
  separatorTargetShifts: Map<string, number>;
  spanDelta: number;
}

export function computeDragTargetPinnedIndex(params: {
  pinnedRestCenters: readonly number[];
  pointerCenterOffset: number;
  slotPitch: number;
  currentTargetIndex: number;
  mode: "reorder" | "insert";
  hysteresisRatio?: number;
}): number {
  const {
    pinnedRestCenters,
    pointerCenterOffset,
    slotPitch,
    currentTargetIndex,
    mode,
    hysteresisRatio = 0.08,
  } = params;
  const count = pinnedRestCenters.length;
  if (count === 0) return 0;

  const hysteresisPx = Math.max(0, slotPitch * hysteresisRatio);

  if (mode === "reorder") {
    let idx = Math.max(0, Math.min(count - 1, currentTargetIndex));
    while (idx < count - 1) {
      const nextCenter = pinnedRestCenters[idx + 1]!;
      const currCenter = pinnedRestCenters[idx]!;
      const boundary = (currCenter + nextCenter) * 0.5 + hysteresisPx;
      if (pointerCenterOffset > boundary) {
        idx += 1;
      } else {
        break;
      }
    }
    while (idx > 0) {
      const prevCenter = pinnedRestCenters[idx - 1]!;
      const currCenter = pinnedRestCenters[idx]!;
      const boundary = (prevCenter + currCenter) * 0.5 - hysteresisPx;
      if (pointerCenterOffset < boundary) {
        idx -= 1;
      } else {
        break;
      }
    }
    return idx;
  }

  let idx = Math.max(0, Math.min(count, currentTargetIndex));
  while (idx < count) {
    const boundary = pinnedRestCenters[idx]! + hysteresisPx;
    if (pointerCenterOffset > boundary) {
      idx += 1;
    } else {
      break;
    }
  }
  while (idx > 0) {
    const boundary = pinnedRestCenters[idx - 1]! - hysteresisPx;
    if (pointerCenterOffset < boundary) {
      idx -= 1;
    } else {
      break;
    }
  }
  return idx;
}

export function computeDragVisualCrossOffset(params: {
  rawCrossLiftPx: number;
  removeThresholdPx: number;
  mainOutOfCapsulePx?: number;
  railDeadzonePx?: number;
  railDamping?: number;
  railLiftPx?: number;
}): { visualCrossLiftPx: number; liftProgress: number } {
  const {
    rawCrossLiftPx,
    removeThresholdPx,
    mainOutOfCapsulePx = 0,
    railDeadzonePx = 18,
    railDamping = 0.14,
    railLiftPx = 3,
  } = params;

  const detachDrive = Math.max(rawCrossLiftPx, mainOutOfCapsulePx);
  const dampedRail = railLiftPx + Math.max(-4, Math.min(4, rawCrossLiftPx * railDamping));
  if (detachDrive <= railDeadzonePx) {
    return { visualCrossLiftPx: dampedRail, liftProgress: 0 };
  }

  const rampSpan = Math.max(12, removeThresholdPx - railDeadzonePx);
  const t = Math.max(0, Math.min(1, (detachDrive - railDeadzonePx) / rampSpan));
  const smooth = t * t * (3 - 2 * t);
  const visualCrossLiftPx = dampedRail + (rawCrossLiftPx - dampedRail) * smooth;
  return { visualCrossLiftPx, liftProgress: smooth };
}

export function computeDockDragShifts(params: {
  entries: readonly DockRenderEntry[];
  baseSize: number;
  mode: "none" | "reorder-pinned" | "promote-running" | "remove-slot" | "external-pin";
  sourceSlotId?: string | null;
  targetPinnedIndex?: number;
  sourcePresence?: number;
  insertGapOpen?: number;
}): DockDragShiftLayout {
  const {
    entries,
    baseSize,
    mode,
    sourceSlotId = null,
    targetPinnedIndex = 0,
    sourcePresence = 1,
    insertGapOpen = 0,
  } = params;

  const itemTargetShifts = new Map<string, number>();
  const separatorTargetShifts = new Map<string, number>();
  for (const e of entries) {
    if (e.type === "separator") separatorTargetShifts.set(e.id, 0);
    else itemTargetShifts.set(e.item.slotId, 0);
  }

  if (mode === "none" || entries.length === 0) {
    return { itemTargetShifts, separatorTargetShifts, spanDelta: 0 };
  }

  const slotPitch = baseSize + DOCK_METRICS.capsuleGap;
  const presence = Math.max(0, Math.min(1, sourcePresence));
  const gapOpen = Math.max(0, Math.min(1, insertGapOpen));

  const pinnedMeta: Array<{ entryIndex: number; slotId: string }> = [];
  let sourceEntryIndex = -1;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    if (e.type === "item") {
      if (e.item.section === "pinned") {
        pinnedMeta.push({ entryIndex: i, slotId: e.item.slotId });
      }
      if (sourceSlotId && e.item.slotId === sourceSlotId) {
        sourceEntryIndex = i;
      }
    }
  }

  if (mode === "reorder-pinned") {
    if (sourceEntryIndex < 0) {
      return { itemTargetShifts, separatorTargetShifts, spanDelta: 0 };
    }
    const fromPinnedIdx = pinnedMeta.findIndex((p) => p.slotId === sourceSlotId);
    if (fromPinnedIdx < 0) {
      return { itemTargetShifts, separatorTargetShifts, spanDelta: 0 };
    }
    const clampedTarget = Math.max(0, Math.min(pinnedMeta.length - 1, targetPinnedIndex));
    const collapsePx = (1 - presence) * slotPitch;

    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i]!;
      let shift = 0;
      if (i < sourceEntryIndex) {
        shift += 0.5 * collapsePx;
      } else if (i > sourceEntryIndex) {
        shift -= 0.5 * collapsePx;
      }
      if (e.type === "separator") {
        separatorTargetShifts.set(e.id, shift);
      } else {
        itemTargetShifts.set(e.item.slotId, shift);
      }
    }

    for (let p = 0; p < pinnedMeta.length; p += 1) {
      if (p === fromPinnedIdx) continue;
      const meta = pinnedMeta[p]!;
      let reorderShift = 0;
      if (clampedTarget > fromPinnedIdx && p > fromPinnedIdx && p <= clampedTarget) {
        reorderShift = -slotPitch * presence;
      } else if (clampedTarget < fromPinnedIdx && p >= clampedTarget && p < fromPinnedIdx) {
        reorderShift = slotPitch * presence;
      }
      if (reorderShift !== 0) {
        itemTargetShifts.set(meta.slotId, (itemTargetShifts.get(meta.slotId) ?? 0) + reorderShift);
      }
    }

    return {
      itemTargetShifts,
      separatorTargetShifts,
      spanDelta: collapsePx === 0 ? 0 : -collapsePx,
    };
  }

  if (mode === "remove-slot") {
    if (sourceEntryIndex < 0) {
      return { itemTargetShifts, separatorTargetShifts, spanDelta: 0 };
    }
    const collapsePx = (1 - presence) * slotPitch;
    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i]!;
      let shift = 0;
      if (i < sourceEntryIndex) {
        shift = 0.5 * collapsePx;
      } else if (i > sourceEntryIndex) {
        shift = -0.5 * collapsePx;
      }
      if (e.type === "separator") {
        separatorTargetShifts.set(e.id, shift);
      } else {
        itemTargetShifts.set(e.item.slotId, shift);
      }
    }
    return {
      itemTargetShifts,
      separatorTargetShifts,
      spanDelta: collapsePx === 0 ? 0 : -collapsePx,
    };
  }

  const clampedInsertIdx = Math.max(0, Math.min(pinnedMeta.length, targetPinnedIndex));
  const insertEntryIndex =
    clampedInsertIdx < pinnedMeta.length
      ? pinnedMeta[clampedInsertIdx]!.entryIndex
      : pinnedMeta.length > 0
        ? pinnedMeta[pinnedMeta.length - 1]!.entryIndex + 1
        : 1;

  const gapPx = gapOpen * slotPitch;
  const collapsePx = mode === "promote-running" && sourceEntryIndex >= 0 ? (1 - presence) * slotPitch : 0;

  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    let shift = i < insertEntryIndex ? -0.5 * gapPx : 0.5 * gapPx;
    if (mode === "promote-running" && sourceEntryIndex >= 0) {
      if (i < sourceEntryIndex) shift += 0.5 * collapsePx;
      else if (i > sourceEntryIndex) shift -= 0.5 * collapsePx;
    }
    if (e.type === "separator") {
      separatorTargetShifts.set(e.id, shift);
    } else {
      itemTargetShifts.set(e.item.slotId, shift);
    }
  }

  const netSpanDelta = gapPx - collapsePx;
  return {
    itemTargetShifts,
    separatorTargetShifts,
    spanDelta: netSpanDelta === 0 ? 0 : netSpanDelta,
  };
}

/**
 * Computes the rest-relative center coordinate inside an open external-pin Dock gap.
 */
export function computeExternalPinGapCenter(
  entries: readonly DockRenderEntry[],
  restCenters: ReadonlyMap<string, number>,
  baseSize: number,
  targetPinnedIndex: number
): number | null {
  if (entries.length === 0) return null;

  const slotPitch = baseSize + DOCK_METRICS.capsuleGap;
  const pinnedMeta: Array<{ entryIndex: number; slotId: string }> = [];
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    if (e.type === "item" && e.item.section === "pinned") {
      pinnedMeta.push({ entryIndex: i, slotId: e.item.slotId });
    }
  }

  const clampedInsertIdx = Math.max(0, Math.min(pinnedMeta.length, targetPinnedIndex));
  const insertEntryIndex =
    clampedInsertIdx < pinnedMeta.length
      ? pinnedMeta[clampedInsertIdx]!.entryIndex
      : pinnedMeta.length > 0
        ? pinnedMeta[pinnedMeta.length - 1]!.entryIndex + 1
        : 1;

  const prevEntry = insertEntryIndex > 0 ? entries[insertEntryIndex - 1] : undefined;
  if (prevEntry && prevEntry.type === "item") {
    return (restCenters.get(prevEntry.item.slotId) ?? 0) + 0.5 * slotPitch;
  }

  const nextEntry = entries[insertEntryIndex];
  if (nextEntry && nextEntry.type === "item") {
    return (restCenters.get(nextEntry.item.slotId) ?? 0) - 0.5 * slotPitch;
  }

  return 0;
}

/**
 * Computes pure-GPU transform shifts (translate3d + backing scale3d) for Dock
 * magnification without mutating DOM slot width/height on hot animation frames.
 */
export function computeDockMagnificationShifts(
  entries: readonly DockRenderEntry[],
  baseSize: number,
  restSpanPx: number,
  itemSizes: ReadonlyMap<string, number>
): DockTransformLayout {
  let totalDelta = 0;
  for (const entry of entries) {
    if (entry.type !== "item") continue;
    const sz = itemSizes.get(entry.item.slotId) ?? baseSize;
    totalDelta += Math.max(0, sz - baseSize);
  }

  const itemShifts = new Map<string, number>();
  const separatorShifts = new Map<string, number>();
  const halfTotal = totalDelta * 0.5;
  let accDelta = 0;

  for (const entry of entries) {
    if (entry.type === "separator") {
      separatorShifts.set(entry.id, accDelta - halfTotal);
    } else {
      const sz = itemSizes.get(entry.item.slotId) ?? baseSize;
      const d = Math.max(0, sz - baseSize);
      itemShifts.set(entry.item.slotId, accDelta + d * 0.5 - halfTotal);
      accDelta += d;
    }
  }

  const backingScale = restSpanPx > 0 ? (restSpanPx + totalDelta) / restSpanPx : 1;
  return { itemShifts, separatorShifts, totalDelta, backingScale };
}

export interface DockRestLayout {
  restCenters: Map<string, number>;
  separatorRestCenters: Map<string, number>;
  totalSpan: number;
  restOuterSpan: number;
}

/**
 * Computes uniform centered rest coordinates for every item and separator in the Dock.
 */
export function computeDockRestCenters(
  entries: readonly DockRenderEntry[],
  baseSize: number
): DockRestLayout {
  const itemCount = entries.filter((e) => e.type === "item").length;
  const sepCount = entries.length - itemCount;
  const sepTotalWidth = DOCK_METRICS.separatorWidth + DOCK_METRICS.separatorMarginX * 2;
  const totalSpan =
    itemCount * baseSize +
    sepCount * sepTotalWidth +
    Math.max(0, entries.length - 1) * DOCK_METRICS.capsuleGap;
  const restOuterSpan = totalSpan + DOCK_METRICS.capsulePaddingX * 2;

  let cursor = -totalSpan / 2;
  const restCenters = new Map<string, number>();
  const separatorRestCenters = new Map<string, number>();

  for (const entry of entries) {
    if (entry.type === "separator") {
      separatorRestCenters.set(entry.id, cursor + sepTotalWidth / 2);
      cursor += sepTotalWidth + DOCK_METRICS.capsuleGap;
    } else {
      restCenters.set(entry.item.slotId, cursor + baseSize / 2);
      cursor += baseSize + DOCK_METRICS.capsuleGap;
    }
  }

  return { restCenters, separatorRestCenters, totalSpan, restOuterSpan };
}

/**
 * Inverts the steady-state centered fisheye displacement map so the magnified peak
 * stays aligned with the cursor even on outer edge icons (Finder / Trash).
 */
export function resolveDockMagnificationFocusOffset(
  entries: readonly DockRenderEntry[],
  pointerOffsetPx: number,
  baseSize: number,
  peakSize: number,
  magnificationEnabled: boolean
): number {
  if (!magnificationEnabled || peakSize <= baseSize) {
    return pointerOffsetPx;
  }

  const { restCenters, restOuterSpan } = computeDockRestCenters(entries, baseSize);
  const items: Array<{ slotId: string; restCenter: number }> = [];
  for (const entry of entries) {
    if (entry.type !== "item") continue;
    const rc = restCenters.get(entry.item.slotId);
    if (rc !== undefined) {
      items.push({ slotId: entry.item.slotId, restCenter: rc });
    }
  }
  if (items.length === 0) return pointerOffsetPx;

  const steadySizes = new Map<string, number>();
  const steadyScreenOffset = (u: number): number => {
    steadySizes.clear();
    for (const item of items) {
      const scale = computeDockMagnificationScale(
        u - item.restCenter,
        baseSize,
        peakSize,
        true
      );
      steadySizes.set(item.slotId, baseSize * scale);
    }
    const shifts = computeDockMagnificationShifts(entries, baseSize, restOuterSpan, steadySizes);

    const first = items[0]!;
    const firstX = first.restCenter + (shifts.itemShifts.get(first.slotId) ?? 0);
    if (u <= first.restCenter) {
      const s0 = (steadySizes.get(first.slotId) ?? baseSize) / Math.max(1, baseSize);
      return firstX + (u - first.restCenter) * s0;
    }

    const last = items[items.length - 1]!;
    const lastX = last.restCenter + (shifts.itemShifts.get(last.slotId) ?? 0);
    if (u >= last.restCenter) {
      const sn = (steadySizes.get(last.slotId) ?? baseSize) / Math.max(1, baseSize);
      return lastX + (u - last.restCenter) * sn;
    }

    for (let i = 0; i < items.length - 1; i += 1) {
      const a = items[i]!;
      const b = items[i + 1]!;
      if (u >= a.restCenter && u <= b.restCenter) {
        const ax = a.restCenter + (shifts.itemShifts.get(a.slotId) ?? 0);
        const bx = b.restCenter + (shifts.itemShifts.get(b.slotId) ?? 0);
        const span = b.restCenter - a.restCenter;
        const t = span > 0 ? (u - a.restCenter) / span : 0;
        return ax + t * (bx - ax);
      }
    }

    return u;
  };

  const bound = Math.max(restOuterSpan + peakSize, Math.abs(pointerOffsetPx) + peakSize);
  let lo = -bound;
  let hi = bound;
  for (let iter = 0; iter < 16; iter += 1) {
    const mid = 0.5 * (lo + hi);
    if (steadyScreenOffset(mid) < pointerOffsetPx) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Resolves continuous hovered Dock slot and local magnified hit-envelope containment
 * across inter-icon gaps without dropping hover mid-sweep.
 */
export function resolveHoveredDockSlot(params: {
  entries: readonly DockRenderEntry[];
  restCenters: ReadonlyMap<string, number>;
  separatorRestCenters: ReadonlyMap<string, number>;
  itemShifts: ReadonlyMap<string, number>;
  separatorShifts: ReadonlyMap<string, number>;
  itemSizes: ReadonlyMap<string, number>;
  baseSize: number;
  restOuterSpan: number;
  totalDelta: number;
  pointerOffsetPx: number;
  inwardCrossPastCapsulePx: number;
}): { slotId: string | null; withinLocalEnvelope: boolean } {
  const {
    entries,
    restCenters,
    separatorRestCenters,
    itemShifts,
    separatorShifts,
    itemSizes,
    baseSize,
    restOuterSpan,
    totalDelta,
    pointerOffsetPx,
    inwardCrossPastCapsulePx,
  } = params;

  const expandedHalfSpan = (restOuterSpan + totalDelta) * 0.5;
  const items: Array<{ slotId: string; liveCenter: number; size: number }> = [];
  for (const entry of entries) {
    if (entry.type !== "item") continue;
    const rc = restCenters.get(entry.item.slotId);
    if (rc === undefined) continue;
    const shift = itemShifts.get(entry.item.slotId) ?? 0;
    const size = itemSizes.get(entry.item.slotId) ?? baseSize;
    items.push({ slotId: entry.item.slotId, liveCenter: rc + shift, size });
  }

  let nearestItem: { slotId: string; liveCenter: number; size: number } | null = null;
  let nearestDist = Number.POSITIVE_INFINITY;
  for (const it of items) {
    const d = Math.abs(pointerOffsetPx - it.liveCenter);
    if (d < nearestDist) {
      nearestDist = d;
      nearestItem = it;
    }
  }

  let withinLocalEnvelope = false;
  if (inwardCrossPastCapsulePx <= 0) {
    withinLocalEnvelope = Math.abs(pointerOffsetPx) <= expandedHalfSpan + 6;
  } else if (Math.abs(pointerOffsetPx) <= expandedHalfSpan + 8 && nearestItem) {
    const localProtrusion = Math.max(
      0,
      nearestItem.size -
        baseSize +
        computeDockMagnificationArchLift(nearestItem.size, baseSize) -
        DOCK_METRICS.capsulePaddingY
    );
    withinLocalEnvelope = inwardCrossPastCapsulePx <= localProtrusion + 12;
  }

  if (!withinLocalEnvelope) {
    return { slotId: null, withinLocalEnvelope: false };
  }

  const sepHalf = (DOCK_METRICS.separatorWidth + DOCK_METRICS.separatorMarginX * 2) * 0.5;
  const sepClearHalf = sepHalf + DOCK_METRICS.capsuleGap * 0.35;
  for (const [sepId, sepRest] of separatorRestCenters) {
    const sepCenter = sepRest + (separatorShifts.get(sepId) ?? 0);
    if (Math.abs(pointerOffsetPx - sepCenter) <= sepClearHalf) {
      return { slotId: null, withinLocalEnvelope: true };
    }
  }

  for (const it of items) {
    const halfBand = (it.size + DOCK_METRICS.capsuleGap) * 0.5;
    if (Math.abs(pointerOffsetPx - it.liveCenter) <= halfBand) {
      return { slotId: it.slotId, withinLocalEnvelope: true };
    }
  }

  if (nearestItem && nearestDist <= (nearestItem.size + DOCK_METRICS.capsuleGap) * 0.65) {
    return { slotId: nearestItem.slotId, withinLocalEnvelope: true };
  }

  return { slotId: null, withinLocalEnvelope: true };
}

export interface DockClickThroughInput {
  capsuleRect: { left: number; top: number; width: number; height: number };
  restCapsuleRect: { left: number; top: number; width: number; height: number };
  capsuleRadius: number;
  position: DockPosition;
  baseSize: number;
  dpr: number;
  viewportWidth: number;
  viewportHeight: number;
  entries: readonly DockRenderEntry[];
  restCenters: ReadonlyMap<string, number>;
  itemShifts: ReadonlyMap<string, number>;
  itemLayoutShifts: ReadonlyMap<string, number>;
  itemSizes: ReadonlyMap<string, number>;
  pointerInside: boolean;
  externalDragActive: boolean;
}

/**
 * Computes tight physical-pixel interactive regions for the Dock window:
 * - At rest: exact visible capsule bounds only (zero invisible dead zone above/around the Dock).
 * - During active external drag: slight 8 CSS px inward edge cushion so OLE drag jitter stays smooth.
 * - While actively hovered inside the Dock: capsule bounds + per-icon protruding rects strictly
 *   for magnified icons rising above the capsule rim.
 */
export function computeDockClickThroughRects(params: DockClickThroughInput): RegionRect[] {
  const {
    capsuleRect,
    restCapsuleRect,
    capsuleRadius,
    position,
    baseSize,
    dpr,
    viewportWidth,
    viewportHeight,
    entries,
    restCenters,
    itemShifts,
    itemLayoutShifts,
    itemSizes,
    pointerInside,
    externalDragActive,
  } = params;

  const baseCss = externalDragActive
    ? position === "bottom"
      ? {
          left: capsuleRect.left,
          top: capsuleRect.top - 8,
          width: capsuleRect.width,
          height: capsuleRect.height + 8,
        }
      : position === "left"
        ? {
            left: capsuleRect.left,
            top: capsuleRect.top,
            width: capsuleRect.width + 8,
            height: capsuleRect.height,
          }
        : {
            left: capsuleRect.left - 8,
            top: capsuleRect.top,
            width: capsuleRect.width + 8,
            height: capsuleRect.height,
          }
    : capsuleRect;

  const clampedBase = clampRectToViewport(baseCss, viewportWidth, viewportHeight);
  if (!clampedBase) {
    return [];
  }

  const basePhysW = Math.ceil(clampedBase.width * dpr);
  const basePhysH = Math.ceil(clampedBase.height * dpr);
  const rects: RegionRect[] = [
    {
      x: Math.floor(clampedBase.left * dpr),
      y: Math.floor(clampedBase.top * dpr),
      width: basePhysW,
      height: basePhysH,
      radius: Math.min(Math.round(capsuleRadius * dpr), Math.floor(Math.min(basePhysW, basePhysH) / 2)),
    },
  ];

  if (pointerInside && !externalDragActive) {
    const vertical = position === "left" || position === "right";
    const capCenterMain = vertical
      ? restCapsuleRect.top + restCapsuleRect.height / 2
      : restCapsuleRect.left + restCapsuleRect.width / 2;

    for (const entry of entries) {
      if (entry.type !== "item") continue;
      const slotId = entry.item.slotId;
      const sz = itemSizes.get(slotId) ?? baseSize;
      const archLift = computeDockMagnificationArchLift(sz, baseSize);
      const protrusion = sz - baseSize + archLift - DOCK_METRICS.capsulePaddingY;
      if (protrusion <= 0.5) continue;

      const iconCenter =
        capCenterMain +
        (restCenters.get(slotId) ?? 0) +
        (itemShifts.get(slotId) ?? 0) +
        (itemLayoutShifts.get(slotId) ?? 0);
      const halfMain = sz * 0.5 + DOCK_METRICS.capsuleGap * 0.5;
      const rawIconCss =
        position === "bottom"
          ? {
              left: iconCenter - halfMain,
              top: restCapsuleRect.top - protrusion - 2,
              width: halfMain * 2,
              height: protrusion + DOCK_METRICS.capsulePaddingY + 6,
            }
          : position === "left"
            ? {
                left: restCapsuleRect.left + restCapsuleRect.width - DOCK_METRICS.capsulePaddingY - 4,
                top: iconCenter - halfMain,
                width: protrusion + DOCK_METRICS.capsulePaddingY + 6,
                height: halfMain * 2,
              }
            : {
                left: restCapsuleRect.left - protrusion - 2,
                top: iconCenter - halfMain,
                width: protrusion + DOCK_METRICS.capsulePaddingY + 6,
                height: halfMain * 2,
              };

      const clampedLeft = Math.max(0, rawIconCss.left);
      const clampedTop = Math.max(0, rawIconCss.top);
      const clampedRight = Math.min(viewportWidth, rawIconCss.left + rawIconCss.width);
      const clampedBottom = Math.min(viewportHeight, rawIconCss.top + rawIconCss.height);
      const clampedW = clampedRight - clampedLeft;
      const clampedH = clampedBottom - clampedTop;
      if (clampedW < 1 || clampedH < 1) continue;

      const physW = Math.ceil(clampedW * dpr);
      const physH = Math.ceil(clampedH * dpr);
      rects.push({
        x: Math.floor(clampedLeft * dpr),
        y: Math.floor(clampedTop * dpr),
        width: physW,
        height: physH,
        radius: Math.min(
          Math.round(resolveIconSquircleRadius(sz) * dpr),
          Math.floor(Math.min(physW, physH) / 2)
        ),
      });
    }
  }

  return rects;
}

export function buildContextMenuPayload(
  item: DockSlotItem,
  openAtLogin: boolean,
  anchorScreenX: number,
  anchorScreenY: number,
  position: DockPosition
): DockContextMenuPayload {
  return {
    slotId: item.slotId,
    appLabel: item.label,
    kind: item.kind,
    exePath: item.exePath,
    aumid: item.aumid,
    args: item.args,
    isPinned: item.isPinned,
    isRunning: item.windows.length > 0,
    isBackgroundOnly: item.indicator === "background",
    pids: item.pids,
    windows: item.windows.map((w) => ({
      hwnd: w.hwnd,
      title: w.title || item.label,
      isForeground: w.isForeground,
      isMinimized: w.isMinimized,
    })),
    openAtLogin,
    ...(item.kind === "trash" ? { trashHasItems: Boolean(item.trashFull) } : {}),
    anchorScreenX,
    anchorScreenY,
    position,
  };
}
