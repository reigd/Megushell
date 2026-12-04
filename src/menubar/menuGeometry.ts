import type { ThemePreference } from "../design/glass.tokens";
import type { MenuBarAutohideMode, ShortcutSpec } from "../design/menubar.tokens";
import { getIntlLocale, normalizeAppLanguage, translate } from "../shared/i18n";
import type {
  AppLanguage,
  RecentItemEntry,
  RegionRect,
  SystemStatusSnapshot,
  TrackedWindow,
} from "../shared/ipc/types";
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

/**
 * Computes native Win32 hit-test rects for the Menu Bar overlay window.
 * Preserves click-through during fullscreen games until Ctrl+] (`gameOverlayReveal`),
 * while keeping the desktop bar interactive and allowing edge hover reveal on autohide.
 */
export function resolveMenuBarClickThroughRects(params: {
  autohideState: MenuBarAutohideState;
  isFullscreen: boolean;
  isD3dExclusive: boolean;
  gameOverlayReveal: boolean;
  fullWidth: number;
  barHeightPx: number;
  scale: number;
}): RegionRect[] {
  const { autohideState, isFullscreen, isD3dExclusive, gameOverlayReveal, fullWidth, barHeightPx, scale } =
    params;

  if (isFullscreen && !gameOverlayReveal) {
    return [];
  }
  if (autohideState.visible || gameOverlayReveal) {
    return [{ x: 0, y: 0, width: fullWidth, height: barHeightPx, radius: 0 }];
  }
  if (autohideState.allowEdgeReveal && !isD3dExclusive) {
    return [{ x: 0, y: 0, width: fullWidth, height: Math.max(3, Math.round(3 * scale)), radius: 0 }];
  }
  return [];
}

/**
 * Bounds a pre-open metadata IPC call so transient hardware/OS stalls never freeze clicks.
 */
export function withTimeoutFallback<T>(promise: Promise<T>, fallback: T, timeoutMs: number): Promise<T> {
  if (timeoutMs <= 0) {
    return promise.catch(() => fallback);
  }
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);
    promise
      .then(
        (value) => {
          if (!settled) {
            settled = true;
            globalThis.clearTimeout(timer);
            resolve(value);
          }
        },
        () => {
          if (!settled) {
            settled = true;
            globalThis.clearTimeout(timer);
            resolve(fallback);
          }
        }
      );
  });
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
    language?: AppLanguage;
  }
): FormattedClockParts {
  const lang = normalizeAppLanguage(opts.language);
  const locale = getIntlLocale(lang);
  const parts: string[] = [];
  if (opts.showDayOfWeek) {
    parts.push(
      now.toLocaleDateString(locale, { weekday: "short" }).replace(/\.$/, "")
    );
  }
  if (opts.showClockDate) {
    parts.push(now.toLocaleDateString(locale, { month: "short", day: "numeric" }));
  }
  let timePart = now.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    second: opts.showClockSeconds ? "2-digit" : undefined,
    hour12: !opts.clockUse24h,
  });
  if (!opts.clockUse24h && opts.showClockAmPm === false) {
    timePart = timePart.replace(/\s*(AM|PM|дп|пп)$/i, "");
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
    language?: AppLanguage;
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
  isFullscreen?: boolean;
  language?: AppLanguage;
}

