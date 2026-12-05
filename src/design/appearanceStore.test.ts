import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachRootAppearanceSync, useAppearanceStore } from "./appearanceStore";
import { MOTION_TIMINGS } from "./motion.tokens";

describe("appearanceStore root theme transition sync", () => {
  const originalMatchMedia = window.matchMedia;
  let cleanupSync: (() => void) | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    useAppearanceStore.setState({
      themePreference: "auto",
      systemDarkMode: false,
      useRedBlackSettingsTheme: true,
      reduceMotion: false,
      syncedFromNative: false,
    });
    vi.runOnlyPendingTimers();
    document.documentElement.classList.remove("gg-theme-transitioning", "gg-reduced-motion");
  });

  afterEach(() => {
    cleanupSync?.();
    cleanupSync = null;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
    useAppearanceStore.setState({
      themePreference: "auto",
      systemDarkMode: false,
      useRedBlackSettingsTheme: true,
      reduceMotion: false,
      syncedFromNative: false,
    });
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    document.documentElement.classList.remove("gg-theme-transitioning", "gg-reduced-motion");
  });

  it("skips gg-theme-transitioning on initial native hydration", () => {
    cleanupSync = attachRootAppearanceSync();

    useAppearanceStore.setState({
      themePreference: "dark",
      systemDarkMode: true,
      syncedFromNative: true,
    });

    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(false);
  });

  it("adds gg-theme-transitioning on subsequent theme switches and removes it after hold duration", () => {
    useAppearanceStore.setState({
      themePreference: "light",
      systemDarkMode: false,
      syncedFromNative: true,
    });
    cleanupSync = attachRootAppearanceSync();

    useAppearanceStore.getState().setThemePreference("dark");
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(true);

    const holdMs = Math.round(MOTION_TIMINGS.themeSwitch.durationSec * 1000) + 60;
    vi.advanceTimersByTime(holdMs - 20);
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(true);

    vi.advanceTimersByTime(20);
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(false);
  });

  it("does not add gg-theme-transitioning when reduceMotion is enabled", () => {
    useAppearanceStore.setState({
      themePreference: "light",
      systemDarkMode: false,
      reduceMotion: true,
      syncedFromNative: true,
    });
    cleanupSync = attachRootAppearanceSync();

    useAppearanceStore.getState().setThemePreference("dark");
    expect(document.documentElement.classList.contains("gg-reduced-motion")).toBe(true);
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(false);
  });

  it("immediately clears gg-theme-transitioning if reduceMotion is enabled mid-transition", () => {
    useAppearanceStore.setState({
      themePreference: "light",
      systemDarkMode: false,
      reduceMotion: false,
      syncedFromNative: true,
    });
    cleanupSync = attachRootAppearanceSync();

    useAppearanceStore.getState().setThemePreference("dark");
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(true);

    useAppearanceStore.getState().setReduceMotion(true);
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(false);
  });

  it("syncs OS appearance immediately when prefers-color-scheme media query changes", () => {
    const captured: { listener: (() => void) | null } = { listener: null };
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: (_event: string, cb: () => void) => {
          captured.listener = cb;
        },
        removeEventListener: () => {
          captured.listener = null;
        },
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    const syncSpy = vi
      .spyOn(useAppearanceStore.getState(), "syncSystemAppearance")
      .mockResolvedValue();

    cleanupSync = attachRootAppearanceSync();
    expect(captured.listener).not.toBeNull();

    captured.listener?.();
    expect(syncSpy).toHaveBeenCalledTimes(1);

    syncSpy.mockRestore();
  });

  it("triggers gg-theme-transitioning when toggling useRedBlackSettingsTheme unless reduceMotion is enabled", () => {
    useAppearanceStore.setState({
      themePreference: "light",
      systemDarkMode: false,
      useRedBlackSettingsTheme: true,
      reduceMotion: false,
      syncedFromNative: true,
    });
    cleanupSync = attachRootAppearanceSync();

    useAppearanceStore.getState().setUseRedBlackSettingsTheme(false);
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(true);

    const holdMs = Math.round(MOTION_TIMINGS.themeSwitch.durationSec * 1000) + 60;
    vi.advanceTimersByTime(holdMs);
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(false);

    useAppearanceStore.getState().setReduceMotion(true);
    useAppearanceStore.getState().setUseRedBlackSettingsTheme(true);
    expect(document.documentElement.classList.contains("gg-theme-transitioning")).toBe(false);
  });
});
