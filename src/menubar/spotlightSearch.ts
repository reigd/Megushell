import { normalizeAppLanguage, translate, type MessageKey } from "../shared/i18n";
import type {
  AppLanguage,
  DockPinRecord,
  RecentItemEntry,
  TrackedWindow,
} from "../shared/ipc/types";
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
  titleKey: MessageKey;
  subtitleKey: MessageKey;
  keywords: string;
  category: SpotlightCategory;
  action: SpotlightResultAction;
}> = [
  {
    id: "spot-sys-ggshell-appearance",
    titleKey: "spotlight.sys.appearance.title",
    subtitleKey: "spotlight.sys.appearance.sub",
    keywords: "settings appearance theme dark light liquid glass wallpaper оформление тема обои оформлення шпалери",
    category: "Settings",
    action: { type: "open-settings", pane: "appearance" },
  },
  {
    id: "spot-sys-ggshell-dock",
    titleKey: "spotlight.sys.dock.title",
    subtitleKey: "spotlight.sys.dock.sub",
    keywords: "settings dock size position magnification autohide startup рабочий стол робочий стіл автозапуск",
    category: "Settings",
    action: { type: "open-settings", pane: "dock" },
  },
  {
    id: "spot-sys-ggshell-menubar",
    titleKey: "spotlight.sys.menubar.title",
    subtitleKey: "spotlight.sys.menubar.sub",
    keywords: "settings menubar clock battery wifi sound spotlight control center bluetooth input строка меню рядок меню",
    category: "Settings",
    action: { type: "open-settings", pane: "menubar" },
  },
  {
    id: "spot-sys-ggshell-tray",
    titleKey: "spotlight.sys.tray.title",
    subtitleKey: "spotlight.sys.tray.sub",
    keywords: "settings tray icons hide show трее трея трей значки системный трей",
    category: "Settings",
    action: { type: "open-settings", pane: "tray" },
  },
  {
    id: "spot-sys-ggshell-customization",
    titleKey: "spotlight.sys.customization.title",
    subtitleKey: "spotlight.sys.customization.sub",
    keywords: "customization кастомизация кастомізація фон верхней панели фон верхньої панелі menubar background apple ggshell",
    category: "Settings",
    action: { type: "open-settings", pane: "customization" },
  },
  {
    id: "spot-sys-ggshell-language",
    titleKey: "spotlight.sys.language.title",
    subtitleKey: "spotlight.sys.language.sub",
    keywords: "language мова язык locale english ukrainian russian українська русский",
    category: "Settings",
    action: { type: "open-settings", pane: "language" },
  },
  {
    id: "spot-sys-win-settings",
    titleKey: "spotlight.sys.winSettings.title",
    subtitleKey: "spotlight.sys.winSettings.sub",
    keywords: "windows system preferences settings control panel параметры windows параметри",
    category: "Settings",
    action: { type: "system-action", action: "system-settings" },
  },
  {
    id: "spot-sys-network",
    titleKey: "spotlight.sys.network.title",
    subtitleKey: "spotlight.sys.network.sub",
    keywords: "wifi ethernet network internet ip connection сеть мережа",
    category: "Settings",
    action: { type: "system-action", action: "network-settings" },
  },
  {
    id: "spot-sys-bluetooth",
    titleKey: "spotlight.sys.bluetooth.title",
    subtitleKey: "spotlight.sys.bluetooth.sub",
    keywords: "bluetooth devices audio wireless устройства пристрої",
    category: "Settings",
    action: { type: "system-action", action: "bluetooth-settings" },
  },
  {
    id: "spot-sys-display",
    titleKey: "spotlight.sys.display.title",
    subtitleKey: "spotlight.sys.display.sub",
    keywords: "display monitor screen resolution scaling brightness дисплей экран яркость екран яскравість",
    category: "Settings",
    action: { type: "system-action", action: "display-settings" },
  },
  {
    id: "spot-sys-sound",
    titleKey: "spotlight.sys.sound.title",
    subtitleKey: "spotlight.sys.sound.sub",
    keywords: "sound audio volume speaker headphones звук громкость гучність",
    category: "Settings",
    action: { type: "system-action", action: "sound-settings" },
  },
  {
    id: "spot-sys-power",
    titleKey: "spotlight.sys.power.title",
    subtitleKey: "spotlight.sys.power.sub",
    keywords: "power battery energy sleep питание батарея живлення акумулятор",
    category: "Settings",
    action: { type: "system-action", action: "power-settings" },
  },
  {
    id: "spot-sys-keyboard",
    titleKey: "spotlight.sys.keyboard.title",
    subtitleKey: "spotlight.sys.keyboard.sub",
    keywords: "keyboard input language layout typing клавиатура клавіатура раскладка",
    category: "Settings",
    action: { type: "system-action", action: "keyboard-settings" },
  },
  {
    id: "spot-sys-about",
    titleKey: "spotlight.sys.about.title",
    subtitleKey: "spotlight.sys.about.sub",
    keywords: "about pc system hardware specs об этом пк про цей пк",
    category: "System",
    action: { type: "system-action", action: "about-pc" },
  },
  {
    id: "spot-sys-force-quit",
    titleKey: "spotlight.sys.forceQuit.title",
    subtitleKey: "spotlight.sys.forceQuit.sub",
    keywords: "force quit kill close task завершить принудительно завершити",
    category: "System",
    action: { type: "open-force-quit" },
  },
  {
    id: "spot-sys-lock",
    titleKey: "spotlight.sys.lock.title",
    subtitleKey: "spotlight.sys.lock.sub",
    keywords: "lock screen security заблокировать заблокувати",
    category: "System",
    action: { type: "system-action", action: "lock" },
  },
  {
    id: "spot-sys-sleep",
    titleKey: "spotlight.sys.sleep.title",
    subtitleKey: "spotlight.sys.sleep.sub",
    keywords: "sleep suspend power сон режим сна режим сну",
    category: "System",
    action: { type: "system-action", action: "sleep" },
  },
  {
    id: "spot-sys-finder",
    titleKey: "spotlight.sys.finder.title",
    subtitleKey: "spotlight.sys.finder.sub",
    keywords: "finder explorer files folders проводник провідник",
    category: "App",
    action: { type: "launch-finder" },
  },
  {
    id: "spot-sys-trash",
    titleKey: "spotlight.sys.trash.title",
    subtitleKey: "spotlight.sys.trash.sub",
    keywords: "trash recycle bin deleted корзина кошик",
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
  language?: AppLanguage;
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
    language,
  } = params;
  const lang = normalizeAppLanguage(language);
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(lang, key, vars);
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
        subtitle: w.isForeground
          ? t("spotlight.dyn.activeWindow", { app: appTitle })
          : t("spotlight.dyn.switchWindow", { app: appTitle }),
        category: "Window",
        score: w.isForeground ? 92 : 90,
        action: { type: "activate-window", hwnd: w.hwnd },
      });
    }

    pushUnique({
      id: "spot-sys-finder",
      title: t("spotlight.sys.finder.title"),
      subtitle: t("spotlight.sys.finder.sub"),
      category: "App",
      score: 85,
      action: { type: "launch-finder" },
    });

    for (const app of pinnedApps.slice(0, 4)) {
      pushUnique({
        id: `spot-app-${app.id}`,
        title: app.label,
        subtitle: t("spotlight.dyn.pinnedApp"),
        category: "App",
        score: 82,
        action: { type: "launch-app", exePath: app.exePath, aumid: app.aumid },
      });
    }

    for (const sys of STATIC_SYSTEM_ITEMS) {
      pushUnique({
        id: sys.id,
        title: t(sys.titleKey),
        subtitle: t(sys.subtitleKey),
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
      subtitle: t("spotlight.dyn.calcCopy", { query: query.trim() }),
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
        subtitle: t("spotlight.dyn.openWindow", { app: appTitle }),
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
        subtitle: t("spotlight.dyn.app"),
        category: "App",
        score: base + 10,
        action: { type: "launch-app", exePath: app.exePath, aumid: app.aumid },
      });
    }
  }

  for (const sys of STATIC_SYSTEM_ITEMS) {
    const sysTitle = t(sys.titleKey);
    const sysSubtitle = t(sys.subtitleKey);
    const base = scoreTextMatch(needle, sysTitle, `${sysSubtitle} ${sys.keywords}`);
    if (base > 0) {
      pushUnique({
        id: sys.id,
        title: sysTitle,
        subtitle: sysSubtitle,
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
        subtitle: rec.isApp ? t("spotlight.dyn.recentApp") : rec.path,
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
