import { create } from "zustand";
import { getNativeBridge } from "../shared/ipc/bridge";
import {
  DEFAULT_APP_LANGUAGE,
  DEFAULT_STATUS_ITEM_ORDER,
  type AppLanguage,
  type MovableStatusItemId,
  type ShellSettings,
} from "../shared/ipc/types";
import { clampUnit, type ResolvedTheme, type ThemePreference } from "./glass.tokens";
import type { MenuBarAutohideMode } from "./menubar.tokens";
import { MOTION_TIMINGS } from "./motion.tokens";
import { normalizeHiddenTrayIcons } from "../menubar/trayFilter";

export function normalizeAppLanguage(raw?: unknown): AppLanguage {
  if (raw === "uk" || raw === "ru" || raw === "en") return raw;
  return DEFAULT_APP_LANGUAGE;
}

const VALID_STATUS_SET = new Set<MovableStatusItemId>(DEFAULT_STATUS_ITEM_ORDER);

function normalizeStatusOrder(order?: readonly string[]): MovableStatusItemId[] {
  const out: MovableStatusItemId[] = [];
  if (Array.isArray(order)) {
    for (const item of order) {
      if (VALID_STATUS_SET.has(item as MovableStatusItemId) && !out.includes(item as MovableStatusItemId)) {
        out.push(item as MovableStatusItemId);
      }
    }
  }
  for (const fallback of DEFAULT_STATUS_ITEM_ORDER) {
    if (!out.includes(fallback)) out.push(fallback);
  }
  return out;
}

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
  showMenuBarHoverPill: boolean;
  useRedBlackSettingsTheme: boolean;
  menuBarAutohide: MenuBarAutohideMode;
  showClockSeconds: boolean;
  clockUse24h: boolean;
  showClockDate: boolean;
  showDayOfWeek: boolean;
  flashClockSeparators: boolean;
  showClockAmPm: boolean;
  showWifi: boolean;
  showBattery: boolean;
  showBatteryPercent: boolean;
  showSound: boolean;
  showInputSource: boolean;
  showBluetooth: boolean;
  showDisplay: boolean;
  showSpotlight: boolean;
  showControlCenter: boolean;
  showTrayIcons: boolean;
  collapseTrayIcons: boolean;
  hiddenTrayIcons: string[];
  statusItemOrder: MovableStatusItemId[];
  wallpaperId: string;
  language: AppLanguage;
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
  setShowMenuBarHoverPill: (enabled: boolean) => void;
  setUseRedBlackSettingsTheme: (enabled: boolean) => void;
  setMenuBarAutohide: (mode: MenuBarAutohideMode) => void;
  setShowClockSeconds: (enabled: boolean) => void;
  setClockUse24h: (enabled: boolean) => void;
  setShowClockDate: (enabled: boolean) => void;
  setShowDayOfWeek: (enabled: boolean) => void;
  setFlashClockSeparators: (enabled: boolean) => void;
  setShowClockAmPm: (enabled: boolean) => void;
  setShowWifi: (enabled: boolean) => void;
  setShowBattery: (enabled: boolean) => void;
  setShowBatteryPercent: (enabled: boolean) => void;
  setShowSound: (enabled: boolean) => void;
  setShowInputSource: (enabled: boolean) => void;
  setShowBluetooth: (enabled: boolean) => void;
  setShowDisplay: (enabled: boolean) => void;
  setShowSpotlight: (enabled: boolean) => void;
  setShowControlCenter: (enabled: boolean) => void;
  setShowTrayIcons: (enabled: boolean) => void;
  setCollapseTrayIcons: (enabled: boolean) => void;
  setHiddenTrayIcons: (keys: string[]) => void;
  setStatusItemOrder: (order: MovableStatusItemId[]) => void;
  setWallpaperId: (id: string) => void;
  setLanguage: (language: AppLanguage) => void;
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
    showMenuBarHoverPill: s.showMenuBarHoverPill,
    useRedBlackSettingsTheme: s.useRedBlackSettingsTheme,
    menuBarAutohide: s.menuBarAutohide,
    showClockSeconds: s.showClockSeconds,
    clockUse24h: s.clockUse24h,
    showClockDate: s.showClockDate,
    showDayOfWeek: s.showDayOfWeek,
    flashClockSeparators: s.flashClockSeparators,
    showClockAmPm: s.showClockAmPm,
    showWifi: s.showWifi,
    showBattery: s.showBattery,
    showBatteryPercent: s.showBatteryPercent,
    showSound: s.showSound,
    showInputSource: s.showInputSource,
    showBluetooth: s.showBluetooth,
    showDisplay: s.showDisplay,
    showSpotlight: s.showSpotlight,
    showControlCenter: s.showControlCenter,
    showTrayIcons: s.showTrayIcons,
    collapseTrayIcons: s.collapseTrayIcons,
    hiddenTrayIcons: normalizeHiddenTrayIcons(s.hiddenTrayIcons),
    statusItemOrder: normalizeStatusOrder(s.statusItemOrder),
    wallpaperId: s.wallpaperId,
    language: normalizeAppLanguage(s.language),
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
  showMenuBarHoverPill: false,
  useRedBlackSettingsTheme: true,
  menuBarAutohide: "fullscreen",
  showClockSeconds: false,
  clockUse24h: false,
  showClockDate: true,
  showDayOfWeek: true,
  flashClockSeparators: false,
  showClockAmPm: true,
  showWifi: true,
  showBattery: true,
  showBatteryPercent: false,
  showSound: true,
  showInputSource: true,
  showBluetooth: false,
  showDisplay: false,
  showSpotlight: true,
  showControlCenter: true,
  showTrayIcons: true,
  collapseTrayIcons: false,
  hiddenTrayIcons: [],
  statusItemOrder: [...DEFAULT_STATUS_ITEM_ORDER],
  wallpaperId: "golden-gate-sunlit",
  language: DEFAULT_APP_LANGUAGE,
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
  setShowMenuBarHoverPill: (showMenuBarHoverPill) => set({ showMenuBarHoverPill }),
  setUseRedBlackSettingsTheme: (useRedBlackSettingsTheme) => set({ useRedBlackSettingsTheme }),
  setMenuBarAutohide: (menuBarAutohide) => set({ menuBarAutohide }),
  setShowClockSeconds: (showClockSeconds) => set({ showClockSeconds }),
  setClockUse24h: (clockUse24h) => set({ clockUse24h }),
  setShowClockDate: (showClockDate) => set({ showClockDate }),
  setShowDayOfWeek: (showDayOfWeek) => set({ showDayOfWeek }),
  setFlashClockSeparators: (flashClockSeparators) => set({ flashClockSeparators }),
  setShowClockAmPm: (showClockAmPm) => set({ showClockAmPm }),
  setShowWifi: (showWifi) => set({ showWifi }),
  setShowBattery: (showBattery) => set({ showBattery }),
  setShowBatteryPercent: (showBatteryPercent) => set({ showBatteryPercent }),
  setShowSound: (showSound) => set({ showSound }),
  setShowInputSource: (showInputSource) => set({ showInputSource }),
  setShowBluetooth: (showBluetooth) => set({ showBluetooth }),
  setShowDisplay: (showDisplay) => set({ showDisplay }),
  setShowSpotlight: (showSpotlight) => set({ showSpotlight }),
  setShowControlCenter: (showControlCenter) => set({ showControlCenter }),
  setShowTrayIcons: (showTrayIcons) => set({ showTrayIcons }),
  setCollapseTrayIcons: (collapseTrayIcons) => set({ collapseTrayIcons }),
  setHiddenTrayIcons: (hiddenTrayIcons) =>
    set({ hiddenTrayIcons: normalizeHiddenTrayIcons(hiddenTrayIcons) }),
  setStatusItemOrder: (statusItemOrder) => set({ statusItemOrder: normalizeStatusOrder(statusItemOrder) }),
  setWallpaperId: (wallpaperId) => set({ wallpaperId }),
  setLanguage: (language) => set({ language: normalizeAppLanguage(language) }),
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
      showMenuBarHoverPill: settings.showMenuBarHoverPill ?? false,
      useRedBlackSettingsTheme: settings.useRedBlackSettingsTheme ?? true,
      menuBarAutohide: settings.menuBarAutohide,
      showClockSeconds: settings.showClockSeconds,
      clockUse24h: settings.clockUse24h,
      showClockDate: settings.showClockDate,
      showDayOfWeek: settings.showDayOfWeek,
      flashClockSeparators: settings.flashClockSeparators ?? false,
      showClockAmPm: settings.showClockAmPm ?? true,
      showWifi: settings.showWifi,
      showBattery: settings.showBattery,
      showBatteryPercent: settings.showBatteryPercent,
      showSound: settings.showSound,
      showInputSource: settings.showInputSource ?? true,
      showBluetooth: settings.showBluetooth ?? false,
      showDisplay: settings.showDisplay ?? false,
      showSpotlight: settings.showSpotlight ?? true,
      showControlCenter: settings.showControlCenter ?? true,
      showTrayIcons: settings.showTrayIcons ?? true,
      collapseTrayIcons: settings.collapseTrayIcons ?? false,
      hiddenTrayIcons: normalizeHiddenTrayIcons(settings.hiddenTrayIcons),
      statusItemOrder: normalizeStatusOrder(settings.statusItemOrder),
      wallpaperId: settings.wallpaperId || prev.wallpaperId,
      language: normalizeAppLanguage(settings.language ?? prev.language),
    })),

  persistShellPatch: async (patch) => {
    const prev = get();
    const nextDto: ShellSettings = {
      ...extractShellSettings(prev),
      ...patch,
      hiddenTrayIcons: normalizeHiddenTrayIcons(patch.hiddenTrayIcons ?? prev.hiddenTrayIcons),
      statusItemOrder: normalizeStatusOrder(patch.statusItemOrder ?? prev.statusItemOrder),
      language: normalizeAppLanguage(patch.language ?? prev.language),
    };
    set({
      liquidGlass: clampUnit(nextDto.liquidGlass),
      themePreference: nextDto.themePreference,
      reduceTransparency: nextDto.reduceTransparency,
      reduceMotion: nextDto.reduceMotion,
      showMenuBarBackground: nextDto.showMenuBarBackground,
      useCustomMenuBarLogo: nextDto.useCustomMenuBarLogo ?? false,
      showMenuBarHoverPill: nextDto.showMenuBarHoverPill ?? false,
      useRedBlackSettingsTheme: nextDto.useRedBlackSettingsTheme ?? true,
      menuBarAutohide: nextDto.menuBarAutohide,
      showClockSeconds: nextDto.showClockSeconds,
      clockUse24h: nextDto.clockUse24h,
      showClockDate: nextDto.showClockDate,
      showDayOfWeek: nextDto.showDayOfWeek,
      flashClockSeparators: nextDto.flashClockSeparators ?? false,
      showClockAmPm: nextDto.showClockAmPm ?? true,
      showWifi: nextDto.showWifi,
      showBattery: nextDto.showBattery,
      showBatteryPercent: nextDto.showBatteryPercent,
      showSound: nextDto.showSound,
      showInputSource: nextDto.showInputSource ?? true,
      showBluetooth: nextDto.showBluetooth ?? false,
      showDisplay: nextDto.showDisplay ?? false,
      showSpotlight: nextDto.showSpotlight ?? true,
      showControlCenter: nextDto.showControlCenter ?? true,
      showTrayIcons: nextDto.showTrayIcons ?? true,
      collapseTrayIcons: nextDto.collapseTrayIcons ?? false,
      hiddenTrayIcons: nextDto.hiddenTrayIcons,
      statusItemOrder: nextDto.statusItemOrder,
      wallpaperId: nextDto.wallpaperId,
      language: nextDto.language,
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
        showMenuBarHoverPill: shell.showMenuBarHoverPill ?? false,
        useRedBlackSettingsTheme: shell.useRedBlackSettingsTheme ?? true,
        menuBarAutohide: shell.menuBarAutohide,
        showClockSeconds: shell.showClockSeconds,
        clockUse24h: shell.clockUse24h,
        showClockDate: shell.showClockDate,
        showDayOfWeek: shell.showDayOfWeek,
        flashClockSeparators: shell.flashClockSeparators ?? false,
        showClockAmPm: shell.showClockAmPm ?? true,
        showWifi: shell.showWifi,
        showBattery: shell.showBattery,
        showBatteryPercent: shell.showBatteryPercent,
        showSound: shell.showSound,
        showInputSource: shell.showInputSource ?? true,
        showBluetooth: shell.showBluetooth ?? false,
        showDisplay: shell.showDisplay ?? false,
        showSpotlight: shell.showSpotlight ?? true,
        showControlCenter: shell.showControlCenter ?? true,
        showTrayIcons: shell.showTrayIcons ?? true,
        collapseTrayIcons: shell.collapseTrayIcons ?? false,
        hiddenTrayIcons: normalizeHiddenTrayIcons(shell.hiddenTrayIcons),
        statusItemOrder: normalizeStatusOrder(shell.statusItemOrder),
        wallpaperId: shell.wallpaperId || "golden-gate-sunlit",
        language: normalizeAppLanguage(shell.language),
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

const THEME_TRANSITION_CLASS = "gg-theme-transitioning";
const THEME_TRANSITION_HOLD_MS = Math.round(MOTION_TIMINGS.themeSwitch.durationSec * 1000) + 60;

/**
 * Synchronizes root CSS flags, coordinates `gg-theme-transitioning` across theme switches
 * (skipping initial native hydration and Reduce Motion), and listens for OS dark-mode changes.
 */
export function attachRootAppearanceSync(): () => void {
  if (typeof document === "undefined") return () => {};

  const root = document.documentElement;
  const initialState = useAppearanceStore.getState();
  let lastEffectiveTheme = resolveEffectiveTheme(
    initialState.themePreference,
    initialState.systemDarkMode
  );
  let lastRedBlackSettingsTheme = initialState.useRedBlackSettingsTheme;
  let wasSyncedFromNative = initialState.syncedFromNative;
  let transitionTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTransitionClass = () => {
    if (transitionTimer !== null) {
      clearTimeout(transitionTimer);
      transitionTimer = null;
    }
    root.classList.remove(THEME_TRANSITION_CLASS);
  };

  const applyStaticPrefs = (s: AppearanceState) => {
    root.classList.toggle("gg-reduced-motion", Boolean(s.reduceMotion));
    root.style.setProperty("--gg-text-scale", String(s.textScale));
    root.lang = normalizeAppLanguage(s.language);
  };

  const handleStateChange = (s: AppearanceState) => {
    applyStaticPrefs(s);

    const nextEffectiveTheme = resolveEffectiveTheme(s.themePreference, s.systemDarkMode);
    const nextRedBlackSettingsTheme = s.useRedBlackSettingsTheme;
    const isInitialNativeHydration = !wasSyncedFromNative && s.syncedFromNative;
    wasSyncedFromNative = s.syncedFromNative;

    if (s.reduceMotion) {
      lastEffectiveTheme = nextEffectiveTheme;
      lastRedBlackSettingsTheme = nextRedBlackSettingsTheme;
      clearTransitionClass();
      return;
    }

    if (isInitialNativeHydration) {
      lastEffectiveTheme = nextEffectiveTheme;
      lastRedBlackSettingsTheme = nextRedBlackSettingsTheme;
      return;
    }

    if (
      nextEffectiveTheme !== lastEffectiveTheme ||
      nextRedBlackSettingsTheme !== lastRedBlackSettingsTheme
    ) {
      lastEffectiveTheme = nextEffectiveTheme;
      lastRedBlackSettingsTheme = nextRedBlackSettingsTheme;
      if (transitionTimer !== null) {
        clearTimeout(transitionTimer);
      }
      root.classList.add(THEME_TRANSITION_CLASS);
      transitionTimer = setTimeout(() => {
        transitionTimer = null;
        root.classList.remove(THEME_TRANSITION_CLASS);
      }, THEME_TRANSITION_HOLD_MS);
    }
  };

  applyStaticPrefs(initialState);
  const unsubscribeStore = useAppearanceStore.subscribe(handleStateChange);

  let cleanupMediaQuery: (() => void) | null = null;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    if (mql) {
      const onMediaChange = () => {
        void useAppearanceStore.getState().syncSystemAppearance();
      };
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", onMediaChange);
        cleanupMediaQuery = () => mql.removeEventListener("change", onMediaChange);
      } else if (typeof mql.addListener === "function") {
        mql.addListener(onMediaChange);
        cleanupMediaQuery = () => mql.removeListener(onMediaChange);
      }
    }
  }

  return () => {
    unsubscribeStore();
    cleanupMediaQuery?.();
    clearTransitionClass();
  };
}

if (typeof document !== "undefined") {
  attachRootAppearanceSync();
}