export function buildMenuBarMenus(params: BuildMenuBarParams): TopMenuDefinition[] {
  const {
    frontWindow,
    allWindows,
    recentItems,
    status,
    themePreference,
    isFullscreen = false,
    language,
  } = params;
  const lang = normalizeAppLanguage(language);
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);
  const targetHwnd = frontWindow?.hwnd ?? 0;
  const targetPid = frontWindow?.pid ?? 0;
  const appName = resolveFrontmostAppDisplayName(frontWindow);
  const isFinder = appName === "Finder";
  const canSendShortcuts = targetHwnd !== 0 && !isFinder;

  const recentApps = recentItems.filter((item) => item.isApp).slice(0, 5);
  const recentDocs = recentItems.filter((item) => !item.isApp && !item.isFolder).slice(0, 6);
  const recentSubmenu: MenuItemNode[] =
    recentApps.length > 0 || recentDocs.length > 0
      ? [
          ...(recentApps.length > 0
            ? [
                { id: "recent-hdr-apps", kind: "section-header" as const, label: t("menubar.apple.recentApps") },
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
                { id: "recent-hdr-docs", kind: "section-header" as const, label: t("menubar.apple.recentDocs") },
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
            label: t("menubar.apple.recentEmpty"),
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
        label: t("menubar.apple.aboutPc"),
        altLabel: t("menubar.apple.systemInfo"),
        action: { type: "system-action", action: "about-pc" },
        altAction: { type: "system-action", action: "system-info" },
      },
      { id: "apple-sep-1", kind: "separator" },
      {
        id: "apple-sys-settings",
        kind: "item",
        label: t("menubar.apple.systemSettings"),
        action: { type: "system-action", action: "system-settings" },
      },
      {
        id: "apple-gg-settings",
        kind: "item",
        label: t("menubar.apple.ggSettings"),
        action: { type: "open-settings", pane: "appearance" },
      },
      { id: "apple-sep-2", kind: "separator" },
      {
        id: "apple-recent",
        kind: "item",
        label: t("menubar.apple.recentItems"),
        submenu: recentSubmenu,
      },
      { id: "apple-sep-3", kind: "separator" },
      {
        id: "apple-force-quit",
        kind: "item",
        label: t("menubar.apple.forceQuit"),
        altLabel: canSendShortcuts
          ? t("menubar.apple.forceQuitApp", { app: appName })
          : t("menubar.apple.forceQuit"),
        shortcut: { alt: true, win: true, key: "⎋" },
        action: { type: "open-force-quit" },
      },
      { id: "apple-sep-4", kind: "separator" },
      {
        id: "apple-sleep",
        kind: "item",
        label: t("menubar.apple.sleep"),
        action: { type: "system-action", action: "sleep" },
      },
      {
        id: "apple-restart",
        kind: "item",
        label: t("menubar.apple.restartEllipsis"),
        altLabel: t("menubar.apple.restart"),
        action: { type: "power-dialog", kind: "restart" },
      },
      {
        id: "apple-shutdown",
        kind: "item",
        label: t("menubar.apple.shutDownEllipsis"),
        altLabel: t("menubar.apple.shutDown"),
        action: { type: "power-dialog", kind: "shutdown" },
      },
      { id: "apple-sep-5", kind: "separator" },
      {
        id: "apple-lock",
        kind: "item",
        label: t("menubar.apple.lockScreen"),
        shortcut: { ctrl: true, win: true, key: "Q" },
        action: { type: "system-action", action: "lock" },
      },
      {
        id: "apple-logout",
        kind: "item",
        label: t("menubar.apple.logOutEllipsis", { user: userDisplayName }),
        altLabel: t("menubar.apple.logOut", { user: userDisplayName }),
        shortcut: { shift: true, win: true, key: "Q" },
        action: { type: "power-dialog", kind: "logoff" },
      },
      { id: "apple-sep-6", kind: "separator" },
      {
        id: "apple-quit-ggshell",
        kind: "item",
        label: t("menubar.apple.quitGgshell"),
        action: { type: "quit-shell" },
      },
    ],
  };

  const appExePath = frontWindow?.exePath?.trim() ?? "";

  const appMenu: TopMenuDefinition = isFinder
    ? {
        key: "app",
        title: "Finder",
        isBold: true,
        items: [
          {
            id: "app-about",
            kind: "item",
            label: t("menubar.app.aboutFinder"),
            action: { type: "system-action", action: "about-pc" },
          },
          { id: "app-sep-1", kind: "separator" },
          {
            id: "app-settings",
            kind: "item",
            label: t("menubar.app.settings"),
            shortcut: { win: true, key: "," },
            action: { type: "open-settings", pane: "dock" },
          },
          { id: "app-sep-finder-trash", kind: "separator" },
          {
            id: "app-empty-trash",
            kind: "item",
            label: t("menubar.app.emptyTrash"),
            shortcut: { shift: true, win: true, key: "⌫" },
            action: { type: "system-action", action: "empty-trash" },
          },
          { id: "app-sep-2", kind: "separator" },
          {
            id: "app-hide",
            kind: "item",
            label: t("menubar.app.hideFinder"),
            shortcut: { win: true, key: "H" },
            disabled: targetPid === 0,
            action: { type: "hide-app", pid: targetPid },
          },
          {
            id: "app-hide-others",
            kind: "item",
            label: t("menubar.app.hideOthers"),
            shortcut: { alt: true, win: true, key: "H" },
            disabled: allWindows.length <= 1,
            action: { type: "hide-others", keepPid: targetPid },
          },
          {
            id: "app-show-all",
            kind: "item",
            label: t("menubar.app.showAll"),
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
            id: "app-properties",
            kind: "item",
            label: t("menubar.app.properties"),
            disabled: !appExePath,
            action: { type: "system-action", action: "app-properties", arg: appExePath },
          },
          {
            id: "app-reveal-explorer",
            kind: "item",
            label: t("menubar.app.showInExplorer"),
            disabled: !appExePath,
            action: { type: "system-action", action: "reveal-in-explorer", arg: appExePath },
          },
          { id: "app-sep-2", kind: "separator" },
          {
            id: "app-hide",
            kind: "item",
            label: t("menubar.app.hideApp", { app: appName }),
            shortcut: { win: true, key: "H" },
            disabled: targetPid === 0,
            action: { type: "hide-app", pid: targetPid },
          },
          {
            id: "app-hide-others",
            kind: "item",
            label: t("menubar.app.hideOthers"),
            shortcut: { alt: true, win: true, key: "H" },
            disabled: allWindows.length <= 1,
            action: { type: "hide-others", keepPid: targetPid },
          },
          {
            id: "app-show-all",
            kind: "item",
            label: t("menubar.app.showAll"),
            disabled: !allWindows.some((w) => w.isMinimized),
            action: { type: "window-cmd", command: "show-all" },
          },
          { id: "app-sep-3", kind: "separator" },
          {
            id: "app-quit",
            kind: "item",
            label: t("menubar.app.quitApp", { app: appName }),
            altLabel: t("menubar.app.forceQuitApp", { app: appName }),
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
        title: t("menubar.file.title"),
        items: [
          {
            id: "file-new-finder",
            kind: "item",
            label: t("menubar.file.newFinderWindow"),
            shortcut: { win: true, key: "N" },
            action: { type: "system-action", action: "open-folder", arg: "home" },
          },
          {
            id: "file-open-desktop",
            kind: "item",
            label: t("menubar.file.openDesktop"),
            shortcut: { shift: true, win: true, key: "D" },
            action: { type: "system-action", action: "open-folder", arg: "desktop" },
          },
          {
            id: "file-open-downloads",
            kind: "item",
            label: t("menubar.file.openDownloads"),
            shortcut: { alt: true, win: true, key: "L" },
            action: { type: "system-action", action: "open-folder", arg: "downloads" },
          },
          {
            id: "file-open-documents",
            kind: "item",
            label: t("menubar.file.openDocuments"),
            shortcut: { shift: true, win: true, key: "O" },
            action: { type: "system-action", action: "open-folder", arg: "documents" },
          },
          { id: "file-sep-finder", kind: "separator" },
          {
            id: "file-empty-trash",
            kind: "item",
            label: t("menubar.app.emptyTrash"),
            shortcut: { shift: true, win: true, key: "⌫" },
            action: { type: "system-action", action: "empty-trash" },
          },
        ],
      }
    : {
        key: "file",
        title: t("menubar.file.title"),
        items: [
          mappedShortcutItem("file-new-window", t("menubar.file.newWindow"), targetHwnd, { win: true, key: "N" }, { ctrl: true, vkCode: 0x4e }),
          mappedShortcutItem("file-new-tab", t("menubar.file.newTab"), targetHwnd, { win: true, key: "T" }, { ctrl: true, vkCode: 0x54 }),
          mappedShortcutItem("file-open", t("menubar.file.open"), targetHwnd, { win: true, key: "O" }, { ctrl: true, vkCode: 0x4f }),
          { id: "file-sep-1", kind: "separator" },
          mappedShortcutItem("file-close-window", t("menubar.file.closeWindow"), targetHwnd, { win: true, key: "W" }, { ctrl: true, vkCode: 0x57 }),
          mappedShortcutItem("file-save", t("menubar.file.save"), targetHwnd, { win: true, key: "S" }, { ctrl: true, vkCode: 0x53 }),
          mappedShortcutItem("file-save-as", t("menubar.file.saveAs"), targetHwnd, { shift: true, win: true, key: "S" }, { ctrl: true, shift: true, vkCode: 0x53 }),
          { id: "file-sep-2", kind: "separator" },
          mappedShortcutItem("file-print", t("menubar.file.print"), targetHwnd, { win: true, key: "P" }, { ctrl: true, vkCode: 0x50 }),
        ],
      };

  const editMenu: TopMenuDefinition = {
    key: "edit",
    title: t("menubar.edit.title"),
    items: [
      mappedShortcutItem("edit-undo", t("menubar.edit.undo"), targetHwnd, { win: true, key: "Z" }, { ctrl: true, vkCode: 0x5a }),
      mappedShortcutItem("edit-redo", t("menubar.edit.redo"), targetHwnd, { shift: true, win: true, key: "Z" }, { ctrl: true, vkCode: 0x59 }),
      { id: "edit-sep-1", kind: "separator" },
      mappedShortcutItem("edit-cut", t("menubar.edit.cut"), targetHwnd, { win: true, key: "X" }, { ctrl: true, vkCode: 0x58 }),
      mappedShortcutItem("edit-copy", t("menubar.edit.copy"), targetHwnd, { win: true, key: "C" }, { ctrl: true, vkCode: 0x43 }),
      mappedShortcutItem("edit-paste", t("menubar.edit.paste"), targetHwnd, { win: true, key: "V" }, { ctrl: true, vkCode: 0x56 }),
      mappedShortcutItem("edit-select-all", t("menubar.edit.selectAll"), targetHwnd, { win: true, key: "A" }, { ctrl: true, vkCode: 0x41 }),
      { id: "edit-sep-2", kind: "separator" },
      mappedShortcutItem("edit-find", t("menubar.edit.find"), targetHwnd, { win: true, key: "F" }, { ctrl: true, vkCode: 0x46 }),
      mappedShortcutItem("edit-replace", t("menubar.edit.replace"), targetHwnd, { alt: true, win: true, key: "F" }, { ctrl: true, vkCode: 0x48 }),
    ],
  };

  const viewMenu: TopMenuDefinition = {
    key: "view",
    title: t("menubar.view.title"),
    items: [
      mappedShortcutItem("view-reload", t("menubar.view.reload"), targetHwnd, { win: true, key: "R" }, { vkCode: 0x74 }),
      { id: "view-sep-1", kind: "separator" },
      mappedShortcutItem("view-zoom-in", t("menubar.view.zoomIn"), targetHwnd, { win: true, key: "+" }, { ctrl: true, vkCode: 0xbb }),
      mappedShortcutItem("view-zoom-out", t("menubar.view.zoomOut"), targetHwnd, { win: true, key: "-" }, { ctrl: true, vkCode: 0xbd }),
      mappedShortcutItem("view-actual-size", t("menubar.view.actualSize"), targetHwnd, { win: true, key: "0" }, { ctrl: true, vkCode: 0x30 }),
      { id: "view-sep-2", kind: "separator" },
      {
        id: "view-appearance-submenu",
        kind: "item",
        label: t("menubar.view.appearance"),
        submenu: [
          {
            id: "view-theme-auto",
            kind: "item",
            label: t("menubar.view.themeAuto"),
            checked: themePreference === "auto",
            action: { type: "set-theme", theme: "auto" },
          },
          {
            id: "view-theme-light",
            kind: "item",
            label: t("menubar.view.themeLight"),
            checked: themePreference === "light",
            action: { type: "set-theme", theme: "light" },
          },
          {
            id: "view-theme-dark",
            kind: "item",
            label: t("menubar.view.themeDark"),
            checked: themePreference === "dark",
            action: { type: "set-theme", theme: "dark" },
          },
          { id: "view-theme-sep", kind: "separator" },
          {
            id: "view-theme-settings",
            kind: "item",
            label: t("menubar.view.appearanceSettings"),
            action: { type: "open-settings", pane: "appearance" },
          },
        ],
      },
      mappedShortcutItem(
        "view-fullscreen",
        isFullscreen && targetHwnd !== 0
          ? t("menubar.view.exitFullscreen")
          : t("menubar.view.enterFullscreen"),
        targetHwnd,
        { ctrl: true, win: true, key: "F" },
        { vkCode: 0x7a }
      ),
    ],
  };

  const windowListItems: MenuItemNode[] =
    allWindows.length > 0
      ? allWindows.slice(0, 10).map((w) => ({
          id: `win-item-${w.hwnd}`,
          kind: "item" as const,
          label: w.title || resolveFrontmostAppDisplayName(w),
          checked: w.hwnd === targetHwnd,
          badge: w.isMinimized ? t("menubar.window.minBadge") : undefined,
          action: { type: "activate-window" as const, hwnd: w.hwnd },
        }))
      : [
          {
            id: "win-none",
            kind: "item",
            label: t("menubar.window.noOpenWindows"),
            disabled: true,
          },
        ];

  const windowMenu: TopMenuDefinition = {
    key: "window",
    title: t("menubar.window.title"),
    items: [
      {
        id: "win-minimize",
        kind: "item",
        label: t("menubar.window.minimize"),
        shortcut: { win: true, key: "M" },
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "minimize", hwnd: targetHwnd },
      },
      {
        id: "win-zoom",
        kind: "item",
        label: t("menubar.window.zoom"),
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "zoom", hwnd: targetHwnd },
      },
      {
        id: "win-fill",
        kind: "item",
        label: t("menubar.window.fill"),
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "tile-fill", hwnd: targetHwnd },
      },
      {
        id: "win-center",
        kind: "item",
        label: t("menubar.window.center"),
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "tile-center", hwnd: targetHwnd },
      },
      { id: "win-sep-tile", kind: "separator" },
      {
        id: "win-move-resize",
        kind: "item",
        label: t("menubar.window.moveResize"),
        disabled: !targetHwnd,
        submenu: [
          { id: "tile-hdr-halves", kind: "section-header", label: t("menubar.window.halves") },
          {
            id: "tile-left",
            kind: "item",
            label: t("menubar.window.left"),
            shortcut: { ctrl: true, win: true, key: "←" },
            action: { type: "window-cmd", command: "tile-left", hwnd: targetHwnd },
          },
          {
            id: "tile-right",
            kind: "item",
            label: t("menubar.window.right"),
            shortcut: { ctrl: true, win: true, key: "→" },
            action: { type: "window-cmd", command: "tile-right", hwnd: targetHwnd },
          },
          {
            id: "tile-top",
            kind: "item",
            label: t("menubar.window.top"),
            shortcut: { ctrl: true, win: true, key: "↑" },
            action: { type: "window-cmd", command: "tile-top", hwnd: targetHwnd },
          },
          {
            id: "tile-bottom",
            kind: "item",
            label: t("menubar.window.bottom"),
            shortcut: { ctrl: true, win: true, key: "↓" },
            action: { type: "window-cmd", command: "tile-bottom", hwnd: targetHwnd },
          },
          { id: "tile-sep-quarters", kind: "separator" },
          { id: "tile-hdr-quarters", kind: "section-header", label: t("menubar.window.quarters") },
          {
            id: "tile-top-left",
            kind: "item",
            label: t("menubar.window.topLeft"),
            action: { type: "window-cmd", command: "tile-top-left", hwnd: targetHwnd },
          },
          {
            id: "tile-top-right",
            kind: "item",
            label: t("menubar.window.topRight"),
            action: { type: "window-cmd", command: "tile-top-right", hwnd: targetHwnd },
          },
          {
            id: "tile-bottom-left",
            kind: "item",
            label: t("menubar.window.bottomLeft"),
            action: { type: "window-cmd", command: "tile-bottom-left", hwnd: targetHwnd },
          },
          {
            id: "tile-bottom-right",
            kind: "item",
            label: t("menubar.window.bottomRight"),
            action: { type: "window-cmd", command: "tile-bottom-right", hwnd: targetHwnd },
          },
          { id: "tile-sep-full", kind: "separator" },
          {
            id: "tile-sub-fill",
            kind: "item",
            label: t("menubar.window.fill"),
            action: { type: "window-cmd", command: "tile-fill", hwnd: targetHwnd },
          },
          {
            id: "tile-sub-center",
            kind: "item",
            label: t("menubar.window.center"),
            action: { type: "window-cmd", command: "tile-center", hwnd: targetHwnd },
          },
        ],
      },
      { id: "win-sep-1", kind: "separator" },
      {
        id: "win-bring-all",
        kind: "item",
        label: t("menubar.window.bringAll"),
        disabled: !targetHwnd,
        action: { type: "window-cmd", command: "bring-all", hwnd: targetHwnd },
      },
      { id: "win-sep-2", kind: "separator" },
      ...windowListItems,
    ],
  };

  const seenRecentDirs = new Set<string>();
  const recentFolderEntries: Array<{ label: string; dir: string }> = [];
  for (const item of recentItems) {
    const trimmed = item.path.replace(/[\\/]+$/, "");
    let dir = item.isFolder ? trimmed : trimmed.replace(/[\\/][^\\/]+$/, "");
    if (!dir || (!item.isFolder && dir === trimmed)) continue;
    if (/^[A-Za-z]:$/.test(dir)) {
      dir = `${dir}\\`;
    }
    const norm = dir.toLowerCase();
    if (seenRecentDirs.has(norm)) continue;
    seenRecentDirs.add(norm);
    const leaf = dir.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() || dir;
    recentFolderEntries.push({ label: leaf, dir });
    if (recentFolderEntries.length >= 10) break;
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
            label: t("menubar.go.noRecentFolders"),
            disabled: true,
          },
        ];

  const goMenu: TopMenuDefinition = {
    key: "go",
    title: t("menubar.go.title"),
    items: [
      mappedShortcutItem("go-back", t("menubar.go.back"), targetHwnd, { win: true, key: "[" }, { alt: true, vkCode: 0x25 }),
      mappedShortcutItem("go-forward", t("menubar.go.forward"), targetHwnd, { win: true, key: "]" }, { alt: true, vkCode: 0x27 }),
      mappedShortcutItem(
        "go-enclosing",
        t("menubar.go.enclosing"),
        targetHwnd,
        { win: true, key: "↑" },
        { alt: true, vkCode: 0x26 }
      ),
      { id: "go-sep-nav", kind: "separator" },
      {
        id: "go-recents",
        kind: "item",
        label: t("menubar.go.recents"),
        shortcut: { shift: true, win: true, key: "F" },
        action: { type: "system-action", action: "open-folder", arg: "recents" },
      },
      {
        id: "go-documents",
        kind: "item",
        label: t("menubar.go.documents"),
        shortcut: { shift: true, win: true, key: "O" },
        action: { type: "system-action", action: "open-folder", arg: "documents" },
      },
      {
        id: "go-desktop",
        kind: "item",
        label: t("menubar.go.desktop"),
        shortcut: { shift: true, win: true, key: "D" },
        action: { type: "system-action", action: "open-folder", arg: "desktop" },
      },
      {
        id: "go-downloads",
        kind: "item",
        label: t("menubar.go.downloads"),
        shortcut: { alt: true, win: true, key: "L" },
        action: { type: "system-action", action: "open-folder", arg: "downloads" },
      },
      {
        id: "go-home",
        kind: "item",
        label: t("menubar.go.home"),
        shortcut: { shift: true, win: true, key: "H" },
        action: { type: "system-action", action: "open-folder", arg: "home" },
      },
      {
        id: "go-computer",
        kind: "item",
        label: t("menubar.go.computer"),
        shortcut: { shift: true, win: true, key: "C" },
        action: { type: "system-action", action: "open-folder", arg: "computer" },
      },
      {
        id: "go-nearby-share",
        kind: "item",
        label: t("menubar.go.nearbyShare"),
        shortcut: { shift: true, win: true, key: "R" },
        action: { type: "system-action", action: "nearby-share" },
      },
      {
        id: "go-network",
        kind: "item",
        label: t("menubar.go.network"),
        shortcut: { shift: true, win: true, key: "K" },
        action: { type: "system-action", action: "open-folder", arg: "network" },
      },
      {
        id: "go-applications",
        kind: "item",
        label: t("menubar.go.applications"),
        shortcut: { shift: true, win: true, key: "A" },
        action: { type: "system-action", action: "open-folder", arg: "applications" },
      },
      {
        id: "go-utilities",
        kind: "item",
        label: t("menubar.go.utilities"),
        shortcut: { shift: true, win: true, key: "U" },
        action: { type: "system-action", action: "open-folder", arg: "utilities" },
      },
      { id: "go-sep-recent", kind: "separator" },
      {
        id: "go-recent-folders",
        kind: "item",
        label: t("menubar.go.recentFolders"),
        submenu: recentFolderItems,
      },
      { id: "go-sep-trash", kind: "separator" },
      {
        id: "go-trash",
        kind: "item",
        label: t("menubar.go.recycleBin"),
        action: { type: "system-action", action: "open-folder", arg: "trash" },
      },
    ],
  };

  return [appleMenu, appMenu, fileMenu, editMenu, viewMenu, goMenu, windowMenu];
}

/**
 * Measures an element's untransformed layout rectangle in viewport CSS pixels
 * (walking `offsetParent` instead of `getBoundingClientRect`) so spring scale
 * transforms never distort native click-through regions or glass blur bounds.
 */
export function getUntransformedViewportRect(el: HTMLElement): Rect2D {
  if (el.offsetWidth <= 0 || el.offsetHeight <= 0) {
    const fallback = el.getBoundingClientRect();
    return {
      left: fallback.left,
      top: fallback.top,
      width: fallback.width,
      height: fallback.height,
    };
  }
  let left = 0;
  let top = 0;
  let cur: HTMLElement | null = el;
  while (cur) {
    left += cur.offsetLeft - cur.scrollLeft;
    top += cur.offsetTop - cur.scrollTop;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return {
    left,
    top,
    width: el.offsetWidth,
    height: el.offsetHeight,
  };
}
