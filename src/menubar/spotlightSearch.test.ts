import { describe, expect, it } from "vitest";
import type { DockPinRecord, RecentItemEntry, SystemStatusSnapshot, TrackedWindow } from "../shared/ipc/types";
import { buildMenuBarMenus } from "./menuGeometry";
import { buildSpotlightResults } from "./spotlightSearch";

const MOCK_STATUS: SystemStatusSnapshot = {
  hasBattery: true,
  onAcPower: true,
  isCharging: false,
  batteryPercent: 90,
  batterySecondsRemaining: 10000,
  networkKind: "wifi",
  wifiSignal: 85,
  networkName: "Home",
  ipv4: "192.168.1.5",
  volumeLevel: 0.5,
  volumeMuted: false,
  audioDevices: [],
  username: "Alex",
  osPrefers24h: true,
};

const WINDOWS: TrackedWindow[] = [
  {
    hwnd: 11,
    pid: 101,
    title: "main.tsx — Visual Studio Code",
    exePath: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
    aumid: "",
    isMinimized: false,
    isForeground: true,
    isFlashing: false,
    isUwp: false,
    iconDataUrl: null,
    iconFullBleed: true,
  },
  {
    hwnd: 12,
    pid: 102,
    title: "Windows Terminal",
    exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
    aumid: "",
    isMinimized: false,
    isForeground: false,
    isFlashing: false,
    isUwp: true,
    iconDataUrl: null,
    iconFullBleed: true,
  },
];

const PINNED_APPS: DockPinRecord[] = [
  {
    id: "browser",
    label: "Opera Browser",
    exePath: "C:\\Program Files\\Opera\\opera.exe",
    aumid: "",
    args: "",
    iconFullBleed: true,
  },
  {
    id: "terminal",
    label: "Terminal",
    exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
    aumid: "",
    args: "",
    iconFullBleed: true,
  },
];

const RECENT_ITEMS: RecentItemEntry[] = [
  {
    label: "Quarterly Notes.md",
    path: "C:\\Users\\Alex\\Documents\\Quarterly Notes.md",
    isApp: false,
    modifiedMs: 1700000000,
  },
];

describe("spotlightSearch", () => {
  const menus = buildMenuBarMenus({
    frontWindow: WINDOWS[0] ?? null,
    allWindows: WINDOWS,
    recentItems: RECENT_ITEMS,
    status: MOCK_STATUS,
    themePreference: "auto",
  });

  it("returns curated quick suggestions when query is empty", () => {
    const items = buildSpotlightResults({
      query: "",
      windows: WINDOWS,
      pinnedApps: PINNED_APPS,
      recentItems: RECENT_ITEMS,
      menus,
    });
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((i) => i.category === "Window")).toBe(true);
    expect(items.some((i) => i.category === "App")).toBe(true);
    expect(items.some((i) => i.category === "Settings")).toBe(true);
  });

  it("matches open windows, apps, recent files, settings, and menu commands", () => {
    const termHits = buildSpotlightResults({
      query: "terminal",
      windows: WINDOWS,
      pinnedApps: PINNED_APPS,
      recentItems: RECENT_ITEMS,
      menus,
    });
    expect(termHits[0]?.id).toBe("spot-app-terminal");
    expect(termHits.some((h) => h.id === "spot-win-12")).toBe(true);

    const exactWinHits = buildSpotlightResults({
      query: "windows terminal",
      windows: WINDOWS,
      pinnedApps: PINNED_APPS,
      recentItems: RECENT_ITEMS,
      menus,
    });
    expect(exactWinHits[0]?.id).toBe("spot-win-12");

    const recentHits = buildSpotlightResults({
      query: "quarterly",
      windows: WINDOWS,
      pinnedApps: PINNED_APPS,
      recentItems: RECENT_ITEMS,
      menus,
    });
    expect(recentHits.some((r) => r.category === "Recent" && r.title === "Quarterly Notes.md")).toBe(true);

    const settingsHits = buildSpotlightResults({
      query: "bluetooth",
      windows: WINDOWS,
      pinnedApps: PINNED_APPS,
      recentItems: RECENT_ITEMS,
      menus,
    });
    expect(settingsHits.some((r) => r.id === "spot-sys-bluetooth")).toBe(true);

    const menuHits = buildSpotlightResults({
      query: "zoom in",
      windows: WINDOWS,
      pinnedApps: PINNED_APPS,
      recentItems: RECENT_ITEMS,
      menus,
    });
    expect(menuHits.some((r) => r.category === "Menu" && r.title === "Zoom In")).toBe(true);
  });
});
