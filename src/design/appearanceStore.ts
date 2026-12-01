import { create } from "zustand";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { ShellSettings } from "../shared/ipc/types";
import { clampUnit, type ResolvedTheme, type ThemePreference } from "./glass.tokens";
import type { MenuBarAutohideMode } from "./menubar.tokens";

export interface AppearanceState {
  liquidGlass: number;
  themePreference: ThemePreference;
  systemDarkMode: boolean;
  systemReduceTransparency: boolean;
  systemReduceMotion: boolean;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  showMenuBarBackground: boolean;
  useCustomMenuBarLogo: boolean;
  menuBarAutohide: MenuBarAutohideMode;
  showClockSeconds: boolean;
  clockUse24h: boolean;
  showClockDate: boolean;
  showDayOfWeek: boolean;
  showWifi: boolean;
  showBattery: boolean;
  showBatteryPercent: boolean;
  showSound: boolean;
  showSpotlight: boolean;
  showControlCenter: boolean;
  wallpaperId: string;
  dockIconSize: number;
  dockMagnification: boolean;
  accentHex: string;
  textScale: number;
  syncedFromNative: boolean;

  setLiquidGlass: (value: number) => void;
  setThemePreference: (pref: ThemePreference) => void;
  setReduceTransparency: (enabled: boolean) => void;
  setReduceMotion: (enabled: boolean) => void;
  setShowMenuBarBackground: (enabled: boolean) => void;
  setUseCustomMenuBarLogo: (enabled: boolean) => void;
  setMenuBarAutohide: (mode: MenuBarAutohideMode) => void;
  setShowClockSeconds: (enabled: boolean) => void;
  setClockUse24h: (enabled: boolean) => void;
  setShowClockDate: (enabled: boolean) => void;
  setShowDayOfWeek: (enabled: boolean) => void;
  setShowWifi: (enabled: boolean) => void;
  setShowBattery: (enabled: boolean) => void;
  setShowBatteryPercent: (enabled: boolean) => void;
  setShowSound: (enabled: boolean) => void;
  setShowSpotlight: (enabled: boolean) => void;
  setShowControlCenter: (enabled: boolean) => void;
  setWallpaperId: (id: string) => void;
  setDockIconSize: (px: number) => void;
  setDockMagnification: (enabled: boolean) => void;
  toShellSettingsDto: () => ShellSettings;
  applyShellSettings: (settings: ShellSettings) => void;
  persistShellPatch: (patch: Partial<ShellSettings>) => Promise<void>;
  syncFromSystem: () => Promise<void>;
  syncSystemAppearance: () => Promise<void>;
}

export function resolveEffectiveTheme(pref: ThemePreference, systemDarkMode: boolean): ResolvedTheme {
  if (pref === "light") return "light";
  if (pref === "dark") return "dark";
  return systemDarkMode ? "dark" : "light";
}

function extractShellSettings(s: AppearanceState): ShellSettings {
  return {
    version: 1,
    liquidGlass: clampUnit(s.liquidGlass),
    themePreference: s.themePreference,
    reduceTransparency: s.reduceTransparency,
    reduceMotion: s.reduceMotion,
    showMenuBarBackground: s.showMenuBarBackground,
    useCustomMenuBarLogo: s.useCustomMenuBarLogo,
    menuBarAutohide: s.menuBarAutohide,
    showClockSeconds: s.showClockSeconds,
    clockUse24h: s.clockUse24h,
    showClockDate: s.showClockDate,
    showDayOfWeek: s.showDayOfWeek,
    showWifi: s.showWifi,
    showBattery: s.showBattery,
    showBatteryPercent: s.showBatteryPercent,
    showSound: s.showSound,
    showSpotlight: s.showSpotlight,
    showControlCenter: s.showControlCenter,
    wallpaperId: s.wallpaperId,
  };
}

