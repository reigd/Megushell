import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.hoisted(() => {
  if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

import { useAppearanceStore } from "../design/appearanceStore";
import { MenuBarStrip } from "../menubar/MenuBarStrip";
import { buildMenuBarMenus } from "../menubar/menuGeometry";
import { getNativeBridge, resetNativeBridgeForTest } from "../shared/ipc/bridge";
import { CustomizationPane } from "./CustomizationPane";
import { SettingsShellView } from "./SettingsWindowApp";

describe("CustomizationPane & Settings tab", () => {
  beforeEach(() => {
    resetNativeBridgeForTest();
    useAppearanceStore.setState({
      showMenuBarBackground: false,
      useCustomMenuBarLogo: false,
      reduceMotion: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders 'Фон верхней панели' with Apple logo on left, GGShell logo on right, and toggles showMenuBarBackground", async () => {
    render(<CustomizationPane />);

    expect(screen.getByText("Фон верхней панели")).toBeTruthy();
    const sw = screen.getByTestId("customization-menubar-bg-switch");
    const appleLogo = screen.getByTestId("menubar-bg-apple-logo");
    const appLogo = screen.getByTestId("menubar-bg-app-logo");

    expect(sw.getAttribute("aria-label")).toBe("Фон верхней панели");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(appleLogo.className).toContain("is-active");
    expect(appLogo.className).not.toContain("is-active");

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("true");
      expect(appleLogo.className).not.toContain("is-active");
      expect(appLogo.className).toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.showMenuBarBackground).toBe(true);
    });

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("false");
      expect(appleLogo.className).toContain("is-active");
      expect(appLogo.className).not.toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.showMenuBarBackground).toBe(false);
    });
  });

  it("exposes 'Кастомизация' tab in SettingsShellView navigation", () => {
    const onPaneChange = vi.fn();
    render(<SettingsShellView pane="appearance" onPaneChange={onPaneChange} />);

    const tab = screen.getByRole("button", { name: "Кастомизация" });
    expect(tab).toBeTruthy();
    fireEvent.click(tab);
    expect(onPaneChange).toHaveBeenCalledWith("customization");
  });

  it("renders 'Логотип верхней панели' with Apple on left, custom logo on right, and toggles useCustomMenuBarLogo", async () => {
    render(<CustomizationPane />);

    expect(screen.getByText("Логотип верхней панели")).toBeTruthy();
    const sw = screen.getByTestId("customization-menubar-logo-switch");
    const appleLogo = screen.getByTestId("menubar-logo-apple");
    const customLogo = screen.getByTestId("menubar-logo-custom");

    expect(sw.getAttribute("aria-label")).toBe("Логотип верхней панели");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(appleLogo.className).toContain("is-active");
    expect(customLogo.className).not.toContain("is-active");
    expect(appleLogo.querySelector('svg[data-logo-variant="apple"]')).toBeTruthy();
    expect(customLogo.querySelector('svg[data-logo-variant="custom"]')).toBeTruthy();

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("true");
      expect(appleLogo.className).not.toContain("is-active");
      expect(customLogo.className).toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.useCustomMenuBarLogo).toBe(true);
    });

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("false");
      expect(appleLogo.className).toContain("is-active");
      expect(customLogo.className).not.toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.useCustomMenuBarLogo).toBe(false);
    });
  });

  it("switches MenuBarStrip top-left emblem between Apple (default) and custom logo", () => {
    const baseSettings = useAppearanceStore.getState().toShellSettingsDto();
    const status = {
      hasBattery: true,
      onAcPower: true,
      isCharging: true,
      batteryPercent: 87,
      batterySecondsRemaining: 14700,
      networkKind: "wifi" as const,
      wifiSignal: 88,
      networkName: "Studio-5G",
      ipv4: "192.168.1.42",
      volumeLevel: 0.64,
      volumeMuted: false,
      audioDevices: [],
      username: "Alex",
      osPrefers24h: false,
    };
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status,
      themePreference: "light",
    });

    const { container, rerender } = render(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, useCustomMenuBarLogo: false }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
        onTriggerHover={vi.fn()}
      />,
    );

    expect(
      container.querySelector('[data-trigger-key="apple"] svg[data-logo-variant="apple"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-trigger-key="apple"] svg[data-logo-variant="custom"]'),
    ).toBeNull();

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, useCustomMenuBarLogo: true }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
        onTriggerHover={vi.fn()}
      />,
    );

    expect(
      container.querySelector('[data-trigger-key="apple"] svg[data-logo-variant="custom"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-trigger-key="apple"] svg[data-logo-variant="apple"]'),
    ).toBeNull();
  });
});
