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
      showMenuBarHoverPill: false,
      collapseTrayIcons: false,
      useRedBlackSettingsTheme: true,
      reduceMotion: true,
      language: "en",
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders 'Menu bar background' in English by default with Apple logo on left, GGShell logo on right, and toggles showMenuBarBackground", async () => {
    render(<CustomizationPane />);

    expect(screen.getByText("Menu bar background")).toBeTruthy();
    const sw = screen.getByTestId("customization-menubar-bg-switch");
    const appleLogo = screen.getByTestId("menubar-bg-apple-logo");
    const appLogo = screen.getByTestId("menubar-bg-app-logo");

    expect(sw.getAttribute("aria-label")).toBe("Menu bar background");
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

  it("exposes 'Customization' tab in SettingsShellView navigation and translates when language changes", () => {
    const onPaneChange = vi.fn();
    const { rerender } = render(<SettingsShellView pane="appearance" onPaneChange={onPaneChange} />);

    const tab = screen.getByRole("button", { name: "Customization" });
    expect(tab).toBeTruthy();
    fireEvent.click(tab);
    expect(onPaneChange).toHaveBeenCalledWith("customization");

    useAppearanceStore.setState({ language: "ru" });
    rerender(<SettingsShellView pane="customization" onPaneChange={onPaneChange} />);
    expect(screen.getByRole("button", { name: "Кастомизация" })).toBeTruthy();
    expect(screen.getByText("Фон верхней панели")).toBeTruthy();

    useAppearanceStore.setState({ language: "uk" });
    rerender(<SettingsShellView pane="customization" onPaneChange={onPaneChange} />);
    expect(screen.getByText("Фон верхньої панелі")).toBeTruthy();
  });

  it("renders 'Menu bar logo' with Apple on left, custom logo on right, and toggles useCustomMenuBarLogo", async () => {
    render(<CustomizationPane />);

    expect(screen.getByText("Menu bar logo")).toBeTruthy();
    const sw = screen.getByTestId("customization-menubar-logo-switch");
    const appleLogo = screen.getByTestId("menubar-logo-apple");
    const customLogo = screen.getByTestId("menubar-logo-custom");

    expect(sw.getAttribute("aria-label")).toBe("Menu bar logo");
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

  it("renders 'Menu bar item highlight' with Apple on left, GGShell logo on right, persists showMenuBarHoverPill, and gates MenuBarStrip has-hover-pill class", async () => {
    render(<CustomizationPane />);

    expect(screen.getByText("Menu bar item highlight")).toBeTruthy();
    const sw = screen.getByTestId("customization-menubar-hover-pill-switch");
    const appleLogo = screen.getByTestId("menubar-hover-pill-apple-logo");
    const appLogo = screen.getByTestId("menubar-hover-pill-app-logo");

    expect(sw.getAttribute("aria-label")).toBe("Menu bar item highlight");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(appleLogo.className).toContain("is-active");
    expect(appLogo.className).not.toContain("is-active");

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("true");
      expect(appleLogo.className).not.toContain("is-active");
      expect(appLogo.className).toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.showMenuBarHoverPill).toBe(true);
    });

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
        settings={{ ...baseSettings, showMenuBarHoverPill: false }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
        onTriggerHover={vi.fn()}
      />,
    );

    expect(container.querySelector('[role="menubar"]')?.className).not.toContain("has-hover-pill");

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, showMenuBarHoverPill: true }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
        onTriggerHover={vi.fn()}
      />,
    );

    expect(container.querySelector('[role="menubar"]')?.className).toContain("has-hover-pill");
  });

  it("renders 'System tray drawer' with Apple on left, GGShell logo on right, persists collapseTrayIcons, and switches MenuBarStrip between inline tray icons and Apple-style tray drawer button", async () => {
    render(<CustomizationPane />);

    expect(screen.getByText("System tray drawer")).toBeTruthy();
    const sw = screen.getByTestId("customization-menubar-tray-drawer-switch");
    const appleLogo = screen.getByTestId("menubar-tray-drawer-apple-logo");
    const appLogo = screen.getByTestId("menubar-tray-drawer-app-logo");

    expect(sw.getAttribute("aria-label")).toBe("System tray drawer");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(appleLogo.className).toContain("is-active");
    expect(appLogo.className).not.toContain("is-active");

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("true");
      expect(appleLogo.className).not.toContain("is-active");
      expect(appLogo.className).toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.collapseTrayIcons).toBe(true);
    });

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
      inputSourceCode: "RU",
    };
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status,
      themePreference: "light",
    });
    const trayIcons = [
      {
        id: "tray:discord",
        ownerHwnd: 101,
        uid: 1,
        pid: 5001,
        tooltip: "Discord",
        appName: "Discord",
        exePath: "C:\\Apps\\Discord.exe",
        iconDataUrl: "data:image/png;base64,AAAA",
      },
    ];

    const { container, rerender } = render(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, showTrayIcons: true, collapseTrayIcons: false }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={trayIcons}
        onTriggerClick={vi.fn()}
      />,
    );

    expect(container.querySelector(".gg-mb-tray-group")).toBeTruthy();
    expect(container.querySelector('[data-trigger-key="tray-drawer"]')).toBeNull();

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, showTrayIcons: true, collapseTrayIcons: true }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={trayIcons}
        onTriggerClick={vi.fn()}
      />,
    );

    expect(container.querySelector(".gg-mb-tray-group")).toBeNull();
    const drawerBtn = container.querySelector('[data-trigger-key="tray-drawer"]') as HTMLElement;
    const inputBtn = container.querySelector('[data-trigger-key="input-source"]') as HTMLElement;
    expect(drawerBtn).toBeTruthy();
    expect(drawerBtn.nextElementSibling).toBe(inputBtn);
  });

  it("defaults 'Red-on-black settings theme' to ON (GGShell logo on right, Apple on left), toggles SettingsShellView theme class, persists, and translates RU/UK", async () => {
    const onPaneChange = vi.fn();
    const { container, rerender } = render(
      <SettingsShellView pane="customization" onPaneChange={onPaneChange} />,
    );

    expect(screen.getByText("Red-on-black settings theme")).toBeTruthy();
    const sw = screen.getByTestId("customization-settings-theme-switch");
    const appleLogo = screen.getByTestId("settings-theme-apple-logo");
    const appLogo = screen.getByTestId("settings-theme-app-logo");
    const win = container.querySelector(".gg-settings-window") as HTMLElement;

    expect(sw.getAttribute("aria-label")).toBe("Red-on-black settings theme");
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(appleLogo.className).not.toContain("is-active");
    expect(appLogo.className).toContain("is-active");
    expect(win.className).toContain("gg-settings-red-black");
    expect(win.getAttribute("data-settings-theme")).toBe("red-black");

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("false");
      expect(appleLogo.className).toContain("is-active");
      expect(appLogo.className).not.toContain("is-active");
      expect(win.className).not.toContain("gg-settings-red-black");
      expect(win.getAttribute("data-settings-theme")).toBe("classic");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.useRedBlackSettingsTheme).toBe(false);
    });

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("true");
      expect(appleLogo.className).not.toContain("is-active");
      expect(appLogo.className).toContain("is-active");
      expect(win.className).toContain("gg-settings-red-black");
      expect(win.getAttribute("data-settings-theme")).toBe("red-black");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.useRedBlackSettingsTheme).toBe(true);
    });

    useAppearanceStore.setState({ language: "ru" });
    rerender(<SettingsShellView pane="customization" onPaneChange={onPaneChange} />);
    expect(screen.getByText("Красно-чёрная тема настроек")).toBeTruthy();

    useAppearanceStore.setState({ language: "uk" });
    rerender(<SettingsShellView pane="customization" onPaneChange={onPaneChange} />);
    expect(screen.getByText("Червоно-чорна тема налаштувань")).toBeTruthy();
  });
});
