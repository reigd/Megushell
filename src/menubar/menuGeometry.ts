import type { ThemePreference } from "../design/glass.tokens";
import type { MenuBarAutohideMode, ShortcutSpec } from "../design/menubar.tokens";
import type { RecentItemEntry, SystemStatusSnapshot, TrackedWindow } from "../shared/ipc/types";
import type { HelpSearchMatch, MenuItemNode, TopMenuDefinition } from "./menuTypes";

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SubmenuPlacementResult {
  left: number;
  top: number;
  openedSide: "right" | "left";
}

function triangleAreaSign(p1: Point2D, p2: Point2D, p3: Point2D): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

/**
 * Checks whether a cursor point lies inside the diagonal triangular aim-corridor
 * from `anchor` toward the vertical edge of the currently open submenu panel.
 */
export function isPointInSubmenuCorridor(
  cursor: Point2D,
  anchor: Point2D,
  submenuRect: Rect2D,
  openedSide: "right" | "left"
): boolean {
  const edgeX = openedSide === "right" ? submenuRect.left : submenuRect.left + submenuRect.width;
  const minDist = Math.abs(edgeX - anchor.x);
  if (minDist < 4) return false;
  if (openedSide === "right" && cursor.x <= anchor.x) return false;
  if (openedSide === "left" && cursor.x >= anchor.x) return false;

  const pad = 8;
  const cornerTop: Point2D = { x: edgeX, y: submenuRect.top - pad };
  const cornerBottom: Point2D = {
    x: edgeX,
    y: submenuRect.top + submenuRect.height + pad,
  };

  const d1 = triangleAreaSign(cursor, anchor, cornerTop);
  const d2 = triangleAreaSign(cursor, cornerTop, cornerBottom);
  const d3 = triangleAreaSign(cursor, cornerBottom, anchor);

  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/**
 * Places a cascading submenu beside `parentRect`, flipping left if space on the right is insufficient.
 */
export function computeSubmenuFrame(
  parentRect: Rect2D,
  triggerTop: number,
  submenuWidth: number,
  submenuHeight: number,
  bounds: { left: number; top: number; right: number; bottom: number }
): SubmenuPlacementResult {
  const rightCandidate = parentRect.left + parentRect.width - 4;
  const fitsRight = rightCandidate + submenuWidth <= bounds.right - 4;
  const openedSide: "right" | "left" = fitsRight ? "right" : "left";

  const rawLeft = fitsRight ? rightCandidate : parentRect.left - submenuWidth + 4;
  const clampedLeft = Math.max(
    bounds.left + 4,
    Math.min(bounds.right - submenuWidth - 4, rawLeft)
  );
  const maxTop = Math.max(bounds.top + 4, bounds.bottom - submenuHeight - 4);
  const clampedTop = Math.max(bounds.top + 4, Math.min(maxTop, triggerTop - 5));

  return {
    left: Math.round(clampedLeft),
    top: Math.round(clampedTop),
    openedSide,
  };
}

export function isSelectableMenuItem(node: MenuItemNode | undefined): boolean {
  return Boolean(node && node.kind === "item" && !node.disabled);
}

/**
 * Finds the next selectable menu item index when stepping Up (-1) or Down (+1), wrapping safely.
 */
export function nextMenuNavIndex(
  items: readonly MenuItemNode[],
  currentIndex: number,
  delta: 1 | -1
): number {
  const n = items.length;
  if (n === 0) return -1;
  const start = currentIndex >= 0 && currentIndex < n ? currentIndex : delta > 0 ? -1 : n;

  for (let step = 1; step <= n; step++) {
    const idx = (((start + delta * step) % n) + n) % n;
    if (isSelectableMenuItem(items[idx])) {
      return idx;
    }
  }
  return -1;
}

/**
 * Type-ahead prefix search inside a menu list (cycles after `startAfterIndex`).
 */
export function findTypeAheadIndex(
  items: readonly MenuItemNode[],
  query: string,
  startAfterIndex = -1
): number {
  const needle = query.trim().toLowerCase();
  if (!needle || items.length === 0) return -1;

  for (let offset = 1; offset <= items.length; offset++) {
    const idx = (startAfterIndex + offset + items.length) % items.length;
    const item = items[idx];
    if (!item || !isSelectableMenuItem(item) || !item.label) continue;
    if (item.label.toLowerCase().startsWith(needle)) {
      return idx;
    }
  }

  for (let offset = 1; offset <= items.length; offset++) {
    const idx = (startAfterIndex + offset + items.length) % items.length;
    const item = items[idx];
    if (!item || !isSelectableMenuItem(item) || !item.label) continue;
    if (item.label.toLowerCase().includes(needle)) {
      return idx;
    }
  }
  return -1;
}

/**
 * Flattens all actionable menu items across menus for macOS Help › Search live results.
 */
export function filterHelpSearchEntries(
  menus: readonly TopMenuDefinition[],
  query: string,
  limit = 10
): HelpSearchMatch[] {
  const needle = query.trim().toLowerCase();
  const out: HelpSearchMatch[] = [];

  const walk = (nodes: readonly MenuItemNode[], path: string[]) => {
    for (const node of nodes) {
      if (node.kind !== "item" || !node.label || node.disabled) continue;
      const nextPath = [...path, node.label];
      if (node.action && !node.submenu?.length) {
        const lower = node.label.toLowerCase();
        const crumbLower = path.join(" ").toLowerCase();
        let score = 0;
        if (!needle) {
          score = 1;
        } else if (lower.startsWith(needle)) {
          score = 3;
        } else if (lower.includes(needle)) {
          score = 2;
        } else if (crumbLower.includes(needle)) {
          score = 1;
        }
        if (score > 0) {
          out.push({
            id: node.id,
            label: node.label,
            breadcrumb: path.join(" › "),
            shortcut: node.shortcut,
            action: node.action,
            score,
          });
        }
      }
      if (node.submenu?.length) {
        walk(node.submenu, nextPath);
      }
    }
  };

  for (const menu of menus) {
    if (menu.key === "apple") continue;
    walk(menu.items, [menu.title]);
  }

  out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return out.slice(0, Math.max(1, limit));
}

export interface MenuBarAutohideState {
  visible: boolean;
  allowEdgeReveal: boolean;
  reserveTopAppBar: boolean;
}

/**
 * Resolves macOS 4-mode menu bar auto-hide & D3D-exclusive fullscreen safety contract.
 */
export function resolveMenuBarAutohideState(params: {
  mode: MenuBarAutohideMode;
  isFullscreen: boolean;
  isD3dExclusive: boolean;
  isHoveredTopEdge: boolean;
  isMenuOpen: boolean;
}): MenuBarAutohideState {
  const { mode, isFullscreen, isD3dExclusive, isHoveredTopEdge, isMenuOpen } = params;

  if (isD3dExclusive) {
    return {
      visible: false,
      allowEdgeReveal: false,
      reserveTopAppBar: false,
    };
  }

  if (mode === "never") {
    return {
      visible: true,
      allowEdgeReveal: false,
      reserveTopAppBar: true,
    };
  }

  if (mode === "fullscreen") {
    if (!isFullscreen) {
      return {
        visible: true,
        allowEdgeReveal: false,
        reserveTopAppBar: true,
      };
    }
    return {
      visible: isMenuOpen || isHoveredTopEdge,
      allowEdgeReveal: true,
      reserveTopAppBar: false,
    };
  }

  if (mode === "desktop") {
    if (isFullscreen) {
      return {
        visible: true,
        allowEdgeReveal: false,
        reserveTopAppBar: false,
      };
    }
    return {
      visible: isMenuOpen || isHoveredTopEdge,
      allowEdgeReveal: true,
      reserveTopAppBar: false,
    };
  }

  // "always"
  return {
    visible: isMenuOpen || isHoveredTopEdge,
    allowEdgeReveal: true,
    reserveTopAppBar: false,
  };
}

const KNOWN_APP_NAMES: Record<string, string> = {
  "explorer.exe": "Finder",
  "code.exe": "Visual Studio Code",
  "cursor.exe": "Cursor",
  "antigravity.exe": "Antigravity",
  "devenv.exe": "Visual Studio",
  "windowsterminal.exe": "Terminal",
  "wt.exe": "Terminal",
  "powershell.exe": "Terminal",
  "pwsh.exe": "Terminal",
  "cmd.exe": "Command Prompt",
  "chrome.exe": "Google Chrome",
  "msedge.exe": "Microsoft Edge",
  "firefox.exe": "Firefox",
  "brave.exe": "Brave Browser",
  "opera.exe": "Opera",
  "vivaldi.exe": "Vivaldi",
  "arc.exe": "Arc",
  "zen.exe": "Zen Browser",
  "notepad.exe": "TextEdit",
  "notepad++.exe": "Notepad++",
  "sublime_text.exe": "Sublime Text",
  "spotify.exe": "Music",
  "discord.exe": "Discord",
  "telegram.exe": "Telegram",
  "slack.exe": "Slack",
  "ms-teams.exe": "Microsoft Teams",
  "teams.exe": "Microsoft Teams",
  "steam.exe": "Steam",
  "steamwebhelper.exe": "Steam",
  "obsidian.exe": "Obsidian",
  "notion.exe": "Notion",
  "figma.exe": "Figma",
  "blender.exe": "Blender",
  "vlc.exe": "VLC",
  "obs64.exe": "OBS Studio",
  "winword.exe": "Microsoft Word",
  "excel.exe": "Microsoft Excel",
  "powerpnt.exe": "PowerPoint",
  "outlook.exe": "Outlook",
  "olk.exe": "Outlook",
  "taskmgr.exe": "Activity Monitor",
  "calc.exe": "Calculator",
  "calculatorapp.exe": "Calculator",
  "mspaint.exe": "Paint",
  "snippingtool.exe": "Screenshot",
  "systemsettings.exe": "System Settings",
  "idea64.exe": "IntelliJ IDEA",
  "webstorm64.exe": "WebStorm",
  "pycharm64.exe": "PyCharm",
  "rider64.exe": "Rider",
  "clion64.exe": "CLion",
  "ggshell.exe": "GGShell",
};

export function resolveFrontmostAppDisplayName(frontWindow: TrackedWindow | null): string {
  if (!frontWindow) return "Finder";
  const exeName = frontWindow.exePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (exeName && KNOWN_APP_NAMES[exeName]) {
    return KNOWN_APP_NAMES[exeName];
  }
  if (exeName) {
    const raw = exeName.replace(/\.exe$/i, "");
    if (raw.length > 0) {
      const cleaned = raw
        .split(/[-_.\s]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
      return cleaned || raw.charAt(0).toUpperCase() + raw.slice(1);
    }
  }
  const cleanTitle = frontWindow.title.trim();
  return cleanTitle ? cleanTitle.slice(0, 24) : "Finder";
}

export interface FormattedClockParts {
  datePart: string;
  timePart: string;
}

export function formatMenuBarClockParts(
  now: Date,
  opts: {
    showDayOfWeek: boolean;
    showClockDate: boolean;
    clockUse24h: boolean;
    showClockSeconds: boolean;
    showClockAmPm?: boolean;
  }
): FormattedClockParts {
  const parts: string[] = [];
  if (opts.showDayOfWeek) {
    parts.push(now.toLocaleDateString("en-US", { weekday: "short" }));
  }
  if (opts.showClockDate) {
    parts.push(now.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
  }
  let timePart = now.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: opts.showClockSeconds ? "2-digit" : undefined,
    hour12: !opts.clockUse24h,
  });
  if (!opts.clockUse24h && opts.showClockAmPm === false) {
    timePart = timePart.replace(/\s*(AM|PM)$/i, "");
  }

  return {
    datePart: parts.join(" "),
    timePart,
  };
}

export function formatMenuBarClock(
  now: Date,
  opts: {
    showDayOfWeek: boolean;
    showClockDate: boolean;
    clockUse24h: boolean;
    showClockSeconds: boolean;
    showClockAmPm?: boolean;
  }
): string {
  const { datePart, timePart } = formatMenuBarClockParts(now, opts);
  if (datePart) {
    return `${datePart}  ${timePart}`;
  }
  return timePart;
}

function mappedShortcutItem(
  id: string,
  label: string,
  targetHwnd: number,
  displayShortcut: ShortcutSpec,
  sendKeys: { ctrl?: boolean; alt?: boolean; shift?: boolean; vkCode: number }
): MenuItemNode {
  return {
    id,
    kind: "item",
    label,
    shortcut: displayShortcut,
    disabled: !targetHwnd,
    action: {
      type: "shortcut",
      targetHwnd,
      ctrl: Boolean(sendKeys.ctrl),
      alt: Boolean(sendKeys.alt),
      shift: Boolean(sendKeys.shift),
      win: false,
      vkCode: sendKeys.vkCode,
      label,
    },
  };
}

export interface BuildMenuBarParams {
  frontWindow: TrackedWindow | null;
  allWindows: TrackedWindow[];
  recentItems: RecentItemEntry[];
  status: SystemStatusSnapshot;
  themePreference: ThemePreference;
}

export function buildMenuBarMenus(params: BuildMenuBarParams): TopMenuDefinition[] {
  const { frontWindow, allWindows, recentItems, status, themePreference } = params;
  const targetHwnd = frontWindow?.hwnd ?? 0;
  const targetPid = frontWindow?.pid ?? 0;
  const appName = resolveFrontmostAppDisplayName(frontWindow);
  const isFinder = appName === "Finder";
  const canSendShortcuts = targetHwnd !== 0 && !isFinder;

  const recentApps = recentItems.filter((item) => item.isApp).slice(0, 5);
  const recentDocs = recentItems.filter((item) => !item.isApp).slice(0, 6);
  const recentSubmenu: MenuItemNode[] =
    recentApps.length > 0 || recentDocs.length > 0
      ? [
          ...(recentApps.length > 0
            ? [
                { id: "recent-hdr-apps", kind: "section-header" as const, label: "Applications" },
                ...recentApps.map((item, idx) => ({
                  id: `recent-app-${idx}`,
                  kind: "item" as const,
                  label: item.label,
                  action: { type: "system-action" as const, action: "open-path" as const, arg: item.path },
                })),
              ]
            : []),
          ...(recentApps.length > 0 && recentDocs.length > 0
            ? [{ id: "recent-sep-groups", kind: "separator" as const }]
            : []),
          ...(recentDocs.length > 0
            ? [
                { id: "recent-hdr-docs", kind: "section-header" as const, label: "Documents" },
                ...recentDocs.map((item, idx) => ({
                  id: `recent-doc-${idx}`,
                  kind: "item" as const,
                  label: item.label,
                  action: { type: "system-action" as const, action: "open-path" as const, arg: item.path },
                })),
              ]
            : []),
        ]
      : [
          {
            id: "recent-empty",
            kind: "item",
            label: "No Recent Items",
            disabled: true,
          },
        ];

  const userDisplayName = status.username || "User";
  const appleMenu: TopMenuDefinition = {
    key: "apple",
    title: "Shell",
    isEmblem: true,
    items: [
      {
        id: "apple-about",
        kind: "item",
        label: "About This PC",
        altLabel: "System Information...",
        action: { type: "system-action", action: "about-pc" },
        altAction: { type: "system-action", action: "system-info" },
      },
      { id: "apple-sep-1", kind: "separator" },
      {
        id: "apple-sys-settings",
        kind: "item",
        label: "System Settings...",
        action: { type: "system-action", action: "system-settings" },
      },
      {
        id: "apple-gg-settings",
        kind: "item",
        label: "GGShell Settings...",
        action: { type: "open-settings", pane: "appearance" },
      },
      { id: "apple-sep-2", kind: "separator" },
      {
        id: "apple-recent",
        kind: "item",
        label: "Recent Items",
        submenu: recentSubmenu,
      },
      { id: "apple-sep-3", kind: "separator" },
      {
        id: "apple-force-quit",
        kind: "item",
        label: "Force Quit...",
        altLabel: canSendShortcuts ? `Force Quit ${appName}...` : "Force Quit...",
        shortcut: { alt: true, win: true, key: "⎋" },
        action: { type: "open-force-quit" },
      },
      { id: "apple-sep-4", kind: "separator" },
      {
        id: "apple-sleep",
        kind: "item",
        label: "Sleep",
        action: { type: "system-action", action: "sleep" },
      },
      {
        id: "apple-restart",
        kind: "item",
        label: "Restart...",
        altLabel: "Restart",
        action: { type: "power-dialog", kind: "restart" },
      },
      {
        id: "apple-shutdown",
        kind: "item",
        label: "Shut Down...",
        altLabel: "Shut Down",
        action: { type: "power-dialog", kind: "shutdown" },
      },
      { id: "apple-sep-5", kind: "separator" },
      {
        id: "apple-lock",
        kind: "item",
        label: "Lock Screen",
        shortcut: { ctrl: true, win: true, key: "Q" },
        action: { type: "system-action", action: "lock" },
      },
      {
        id: "apple-logout",
        kind: "item",
        label: `Log Out ${userDisplayName}...`,
        altLabel: `Log Out ${userDisplayName}`,
        shortcut: { shift: true, win: true, key: "Q" },
        action: { type: "power-dialog", kind: "logoff" },
      },
      { id: "apple-sep-6", kind: "separator" },
      {
        id: "apple-quit-ggshell",
        kind: "item",
        label: "Quit GGShell",
        action: { type: "quit-shell" },
      },
    ],
  };

  const appMenu: TopMenuDefinition = isFinder
    ? {
        key: "app",
        title: "Finder",
        isBold: true,
        items: [
          {
            id: "app-about",
            kind: "item",
            label: "About Finder",
            action: { type: "system-action", action: "about-pc" },
          },
          { id: "app-sep-1", kind: "separator" },
          {
            id: "app-settings",
            kind: "item",
            label: "Settings...",
            shortcut: { win: true, key: "," },
            action: { type: "open-settings", pane: "dock" },
          },
          { id: "app-sep-finder-trash", kind: "separator" },
          {
            id: "app-empty-trash",
            kind: "item",
            label: "Empty Trash...",
            shortcut: { shift: true, win: true, key: "⌫" },
            action: { type: "system-action", action: "empty-trash" },
          },
          { id: "app-sep-2", kind: "separator" },
          {
            id: "app-hide",
            kind: "item",
            label: "Hide Finder",
            shortcut: { win: true, key: "H" },
            disabled: targetPid === 0,
            action: { type: "hide-app", pid: targetPid },
          },
          {
            id: "app-hide-others",
            kind: "item",
            label: "Hide Others",
            shortcut: { alt: true, win: true, key: "H" },
            disabled: allWindows.length <= 1,
            action: { type: "hide-others", keepPid: targetPid },
          },
          {
            id: "app-show-all",
            kind: "item",
            label: "Show All",
            disabled: !allWindows.some((w) => w.isMinimized),
            action: { type: "window-cmd", command: "show-all" },
          },
        ],
      }
    : {
        key: "app",
        title: appName,
        isBold: true,
        items: [
          {
            id: "app-about",
            kind: "item",
            label: `About ${appName}`,
            action: { type: "system-action", action: "about-pc" },
          },
          { id: "app-sep-1", kind: "separator" },
          {
            id: "app-settings",
            kind: "item",
            label: "Settings...",
            shortcut: { win: true, key: "," },
            action: canSendShortcuts
              ? {
                  type: "shortcut",
                  targetHwnd,
                  ctrl: true,
                  alt: false,
                  shift: false,
                  win: false,
                  vkCode: 0xbc,
                  label: "Settings",
                }
              : { type: "open-settings", pane: "appearance" },
          },
          { id: "app-sep-2", kind: "separator" },
          {
            id: "app-hide",
            kind: "item",
            label: `Hide ${appName}`,
            shortcut: { win: true, key: "H" },
            disabled: targetPid === 0,
            action: { type: "hide-app", pid: targetPid },
          },
          {
            id: "app-hide-others",
            kind: "item",
            label: "Hide Others",
            shortcut: { alt: true, win: true, key: "H" },
            disabled: allWindows.length <= 1,
            action: { type: "hide-others", keepPid: targetPid },
          },
          {
            id: "app-show-all",
            kind: "item",
            label: "Show All",
            disabled: !allWindows.some((w) => w.isMinimized),
            action: { type: "window-cmd", command: "show-all" },
          },
          { id: "app-sep-3", kind: "separator" },
          {
            id: "app-quit",
            kind: "item",
            label: `Quit ${appName}`,
            altLabel: `Force Quit ${appName}...`,
            shortcut: { win: true, key: "Q" },
            altShortcut: { alt: true, win: true, key: "Q" },
            disabled: targetPid === 0,
            danger: false,
            action: { type: "quit-app", pid: targetPid, force: false },
            altAction: { type: "quit-app", pid: targetPid, force: true },
          },
        ],
      };

  const fileMenu: TopMenuDefinition = isFinder
    ? {
        key: "file",
        title: "File",
        items: [
          {
            id: "file-new-finder",
            kind: "item",
            label: "New Finder Window",
            shortcut: { win: true, key: "N" },
            action: { type: "system-action", action: "open-folder", arg: "home" },
          },
          {
            id: "file-open-desktop",
            kind: "item",
            label: "Open Desktop",
            shortcut: { shift: true, win: true, key: "D" },
            action: { type: "system-action", action: "open-folder", arg: "desktop" },
          },
          {
            id: "file-open-downloads",
            kind: "item",
            label: "Open Downloads",
            shortcut: { alt: true, win: true, key: "L" },
            action: { type: "system-action", action: "open-folder", arg: "downloads" },
          },
          {
            id: "file-open-documents",
            kind: "item",
            label: "Open Documents",
            shortcut: { shift: true, win: true, key: "O" },
            action: { type: "system-action", action: "open-folder", arg: "documents" },
          },
          { id: "file-sep-finder", kind: "separator" },
          {
            id: "file-empty-trash",
            kind: "item",
            label: "Empty Trash...",
            shortcut: { shift: true, win: true, key: "⌫" },
            action: { type: "system-action", action: "empty-trash" },
          },
        ],
      }
    : {
        key: "file",
        title: "File",
        items: [
          mappedShortcutItem("file-new-window", "New Window", targetHwnd, { win: true, key: "N" }, { ctrl: true, vkCode: 0x4e }),
          mappedShortcutItem("file-new-tab", "New Tab", targetHwnd, { win: true, key: "T" }, { ctrl: true, vkCode: 0x54 }),
          mappedShortcutItem("file-open", "Open...", targetHwnd, { win: true, key: "O" }, { ctrl: true, vkCode: 0x4f }),
          { id: "file-sep-1", kind: "separator" },
          mappedShortcutItem("file-close-window", "Close Window", targetHwnd, { win: true, key: "W" }, { ctrl: true, vkCode: 0x57 }),
          mappedShortcutItem("file-save", "Save", targetHwnd, { win: true, key: "S" }, { ctrl: true, vkCode: 0x53 }),
          mappedShortcutItem("file-save-as", "Save As...", targetHwnd, { shift: true, win: true, key: "S" }, { ctrl: true, shift: true, vkCode: 0x53 }),
          { id: "file-sep-2", kind: "separator" },
          mappedShortcutItem("file-print", "Print...", targetHwnd, { win: true, key: "P" }, { ctrl: true, vkCode: 0x50 }),
        ],
      };

  const editMenu: TopMenuDefinition = {
    key: "edit",
    title: "Edit",
    items: [
      mappedShortcutItem("edit-undo", "Undo", targetHwnd, { win: true, key: "Z" }, { ctrl: true, vkCode: 0x5a }),
      mappedShortcutItem("edit-redo", "Redo", targetHwnd, { shift: true, win: true, key: "Z" }, { ctrl: true, vkCode: 0x59 }),
      { id: "edit-sep-1", kind: "separator" },
      mappedShortcutItem("edit-cut", "Cut", targetHwnd, { win: true, key: "X" }, { ctrl: true, vkCode: 0x58 }),
      mappedShortcutItem("edit-copy", "Copy", targetHwnd, { win: true, key: "C" }, { ctrl: true, vkCode: 0x43 }),
      mappedShortcutItem("edit-paste", "Paste", targetHwnd, { win: true, key: "V" }, { ctrl: true, vkCode: 0x56 }),
      mappedShortcutItem("edit-select-all", "Select All", targetHwnd, { win: true, key: "A" }, { ctrl: true, vkCode: 0x41 }),
      { id: "edit-sep-2", kind: "separator" },
      mappedShortcutItem("edit-find", "Find...", targetHwnd, { win: true, key: "F" }, { ctrl: true, vkCode: 0x46 }),
      mappedShortcutItem("edit-replace", "Find and Replace...", targetHwnd, { alt: true, win: true, key: "F" }, { ctrl: true, vkCode: 0x48 }),
    ],
  };

  const viewMenu: TopMenuDefinition = {
    key: "view",
    title: "View",
    items: [
      mappedShortcutItem("view-reload", "Reload", targetHwnd, { win: true, key: "R" }, { vkCode: 0x74 }),
      { id: "view-sep-1", kind: "separator" },
      mappedShortcutItem("view-zoom-in", "Zoom In", targetHwnd, { win: true, key: "+" }, { ctrl: true, vkCode: 0xbb }),
      mappedShortcutItem("view-zoom-out", "Zoom Out", targetHwnd, { win: true, key: "-" }, { ctrl: true, vkCode: 0xbd }),
      mappedShortcutItem("view-actual-size", "Actual Size", targetHwnd, { win: true, key: "0" }, { ctrl: true, vkCode: 0x30 }),
      { id: "view-sep-2", kind: "separator" },
      {
        id: "view-appearance-submenu",
        kind: "item",
        label: "Appearance",
        submenu: [
          {
            id: "view-theme-auto",
            kind: "item",
            label: "Auto (Follow Windows)",
            checked: themePreference === "auto",
            action: { type: "set-theme", theme: "auto" },
          },
          {
            id: "view-theme-light",
            kind: "item",
            label: "Light",
            checked: themePreference === "light",
            action: { type: "set-theme", theme: "light" },
          },
          {
            id: "view-theme-dark",
            kind: "item",
            label: "Dark",
            checked: themePreference === "dark",
            action: { type: "set-theme", theme: "dark" },
          },
          { id: "view-theme-sep", kind: "separator" },
          {
            id: "view-theme-settings",
            kind: "item",
            label: "Appearance Settings...",
            action: { type: "open-settings", pane: "appearance" },
          },
        ],
      },
      mappedShortcutItem("view-fullscreen", "Enter Full Screen", targetHwnd, { ctrl: true, win: true, key: "F" }, { vkCode: 0x7a }),
    ],
  };

  const windowListItems: MenuItemNode[] =
    allWindows.length > 0
      ? allWindows.slice(0, 10).map((w) => ({
          id: `win-item-${w.hwnd}`,
          kind: "item" as const,
          label: w.title || resolveFrontmostAppDisplayName(w),
          checked: w.hwnd === targetHwnd,
          badge: w.isMinimized ? "Min" : undefined,
          action: { type: "activate-window" as const, hwnd: w.hwnd },
        }))
      : [
          {
            id: "win-none",
            kind: "item",
            label: "No Open Windows",
            disabled: true,
          },
        ];

  const windowMenu: TopMenuDefinition = {
    key: "window",
    title: "Window",
    items: [
      {
        id: "win-minimize",
        kind: "item",
        label: "Minimize",
        shortcut: { win: true, key: "M" },
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "minimize", hwnd: targetHwnd },
      },
      {
        id: "win-zoom",
        kind: "item",
        label: "Zoom",
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "zoom", hwnd: targetHwnd },
      },
      {
        id: "win-fill",
        kind: "item",
        label: "Fill",
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "tile-fill", hwnd: targetHwnd },
      },
      {
        id: "win-center",
        kind: "item",
        label: "Center",
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "tile-center", hwnd: targetHwnd },
      },
      { id: "win-sep-tile", kind: "separator" },
      {
        id: "win-move-resize",
        kind: "item",
        label: "Move & Resize",
        disabled: !targetHwnd,
        submenu: [
          { id: "tile-hdr-halves", kind: "section-header", label: "Halves" },
          {
            id: "tile-left",
            kind: "item",
            label: "Left",
            shortcut: { ctrl: true, win: true, key: "←" },
            action: { type: "window-cmd", command: "tile-left", hwnd: targetHwnd },
          },
          {
            id: "tile-right",
            kind: "item",
            label: "Right",
            shortcut: { ctrl: true, win: true, key: "→" },
            action: { type: "window-cmd", command: "tile-right", hwnd: targetHwnd },
          },
          {
            id: "tile-top",
            kind: "item",
            label: "Top",
            shortcut: { ctrl: true, win: true, key: "↑" },
            action: { type: "window-cmd", command: "tile-top", hwnd: targetHwnd },
          },
          {
            id: "tile-bottom",
            kind: "item",
            label: "Bottom",
            shortcut: { ctrl: true, win: true, key: "↓" },
            action: { type: "window-cmd", command: "tile-bottom", hwnd: targetHwnd },
          },
          { id: "tile-sep-quarters", kind: "separator" },
          { id: "tile-hdr-quarters", kind: "section-header", label: "Quarters" },
          {
            id: "tile-top-left",
            kind: "item",
            label: "Top Left",
            action: { type: "window-cmd", command: "tile-top-left", hwnd: targetHwnd },
          },
          {
            id: "tile-top-right",
            kind: "item",
            label: "Top Right",
            action: { type: "window-cmd", command: "tile-top-right", hwnd: targetHwnd },
          },
          {
            id: "tile-bottom-left",
            kind: "item",
            label: "Bottom Left",
            action: { type: "window-cmd", command: "tile-bottom-left", hwnd: targetHwnd },
          },
          {
            id: "tile-bottom-right",
            kind: "item",
            label: "Bottom Right",
            action: { type: "window-cmd", command: "tile-bottom-right", hwnd: targetHwnd },
          },
          { id: "tile-sep-full", kind: "separator" },
          {
            id: "tile-sub-fill",
            kind: "item",
            label: "Fill",
            action: { type: "window-cmd", command: "tile-fill", hwnd: targetHwnd },
          },
          {
            id: "tile-sub-center",
            kind: "item",
            label: "Center",
            action: { type: "window-cmd", command: "tile-center", hwnd: targetHwnd },
          },
        ],
      },
      { id: "win-sep-1", kind: "separator" },
      {
        id: "win-bring-all",
        kind: "item",
        label: "Bring All to Front",
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "bring-all", hwnd: targetHwnd },
      },
      { id: "win-sep-2", kind: "separator" },
      ...windowListItems,
    ],
  };

  const helpMenu: TopMenuDefinition = {
    key: "help",
    title: "Help",
    items: [
      {
        id: "help-search-input",
        kind: "search-header",
        label: "Search",
      },
      { id: "help-sep-1", kind: "separator" },
      {
        id: "help-ggshell",
        kind: "item",
        label: "Menu Bar & Shortcuts Settings...",
        action: { type: "open-settings", pane: "menubar" },
      },
      mappedShortcutItem("help-app", `${appName} Help`, targetHwnd, { key: "F1" }, { vkCode: 0x70 }),
    ],
  };

  const seenRecentDirs = new Set<string>();
  const recentFolderEntries: Array<{ label: string; dir: string }> = [];
  for (const item of recentItems) {
    const dir = item.path.replace(/[\\/][^\\/]+$/, "");
    if (!dir || dir === item.path) continue;
    const norm = dir.toLowerCase();
    if (seenRecentDirs.has(norm)) continue;
    seenRecentDirs.add(norm);
    const leaf = dir.split(/[\\/]/).filter(Boolean).pop() || dir;
    recentFolderEntries.push({ label: leaf, dir });
    if (recentFolderEntries.length >= 6) break;
  }

  const recentFolderItems: MenuItemNode[] =
    recentFolderEntries.length > 0
      ? recentFolderEntries.map((entry, idx) => ({
          id: `go-recent-folder-${idx}`,
          kind: "item" as const,
          label: entry.label,
          action: { type: "system-action" as const, action: "open-path" as const, arg: entry.dir },
        }))
      : [
          {
            id: "go-recent-folders-empty",
            kind: "item",
            label: "No Recent Folders",
            disabled: true,
          },
        ];

  const goMenu: TopMenuDefinition = {
    key: "go",
    title: "Go",
    items: [
      mappedShortcutItem("go-back", "Back", targetHwnd, { win: true, key: "[" }, { alt: true, vkCode: 0x25 }),
      mappedShortcutItem("go-forward", "Forward", targetHwnd, { win: true, key: "]" }, { alt: true, vkCode: 0x27 }),
      mappedShortcutItem(
        "go-enclosing",
        "Enclosing Folder",
        targetHwnd,
        { win: true, key: "↑" },
        { alt: true, vkCode: 0x26 }
      ),
      { id: "go-sep-nav", kind: "separator" },
      {
        id: "go-recents",
        kind: "item",
        label: "Recents",
        shortcut: { shift: true, win: true, key: "F" },
        action: { type: "system-action", action: "open-folder", arg: "recents" },
      },
      {
        id: "go-documents",
        kind: "item",
        label: "Documents",
        shortcut: { shift: true, win: true, key: "O" },
        action: { type: "system-action", action: "open-folder", arg: "documents" },
      },
      {
        id: "go-desktop",
        kind: "item",
        label: "Desktop",
        shortcut: { shift: true, win: true, key: "D" },
        action: { type: "system-action", action: "open-folder", arg: "desktop" },
      },
      {
        id: "go-downloads",
        kind: "item",
        label: "Downloads",
        shortcut: { alt: true, win: true, key: "L" },
        action: { type: "system-action", action: "open-folder", arg: "downloads" },
      },
      {
        id: "go-home",
        kind: "item",
        label: "Home",
        shortcut: { shift: true, win: true, key: "H" },
        action: { type: "system-action", action: "open-folder", arg: "home" },
      },
      {
        id: "go-computer",
        kind: "item",
        label: "Computer",
        shortcut: { shift: true, win: true, key: "C" },
        action: { type: "system-action", action: "open-folder", arg: "computer" },
      },
      {
        id: "go-nearby-share",
        kind: "item",
        label: "Nearby Share",
        shortcut: { shift: true, win: true, key: "R" },
        action: { type: "system-action", action: "nearby-share" },
      },
      {
        id: "go-network",
        kind: "item",
        label: "Network",
        shortcut: { shift: true, win: true, key: "K" },
        action: { type: "system-action", action: "open-folder", arg: "network" },
      },
      {
        id: "go-applications",
        kind: "item",
        label: "Applications",
        shortcut: { shift: true, win: true, key: "A" },
        action: { type: "system-action", action: "open-folder", arg: "applications" },
      },
      {
        id: "go-utilities",
        kind: "item",
        label: "Utilities",
        shortcut: { shift: true, win: true, key: "U" },
        action: { type: "system-action", action: "open-folder", arg: "utilities" },
      },
      { id: "go-sep-recent", kind: "separator" },
      {
        id: "go-recent-folders",
        kind: "item",
        label: "Recent Folders",
        submenu: recentFolderItems,
      },
      { id: "go-sep-trash", kind: "separator" },
      {
        id: "go-trash",
        kind: "item",
        label: "Recycle Bin",
        action: { type: "system-action", action: "open-folder", arg: "trash" },
      },
    ],
  };

  return [appleMenu, appMenu, fileMenu, editMenu, viewMenu, goMenu, windowMenu, helpMenu];
}