export const useAppearanceStore = create<AppearanceState>((set, get) => ({
  liquidGlass: 0.5,
  themePreference: "auto",
  systemDarkMode: false,
  systemReduceTransparency: false,
  systemReduceMotion: false,
  reduceTransparency: false,
  reduceMotion: false,
  showMenuBarBackground: false,
  useCustomMenuBarLogo: false,
  menuBarAutohide: "fullscreen",
  showClockSeconds: false,
  clockUse24h: false,
  showClockDate: true,
  showDayOfWeek: true,
  showWifi: true,
  showBattery: true,
  showBatteryPercent: false,
  showSound: true,
  showSpotlight: true,
  showControlCenter: true,
  wallpaperId: "golden-gate-sunlit",
  dockIconSize: 56,
  dockMagnification: false,
  accentHex: "#0a84ff",
  textScale: 1,
  syncedFromNative: false,

  setLiquidGlass: (value) => set({ liquidGlass: clampUnit(value) }),
  setThemePreference: (themePreference) => set({ themePreference }),
  setReduceTransparency: (reduceTransparency) => set({ reduceTransparency }),
  setReduceMotion: (reduceMotion) => set({ reduceMotion }),
  setShowMenuBarBackground: (showMenuBarBackground) => set({ showMenuBarBackground }),
  setUseCustomMenuBarLogo: (useCustomMenuBarLogo) => set({ useCustomMenuBarLogo }),
  setMenuBarAutohide: (menuBarAutohide) => set({ menuBarAutohide }),
  setShowClockSeconds: (showClockSeconds) => set({ showClockSeconds }),
  setClockUse24h: (clockUse24h) => set({ clockUse24h }),
  setShowClockDate: (showClockDate) => set({ showClockDate }),
  setShowDayOfWeek: (showDayOfWeek) => set({ showDayOfWeek }),
  setShowWifi: (showWifi) => set({ showWifi }),
  setShowBattery: (showBattery) => set({ showBattery }),
  setShowBatteryPercent: (showBatteryPercent) => set({ showBatteryPercent }),
  setShowSound: (showSound) => set({ showSound }),
  setShowSpotlight: (showSpotlight) => set({ showSpotlight }),
  setShowControlCenter: (showControlCenter) => set({ showControlCenter }),
  setWallpaperId: (wallpaperId) => set({ wallpaperId }),
  setDockIconSize: (px) => set({ dockIconSize: Math.max(16, Math.min(128, Math.round(px))) }),
  setDockMagnification: (dockMagnification) => set({ dockMagnification }),

  toShellSettingsDto: () => extractShellSettings(get()),

  applyShellSettings: (settings) =>
    set((prev) => ({
      liquidGlass: clampUnit(settings.liquidGlass),
      themePreference: settings.themePreference,
      reduceTransparency: prev.systemReduceTransparency || settings.reduceTransparency,
      reduceMotion: prev.systemReduceMotion || settings.reduceMotion,
      showMenuBarBackground: settings.showMenuBarBackground,
      useCustomMenuBarLogo: settings.useCustomMenuBarLogo ?? false,
      menuBarAutohide: settings.menuBarAutohide,
      showClockSeconds: settings.showClockSeconds,
      clockUse24h: settings.clockUse24h,
      showClockDate: settings.showClockDate,
      showDayOfWeek: settings.showDayOfWeek,
      showWifi: settings.showWifi,
      showBattery: settings.showBattery,
      showBatteryPercent: settings.showBatteryPercent,
      showSound: settings.showSound,
      showSpotlight: settings.showSpotlight ?? true,
      showControlCenter: settings.showControlCenter ?? true,
      wallpaperId: settings.wallpaperId || prev.wallpaperId,
    })),

  persistShellPatch: async (patch) => {
    const prev = get();
    const nextDto: ShellSettings = {
      ...extractShellSettings(prev),
      ...patch,
    };
    set({
      liquidGlass: clampUnit(nextDto.liquidGlass),
      themePreference: nextDto.themePreference,
      reduceTransparency: nextDto.reduceTransparency,
      reduceMotion: nextDto.reduceMotion,
      showMenuBarBackground: nextDto.showMenuBarBackground,
      useCustomMenuBarLogo: nextDto.useCustomMenuBarLogo ?? false,
      menuBarAutohide: nextDto.menuBarAutohide,
      showClockSeconds: nextDto.showClockSeconds,
      clockUse24h: nextDto.clockUse24h,
      showClockDate: nextDto.showClockDate,
      showDayOfWeek: nextDto.showDayOfWeek,
      showWifi: nextDto.showWifi,
      showBattery: nextDto.showBattery,
      showBatteryPercent: nextDto.showBatteryPercent,
      showSound: nextDto.showSound,
      showSpotlight: nextDto.showSpotlight ?? true,
      showControlCenter: nextDto.showControlCenter ?? true,
      wallpaperId: nextDto.wallpaperId,
    });
    try {
      const bridge = getNativeBridge();
      await bridge.saveShellSettings(nextDto);
    } catch {
      // Non-fatal in preview contexts; UI state remains consistent locally.
    }
  },

  syncFromSystem: async () => {
    try {
      const bridge = getNativeBridge();
      const [sys, shell] = await Promise.all([
        bridge.getSystemAppearance(),
        bridge.getShellSettings(),
      ]);
      set({
        systemDarkMode: sys.darkMode,
        systemReduceTransparency: sys.reduceTransparency,
        systemReduceMotion: sys.reduceMotion,
        accentHex: sys.accentHex || "#0a84ff",
        textScale:
          typeof sys.textScale === "number" && Number.isFinite(sys.textScale)
            ? Math.max(1, Math.min(2.25, sys.textScale))
            : 1,
        liquidGlass: clampUnit(shell.liquidGlass),
        themePreference: shell.themePreference,
        reduceTransparency: sys.reduceTransparency || shell.reduceTransparency,
        reduceMotion: sys.reduceMotion || shell.reduceMotion,
        showMenuBarBackground: shell.showMenuBarBackground,
        useCustomMenuBarLogo: shell.useCustomMenuBarLogo ?? false,
        menuBarAutohide: shell.menuBarAutohide,
        showClockSeconds: shell.showClockSeconds,
        clockUse24h: shell.clockUse24h,
        showClockDate: shell.showClockDate,
        showDayOfWeek: shell.showDayOfWeek,
        showWifi: shell.showWifi,
        showBattery: shell.showBattery,
        showBatteryPercent: shell.showBatteryPercent,
        showSound: shell.showSound,
        showSpotlight: shell.showSpotlight ?? true,
        showControlCenter: shell.showControlCenter ?? true,
        wallpaperId: shell.wallpaperId || "golden-gate-sunlit",
        syncedFromNative: true,
      });
    } catch {
      set({ syncedFromNative: false });
    }
  },

  syncSystemAppearance: async () => {
    try {
      const bridge = getNativeBridge();
      const sys = await bridge.getSystemAppearance();
      set((prev) => ({
        systemDarkMode: sys.darkMode,
        systemReduceTransparency: sys.reduceTransparency,
        systemReduceMotion: sys.reduceMotion,
        accentHex: sys.accentHex || "#0a84ff",
        textScale:
          typeof sys.textScale === "number" && Number.isFinite(sys.textScale)
            ? Math.max(1, Math.min(2.25, sys.textScale))
            : 1,
        reduceTransparency: sys.reduceTransparency || prev.reduceTransparency,
        reduceMotion: sys.reduceMotion || prev.reduceMotion,
        syncedFromNative: true,
      }));
    } catch {
      // Preserve last known OS appearance on transient IPC error.
    }
  },
}));

if (typeof document !== "undefined") {
  const applyRootPrefs = (s: AppearanceState) => {
    const root = document.documentElement;
    root.classList.toggle("gg-reduced-motion", Boolean(s.reduceMotion));
    root.style.setProperty("--gg-text-scale", String(s.textScale));
  };
  applyRootPrefs(useAppearanceStore.getState());
  useAppearanceStore.subscribe(applyRootPrefs);
}
