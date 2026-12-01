import type { DockPinRecord, RecentItemEntry, TrackedWindow } from "../shared/ipc/types";
import { filterHelpSearchEntries, resolveFrontmostAppDisplayName } from "./menuGeometry";
import type { MenuActionDescriptor, TopMenuDefinition } from "./menuTypes";

export type SpotlightCategory =
  | "Calculator"
  | "Window"
  | "App"
  | "Recent"
  | "Settings"
  | "System"
  | "Menu";

export type SpotlightFilterTab = "all" | "apps" | "windows" | "settings" | "commands";

export type SpotlightResultAction =
  | MenuActionDescriptor
  | { type: "launch-finder" }
  | { type: "launch-trash" }
  | { type: "copy-text"; text: string };

export interface SpotlightResultItem {
  id: string;
  title: string;
  subtitle: string;
  category: SpotlightCategory;
  score: number;
  action: SpotlightResultAction;
}

/**
 * Pure, safe recursive-descent arithmetic evaluator (`+ - * / %` and parentheses; zero eval).
 */
export function evaluateSpotlightMath(rawQuery: string): string | null {
  const input = rawQuery.trim();
  if (!input || !/[+\-*/%]/.test(input)) return null;
  if (/[^0-9+\-*/%().\s]/.test(input)) return null;

  let pos = 0;
  const skipWs = () => {
    while (pos < input.length && /\s/.test(input[pos] ?? "")) pos++;
  };

  const parseExpr = (): number => {
    let val = parseTerm();
    while (true) {
      skipWs();
      const ch = input[pos];
      if (ch === "+" || ch === "-") {
        pos++;
        const rhs = parseTerm();
        val = ch === "+" ? val + rhs : val - rhs;
      } else {
        break;
      }
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parseFactor();
    while (true) {
      skipWs();
      const ch = input[pos];
      if (ch === "*" || ch === "/" || ch === "%") {
        pos++;
        const rhs = parseFactor();
        if ((ch === "/" || ch === "%") && rhs === 0) {
          return Number.NaN;
        }
        val = ch === "*" ? val * rhs : ch === "/" ? val / rhs : val % rhs;
      } else {
        break;
      }
    }
    return val;
  };

  const parseFactor = (): number => {
    skipWs();
    const ch = input[pos];
    if (ch === "+") {
      pos++;
      return parseFactor();
    }
    if (ch === "-") {
      pos++;
      return -parseFactor();
    }
    if (ch === "(") {
      pos++;
      const inner = parseExpr();
      skipWs();
      if (input[pos] !== ")") return Number.NaN;
      pos++;
      return inner;
    }
    const start = pos;
    let seenDigit = false;
    let seenDot = false;
    while (pos < input.length) {
      const c = input[pos] ?? "";
      if (c >= "0" && c <= "9") {
        seenDigit = true;
        pos++;
      } else if (c === "." && !seenDot) {
        seenDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (!seenDigit) return Number.NaN;
    const num = Number(input.slice(start, pos));
    return Number.isFinite(num) ? num : Number.NaN;
  };

  const result = parseExpr();
  skipWs();
  if (pos !== input.length || !Number.isFinite(result)) return null;
  const rounded = Math.round(result * 1_000_000) / 1_000_000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

const STATIC_SYSTEM_ITEMS: Array<{
  id: string;
  title: string;
  subtitle: string;
  keywords: string;
  category: SpotlightCategory;
  action: SpotlightResultAction;
}> = [
  {
    id: "spot-sys-ggshell-appearance",
    title: "GGShell Appearance Settings",
    subtitle: "Theme, Liquid Glass & Wallpaper Calibration",
    keywords: "settings appearance theme dark light liquid glass wallpaper",
    category: "Settings",
    action: { type: "open-settings", pane: "appearance" },
  },
  {
    id: "spot-sys-ggshell-dock",
    title: "Desktop & Dock Settings",
    subtitle: "Dock Size, Magnification, Position & Autostart",
    keywords: "settings dock size position magnification autohide startup",
    category: "Settings",
    action: { type: "open-settings", pane: "dock" },
  },
  {
    id: "spot-sys-ggshell-menubar",
    title: "Menu Bar Settings",
    subtitle: "Background, Spotlight, Control Center, Input & Clock",
    keywords: "settings menubar clock battery wifi sound spotlight control center bluetooth input",
    category: "Settings",
    action: { type: "open-settings", pane: "menubar" },
  },
  {
    id: "spot-sys-ggshell-customization",
    title: "Кастомизация",
    subtitle: "Фон верхней панели и стиль оформления",
    keywords: "customization кастомизация фон верхней панели menubar background apple ggshell",
    category: "Settings",
    action: { type: "open-settings", pane: "customization" },
  },
  {
    id: "spot-sys-win-settings",
    title: "Windows Settings",
    subtitle: "Open ms-settings",
    keywords: "windows system preferences settings control panel",
    category: "Settings",
    action: { type: "system-action", action: "system-settings" },
  },
  {
    id: "spot-sys-network",
    title: "Network & Wi-Fi Settings",
    subtitle: "Open Windows Network status",
    keywords: "wifi ethernet network internet ip connection",
    category: "Settings",
    action: { type: "system-action", action: "network-settings" },
  },
  {
    id: "spot-sys-bluetooth",
    title: "Bluetooth & Devices",
    subtitle: "Manage paired Bluetooth devices",
    keywords: "bluetooth devices audio wireless",
    category: "Settings",
    action: { type: "system-action", action: "bluetooth-settings" },
  },
  {
    id: "spot-sys-display",
    title: "Display Settings",
    subtitle: "Resolution, scaling & brightness",
    keywords: "display monitor screen resolution scaling brightness",
    category: "Settings",
    action: { type: "system-action", action: "display-settings" },
  },
  {
    id: "spot-sys-sound",
    title: "Sound Settings",
    subtitle: "Output & input audio devices",
    keywords: "sound audio volume speaker headphones",
    category: "Settings",
    action: { type: "system-action", action: "sound-settings" },
  },
  {
    id: "spot-sys-power",
    title: "Power & Battery Settings",
    subtitle: "Sleep & battery usage",
    keywords: "power battery energy sleep",
    category: "Settings",
    action: { type: "system-action", action: "power-settings" },
  },
  {
    id: "spot-sys-keyboard",
    title: "Keyboard & Input Settings",
    subtitle: "Manage input languages and typing",
    keywords: "keyboard input language layout typing",
    category: "Settings",
    action: { type: "system-action", action: "keyboard-settings" },
  },
  {
    id: "spot-sys-about",
    title: "About This PC",
    subtitle: "System specifications & Windows version",
    keywords: "about pc system hardware specs",
    category: "System",
    action: { type: "system-action", action: "about-pc" },
  },
  {
    id: "spot-sys-force-quit",
    title: "Force Quit Applications",
    subtitle: "Review or close unresponsive apps",
    keywords: "force quit kill close task",
    category: "System",
    action: { type: "open-force-quit" },
  },
  {
    id: "spot-sys-lock",
    title: "Lock Screen",
    subtitle: "Lock current Windows session",
    keywords: "lock screen security",
    category: "System",
    action: { type: "system-action", action: "lock" },
  },
  {
    id: "spot-sys-sleep",
    title: "Sleep",
    subtitle: "Put PC into sleep mode",
    keywords: "sleep suspend power",
    category: "System",
    action: { type: "system-action", action: "sleep" },
  },
  {
    id: "spot-sys-finder",
    title: "Finder (File Explorer)",
    subtitle: "Browse files and folders",
    keywords: "finder explorer files folders",
    category: "App",
    action: { type: "launch-finder" },
  },
  {
    id: "spot-sys-trash",
    title: "Recycle Bin",
    subtitle: "Open deleted items",
    keywords: "trash recycle bin deleted",
    category: "App",
    action: { type: "launch-trash" },
  },
];

function scoreTextMatch(needle: string, title: string, secondary: string): number {
  const t = title.toLowerCase();
  const s = secondary.toLowerCase();
  if (t === needle) return 100;
  if (t.startsWith(needle)) return 80;
  if (t.includes(needle)) return 60;
  if (s.startsWith(needle)) return 40;
  if (s.includes(needle)) return 25;
  return 0;
}

function matchesFilterTab(category: SpotlightCategory, filterTab: SpotlightFilterTab): boolean {
  if (filterTab === "all" || category === "Calculator") return true;
  if (filterTab === "apps") return category === "App" || category === "Recent";
  if (filterTab === "windows") return category === "Window";
  if (filterTab === "settings") return category === "Settings";
  if (filterTab === "commands") return category === "Menu" || category === "System";
  return true;
}

export interface BuildSpotlightParams {
  query: string;
  windows: TrackedWindow[];
  pinnedApps: DockPinRecord[];
  recentItems: RecentItemEntry[];
  menus: TopMenuDefinition[];
  filterTab?: SpotlightFilterTab;
  limit?: number;
}

/**
 * Builds ranked Spotlight results across arithmetic calculator, open windows,
 * Dock apps, recent items, system/GGShell settings, and frontmost app menu commands.
 */
export function buildSpotlightResults(params: BuildSpotlightParams): SpotlightResultItem[] {
  const {
    query,
    windows,
    pinnedApps,
    recentItems,
    menus,
    filterTab = "all",
    limit = 10,
  } = params;
  const needle = query.trim().toLowerCase();
  const results: SpotlightResultItem[] = [];
  const seenIds = new Set<string>();

  const pushUnique = (item: SpotlightResultItem) => {
    if (!matchesFilterTab(item.category, filterTab)) return;
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    results.push(item);
  };

  if (!needle) {
    for (const w of windows.slice(0, 4)) {
      const appTitle = resolveFrontmostAppDisplayName(w);
      pushUnique({
        id: `spot-win-${w.hwnd}`,
        title: w.title || appTitle,
        subtitle: w.isForeground ? `${appTitle} • Active Window` : `${appTitle} • Switch Window`,
        category: "Window",
        score: w.isForeground ? 92 : 90,
        action: { type: "activate-window", hwnd: w.hwnd },
      });
    }

    pushUnique({
      id: "spot-sys-finder",
      title: "Finder (File Explorer)",
      subtitle: "Browse files and folders",
      category: "App",
      score: 85,
      action: { type: "launch-finder" },
    });

    for (const app of pinnedApps.slice(0, 4)) {
      pushUnique({
        id: `spot-app-${app.id}`,
        title: app.label,
        subtitle: "Pinned Dock Application",
        category: "App",
        score: 82,
        action: { type: "launch-app", exePath: app.exePath, aumid: app.aumid },
      });
    }

    for (const sys of STATIC_SYSTEM_ITEMS) {
      pushUnique({
        id: sys.id,
        title: sys.title,
        subtitle: sys.subtitle,
        category: sys.category,
        score: 70,
        action: sys.action,
      });
    }

    return results.slice(0, Math.max(1, limit));
  }

  const mathResult = evaluateSpotlightMath(query);
  if (mathResult !== null) {
    pushUnique({
      id: `spot-calc-${mathResult}`,
      title: `= ${mathResult}`,
      subtitle: `${query.trim()} · Copy result`,
      category: "Calculator",
      score: 200,
      action: { type: "copy-text", text: mathResult },
    });
  }

  for (const w of windows) {
    const appTitle = resolveFrontmostAppDisplayName(w);
    const title = w.title || appTitle;
    const base = scoreTextMatch(needle, title, `${appTitle} ${w.exePath}`);
    if (base > 0) {
      pushUnique({
        id: `spot-win-${w.hwnd}`,
        title,
        subtitle: `${appTitle} • Open Window`,
        category: "Window",
        score: base + 14,
        action: { type: "activate-window", hwnd: w.hwnd },
      });
    }
  }

  for (const app of pinnedApps) {
    const base = scoreTextMatch(needle, app.label, app.exePath || app.aumid);
    if (base > 0) {
      pushUnique({
        id: `spot-app-${app.id}`,
        title: app.label,
        subtitle: "Application",
        category: "App",
        score: base + 10,
        action: { type: "launch-app", exePath: app.exePath, aumid: app.aumid },
      });
    }
  }

  for (const sys of STATIC_SYSTEM_ITEMS) {
    const base = scoreTextMatch(needle, sys.title, `${sys.subtitle} ${sys.keywords}`);
    if (base > 0) {
      pushUnique({
        id: sys.id,
        title: sys.title,
        subtitle: sys.subtitle,
        category: sys.category,
        score: base + (sys.category === "Settings" ? 8 : 6),
        action: sys.action,
      });
    }
  }

  for (const rec of recentItems) {
    const base = scoreTextMatch(needle, rec.label, rec.path);
    if (base > 0) {
      pushUnique({
        id: `spot-recent-${rec.path}`,
        title: rec.label,
        subtitle: rec.isApp ? "Recent App" : rec.path,
        category: "Recent",
        score: base + 4,
        action: { type: "system-action", action: "open-path", arg: rec.path },
      });
    }
  }

  const menuMatches = filterHelpSearchEntries(menus, needle, 6);
  for (const m of menuMatches) {
    pushUnique({
      id: `spot-menu-${m.id}`,
      title: m.label,
      subtitle: m.breadcrumb,
      category: "Menu",
      score: m.score * 12,
      action: m.action,
    });
  }

  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return results.slice(0, Math.max(1, limit));
}
