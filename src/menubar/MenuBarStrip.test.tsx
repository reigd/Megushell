import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAppearanceStore } from "../design/appearanceStore";
import * as bridgeModule from "../shared/ipc/bridge";
import { installGlobalContextMenuBlocker } from "../shared/contextMenuBlocker";
import { createMockNativeBridge } from "../shared/ipc/mockNative";
import { MenuBarStrip } from "./MenuBarStrip";
import { MenuBarWindowApp } from "./MenuBarWindowApp";
import { buildMenuBarMenus } from "./menuGeometry";

describe("MenuBarStrip Show Desktop corner", () => {
  afterEach(() => {
    cleanup();
  });

  function renderStrip(overrides?: {
    onShowDesktop?: () => void;
    onTriggerClick?: () => void;
  }) {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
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

    return render(
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        onTriggerClick={overrides?.onTriggerClick ?? vi.fn()}
        onTriggerHover={vi.fn()}
        onShowDesktop={overrides?.onShowDesktop}
      />,
    );
  }

  it("renders the Show Desktop corner before the Apple menu button inside .gg-mb-left", () => {
    const { container } = renderStrip();
    const leftGroup = container.querySelector(".gg-mb-left");
    expect(leftGroup).toBeTruthy();

    const corner = leftGroup?.querySelector('[data-action="show-desktop"]');
    const appleBtn = leftGroup?.querySelector('[data-trigger-key="apple"]');
    expect(corner).toBeTruthy();
    expect(appleBtn).toBeTruthy();
    expect(leftGroup?.firstElementChild).toBe(corner);
  });

  it("invokes onShowDesktop only on left mouseDown without opening the Apple menu", () => {
    const onShowDesktop = vi.fn();
    const onTriggerClick = vi.fn();
    const { container } = renderStrip({ onShowDesktop, onTriggerClick });

    const corner = container.querySelector('[data-action="show-desktop"]') as HTMLButtonElement;
    expect(corner).toBeTruthy();

    fireEvent.mouseDown(corner, { button: 2 });
    expect(onShowDesktop).not.toHaveBeenCalled();

    fireEvent.mouseDown(corner, { button: 0 });
    expect(onShowDesktop).toHaveBeenCalledTimes(1);
    expect(onTriggerClick).not.toHaveBeenCalled();
  });

  it("renders right-side status items in macOS 27 order with Input Source badge and Control Center pinned before Clock", () => {
    const { container } = renderStrip();
    const rightGroup = container.querySelector(".gg-mb-right");
    expect(rightGroup).toBeTruthy();
    const keys = Array.from(rightGroup?.querySelectorAll("[data-trigger-key]") ?? []).map((el) =>
      el.getAttribute("data-trigger-key")
    );
    expect(keys).toEqual([
      "input-source",
      "sound",
      "battery",
      "network",
      "spotlight",
      "control-center",
      "calendar",
    ]);
    expect(rightGroup?.querySelector(".gg-mb-input-badge")?.textContent).toBe("EN");
  });

  it("triggers quick volume step on mouse wheel over Sound icon", () => {
    const onQuickVolumeStep = vi.fn();
    const settings = useAppearanceStore.getState().toShellSettingsDto();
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
      inputSourceCode: "EN",
    };
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status,
      themePreference: "light",
    });

    const { container } = render(
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
        onTriggerHover={vi.fn()}
        onQuickVolumeStep={onQuickVolumeStep}
      />
    );
    const soundBtn = container.querySelector('[data-trigger-key="sound"]') as HTMLButtonElement;
    expect(soundBtn).toBeTruthy();
    fireEvent.wheel(soundBtn, { deltaY: -100 });
    expect(onQuickVolumeStep).toHaveBeenCalledWith(0.05);
    fireEvent.wheel(soundBtn, { deltaY: 100 });
    expect(onQuickVolumeStep).toHaveBeenCalledWith(-0.05);
  });

  it("reorders movable status items on Alt+drag and supports native overflow on narrow bars", () => {
    const onReorderStatusItems = vi.fn();
    const settings = useAppearanceStore.getState().toShellSettingsDto();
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
      inputSourceCode: "EN",
    };
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status,
      themePreference: "light",
    });

    const { container } = render(
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
        onTriggerHover={vi.fn()}
        onReorderStatusItems={onReorderStatusItems}
      />
    );

    const soundBtn = container.querySelector('[data-trigger-key="sound"]') as HTMLButtonElement;
    fireEvent.pointerDown(soundBtn, { button: 0, altKey: true, clientX: 200 });
    fireEvent.pointerMove(window, { clientX: 232 });
    fireEvent.pointerUp(window);
    expect(onReorderStatusItems).toHaveBeenCalledTimes(1);
    const nextOrder = onReorderStatusItems.mock.calls[0]?.[0] as string[];
    expect(nextOrder.indexOf("sound")).toBeGreaterThan(nextOrder.indexOf("battery"));
  });

  it("toggles minimizing and restoring all visible mock windows via show-desktop", async () => {
    const bridge = createMockNativeBridge();
    const initial = await bridge.enumerateWindows(false);
    expect(initial.some((w) => !w.isMinimized)).toBe(true);

    await bridge.openSystemAction("show-desktop");
    const minimized = await bridge.enumerateWindows(false);
    expect(minimized.every((w) => w.isMinimized)).toBe(true);
    expect(minimized.every((w) => !w.isForeground)).toBe(true);

    await bridge.openSystemAction("show-desktop");
    const restored = await bridge.enumerateWindows(false);
    expect(restored.some((w) => !w.isMinimized)).toBe(true);
    expect(restored.some((w) => w.isForeground)).toBe(true);
  });

  it("triggers click only on LMB and never switches popovers on mouse hover", () => {
    const onTriggerClick = vi.fn();
    const onTriggerHover = vi.fn();
    const settings = useAppearanceStore.getState().toShellSettingsDto();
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
      inputSourceCode: "EN",
    };
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status,
      themePreference: "light",
    });

    const { container } = render(
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger="control-center"
        onTriggerClick={onTriggerClick}
        onTriggerHover={onTriggerHover}
      />
    );

    const ccBtn = container.querySelector('[data-trigger-key="control-center"]') as HTMLButtonElement;
    const calBtn = container.querySelector('[data-trigger-key="calendar"]') as HTMLButtonElement;
    expect(ccBtn).toBeTruthy();
    expect(calBtn).toBeTruthy();

    fireEvent.mouseEnter(calBtn);
    expect(onTriggerHover).not.toHaveBeenCalled();

    fireEvent.mouseDown(calBtn, { button: 2 });
    expect(onTriggerClick).not.toHaveBeenCalled();

    fireEvent.mouseDown(ccBtn, { button: 0 });
    expect(onTriggerClick).toHaveBeenCalledWith("control-center", ccBtn);

    fireEvent.mouseDown(calBtn, { button: 0 });
    expect(onTriggerClick).toHaveBeenCalledWith("calendar", calBtn);
  });

  it("renders static desktop wallpaper strip and frosted tint layer only when staticWallpaperUrl is provided", () => {
    const settings = {
      ...useAppearanceStore.getState().toShellSettingsDto(),
      showMenuBarBackground: true,
      reduceTransparency: false,
    };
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
      inputSourceCode: "EN",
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
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        staticWallpaperUrl="data:image/png;base64,ZmFrZQ=="
        monitorHeightLogical={1080}
        onTriggerClick={vi.fn()}
      />
    );

    const wp = container.querySelector(".gg-mb-static-wallpaper") as HTMLElement;
    const tint = container.querySelector(".gg-mb-static-tint") as HTMLElement;
    expect(wp).toBeTruthy();
    expect(tint).toBeTruthy();
    expect(wp.style.backgroundImage).toContain("ZmFrZQ==");
    expect(wp.style.backgroundSize).toContain("1080px");

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 10, 30, 9, 41)}
        activeTrigger={null}
        staticWallpaperUrl={null}
        onTriggerClick={vi.fn()}
      />
    );

    expect(container.querySelector(".gg-mb-static-wallpaper")).toBeNull();
    expect(container.querySelector(".gg-mb-static-tint")).toBeNull();
  });

  it("hides MenuBar with click-through passthrough during fullscreen games even in never mode and smoothly reveals it on Ctrl+]", async () => {
    const baseBridge = createMockNativeBridge();
    const initialSettings = {
      ...(await baseBridge.getShellSettings()),
      menuBarAutohide: "never" as const,
      showMenuBarBackground: true,
      reduceTransparency: false,
    };
    const overlayListeners = new Set<(active: boolean) => void>();
    const setClickThroughSpy = vi.fn().mockResolvedValue(undefined);
    const syncBlurSpy = vi.fn().mockResolvedValue(undefined);
    const ensureMenuBarWindowsSpy = vi.fn().mockResolvedValue([0]);

    const mockBridge = {
      ...baseBridge,
      isNative: true,
      getShellSettings: vi.fn().mockResolvedValue(initialSettings),
      getMonitors: vi.fn().mockResolvedValue([
        {
          index: 0,
          devicePath: "\\\\.\\DISPLAY1",
          left: 0,
          top: 0,
          right: 1920,
          bottom: 1080,
          workLeft: 0,
          workTop: 0,
          workRight: 1920,
          workBottom: 1032,
          dpiX: 96,
          dpiY: 96,
          isPrimary: true,
          wallpaperPosition: 0,
          bgColorRgb: 0,
        },
      ]),
      getFullscreenState: vi.fn().mockResolvedValue({
        isFullscreen: true,
        isMaximized: false,
        isD3dExclusive: false,
        qunsCode: 5,
        foregroundHwnd: 7777,
      }),
      setWindowClickThroughRects: setClickThroughSpy,
      syncWindowBackdropBlur: syncBlurSpy,
      ensureMenuBarOverlayWindows: ensureMenuBarWindowsSpy,
      setMenuBarAppBar: vi.fn().mockResolvedValue([]),
      getGameDockOverlayState: vi.fn().mockResolvedValue(false),
      onGameDockOverlayChanged: vi.fn().mockImplementation(async (cb: (active: boolean) => void) => {
        overlayListeners.add(cb);
        return () => overlayListeners.delete(cb);
      }),
    };
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    const { container } = render(<MenuBarWindowApp />);
    const flushAsync = async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    };
    await flushAsync();
    await flushAsync();

    const strip = container.querySelector(".gg-mb-strip") as HTMLElement;
    expect(strip).toBeTruthy();
    expect(strip.className).toContain("is-autohidden");
    expect(container.querySelector(".gg-mb-static-wallpaper")).toBeTruthy();

    // Live DXGI blur stays disabled while game is fullscreen
    const blurEnabledCalls = syncBlurSpy.mock.calls.filter(([, spec]) => Boolean(spec?.enabled));
    expect(blurEnabledCalls).toHaveLength(0);

    // Click-through is empty [] during game so cursor never touches MenuBar
    expect(setClickThroughSpy).toHaveBeenLastCalledWith("menubar-0", []);

    // Pressing Ctrl+] turns gameOverlayReveal=true -> MenuBar slides into view and becomes interactive
    await act(async () => {
      for (const fn of overlayListeners) fn(true);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(strip.className).not.toContain("is-autohidden");
    expect(ensureMenuBarWindowsSpy).toHaveBeenCalledWith(true, 24);
    const lastInteractiveCall = setClickThroughSpy.mock.calls[setClickThroughSpy.mock.calls.length - 1];
    expect(lastInteractiveCall?.[0]).toBe("menubar-0");
    expect(lastInteractiveCall?.[1]?.length).toBeGreaterThan(0);

    // Pressing Ctrl+] again slides MenuBar back out and restores passthrough []
    await act(async () => {
      for (const fn of overlayListeners) fn(false);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(strip.className).toContain("is-autohidden");
    expect(setClickThroughSpy).toHaveBeenLastCalledWith("menubar-0", []);

    spyBridge.mockRestore();
  });

  it("hides MenuBar in D3D exclusive games and reveals it interactively when Ctrl+] triggers", async () => {
    const baseBridge = createMockNativeBridge();
    const initialSettings = {
      ...(await baseBridge.getShellSettings()),
      menuBarAutohide: "never" as const,
      showMenuBarBackground: true,
      reduceTransparency: false,
    };
    const overlayListeners = new Set<(active: boolean) => void>();
    const setClickThroughSpy = vi.fn().mockResolvedValue(undefined);
    const syncBlurSpy = vi.fn().mockResolvedValue(undefined);
    const ensureMenuBarWindowsSpy = vi.fn().mockResolvedValue([0]);

    const mockBridge = {
      ...baseBridge,
      isNative: true,
      getShellSettings: vi.fn().mockResolvedValue(initialSettings),
      getMonitors: vi.fn().mockResolvedValue([
        {
          index: 0,
          devicePath: "\\\\.\\DISPLAY1",
          left: 0,
          top: 0,
          right: 1920,
          bottom: 1080,
          workLeft: 0,
          workTop: 0,
          workRight: 1920,
          workBottom: 1032,
          dpiX: 96,
          dpiY: 96,
          isPrimary: true,
          wallpaperPosition: 0,
          bgColorRgb: 0,
        },
      ]),
      getFullscreenState: vi.fn().mockResolvedValue({
        isFullscreen: true,
        isMaximized: false,
        isD3dExclusive: true,
        qunsCode: 3,
        foregroundHwnd: 8888,
      }),
      setWindowClickThroughRects: setClickThroughSpy,
      syncWindowBackdropBlur: syncBlurSpy,
      ensureMenuBarOverlayWindows: ensureMenuBarWindowsSpy,
      setMenuBarAppBar: vi.fn().mockResolvedValue([]),
      getGameDockOverlayState: vi.fn().mockResolvedValue(false),
      onGameDockOverlayChanged: vi.fn().mockImplementation(async (cb: (active: boolean) => void) => {
        overlayListeners.add(cb);
        return () => overlayListeners.delete(cb);
      }),
    };
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    const { container } = render(<MenuBarWindowApp />);
    const flushAsync = async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    };
    await flushAsync();
    await flushAsync();

    const strip = container.querySelector(".gg-mb-strip") as HTMLElement;
    expect(strip).toBeTruthy();
    expect(strip.className).toContain("is-autohidden");
    expect(setClickThroughSpy).toHaveBeenLastCalledWith("menubar-0", []);

    await act(async () => {
      for (const fn of overlayListeners) fn(true);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(strip.className).not.toContain("is-autohidden");
    const lastInteractiveCall = setClickThroughSpy.mock.calls[setClickThroughSpy.mock.calls.length - 1];
    expect(lastInteractiveCall?.[0]).toBe("menubar-0");
    expect(lastInteractiveCall?.[1]?.length).toBeGreaterThan(0);

    await act(async () => {
      for (const fn of overlayListeners) fn(false);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(strip.className).toContain("is-autohidden");
    expect(setClickThroughSpy).toHaveBeenLastCalledWith("menubar-0", []);

    spyBridge.mockRestore();
  });

  it("renders Windows tray icons immediately to the left of input-source and respects showTrayIcons", () => {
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
      {
        id: "tray:steam",
        ownerHwnd: 102,
        uid: 2,
        pid: 5002,
        tooltip: "Steam",
        appName: "Steam",
        exePath: "C:\\Apps\\Steam.exe",
        iconDataUrl: null,
      },
    ];

    const { container, rerender } = render(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, showTrayIcons: true }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={trayIcons}
        onTriggerClick={vi.fn()}
      />
    );

    const rightGroup = container.querySelector(".gg-mb-right") as HTMLElement;
    expect(rightGroup).toBeTruthy();
    const trayGroup = rightGroup.querySelector(".gg-mb-tray-group") as HTMLElement;
    const inputSourceBtn = rightGroup.querySelector('[data-trigger-key="input-source"]') as HTMLElement;
    expect(trayGroup).toBeTruthy();
    expect(inputSourceBtn).toBeTruthy();
    expect(trayGroup.nextElementSibling).toBe(inputSourceBtn);
    expect(trayGroup.querySelectorAll("[data-tray-icon-id]")).toHaveLength(2);
    expect(trayGroup.querySelector('[data-tray-icon-id="tray:discord"] img')).toBeTruthy();
    expect(trayGroup.querySelector('[data-tray-icon-id="tray:steam"] .gg-mb-tray-fallback')?.textContent).toBe("S");

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, showTrayIcons: false }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={trayIcons}
        onTriggerClick={vi.fn()}
      />
    );
    expect(container.querySelector(".gg-mb-tray-group")).toBeNull();
  });

  it("dispatches left, double-left, right, and middle tray clicks on mouseUp and prevents contextmenu", () => {
    const onTrayIconInteract = vi.fn();
    const settings = { ...useAppearanceStore.getState().toShellSettingsDto(), showTrayIcons: true };
    const status = {
      hasBattery: false,
      onAcPower: true,
      isCharging: false,
      batteryPercent: 100,
      batterySecondsRemaining: null,
      networkKind: "wifi" as const,
      wifiSignal: 90,
      networkName: "Wi-Fi",
      ipv4: "10.0.0.2",
      volumeLevel: 0.5,
      volumeMuted: false,
      audioDevices: [],
      username: "Alex",
      osPrefers24h: true,
      inputSourceCode: "RU",
    };
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status,
      themePreference: "light",
    });
    const icon = {
      id: "tray:tg",
      ownerHwnd: 202,
      uid: 7,
      pid: 6001,
      tooltip: "Telegram",
      appName: "Telegram",
      exePath: "C:\\Apps\\Telegram.exe",
      iconDataUrl: "data:image/png;base64,BBBB",
    };

    const { container } = render(
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.5}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={[icon]}
        onTriggerClick={vi.fn()}
        onTrayIconInteract={onTrayIconInteract}
      />
    );

    const btn = container.querySelector('[data-tray-icon-id="tray:tg"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();

    fireEvent.mouseDown(btn, { button: 2 });
    expect(onTrayIconInteract).not.toHaveBeenCalled();

    fireEvent.mouseUp(btn, { button: 0, detail: 1, clientX: 410, clientY: 12 });
    fireEvent.mouseUp(btn, { button: 0, detail: 2, clientX: 410, clientY: 12 });
    fireEvent.mouseUp(btn, { button: 2, clientX: 412, clientY: 14 });
    fireEvent.mouseUp(btn, { button: 1, clientX: 412, clientY: 14 });

    expect(onTrayIconInteract.mock.calls.map((c) => c[1])).toEqual([
      "left",
      "double-left",
      "right",
      "middle",
    ]);

    const ctxEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    btn.dispatchEvent(ctxEv);
    expect(ctxEv.defaultPrevented).toBe(true);
  });

  it("blocks browser default contextmenu globally while letting custom handlers run", () => {
    const cleanupBlocker = installGlobalContextMenuBlocker();
    try {
      const { container } = renderStrip();
      const strip = container.querySelector(".gg-mb-strip") as HTMLElement;
      expect(strip).toBeTruthy();

      const stripEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      strip.dispatchEvent(stripEv);
      expect(stripEv.defaultPrevented).toBe(true);

      const child = document.createElement("button");
      const customHandler = vi.fn();
      child.addEventListener("contextmenu", customHandler);
      strip.appendChild(child);

      const childEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      child.dispatchEvent(childEv);
      expect(childEv.defaultPrevented).toBe(true);
      expect(customHandler).toHaveBeenCalledTimes(1);
    } finally {
      cleanupBlocker();
    }
  });

  it("folds excess tray icons into the overflow trigger on narrow strips", () => {
    const origRo = globalThis.ResizeObserver;
    let roCallback: ResizeObserverCallback | null = null;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      const onTriggerClick = vi.fn();
      const settings = { ...useAppearanceStore.getState().toShellSettingsDto(), showTrayIcons: true };
      const status = {
        hasBattery: false,
        onAcPower: true,
        isCharging: false,
        batteryPercent: 100,
        batterySecondsRemaining: null,
        networkKind: "wifi" as const,
        wifiSignal: 90,
        networkName: "Wi-Fi",
        ipv4: "10.0.0.2",
        volumeLevel: 0.5,
        volumeMuted: false,
        audioDevices: [],
        username: "Alex",
        osPrefers24h: true,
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
          id: "tray:one",
          ownerHwnd: 301,
          uid: 1,
          pid: 7001,
          tooltip: "One",
          appName: "One",
          exePath: "",
          iconDataUrl: null,
        },
        {
          id: "tray:two",
          ownerHwnd: 302,
          uid: 2,
          pid: 7002,
          tooltip: "Two",
          appName: "Two",
          exePath: "",
          iconDataUrl: null,
        },
        {
          id: "tray:three",
          ownerHwnd: 303,
          uid: 3,
          pid: 7003,
          tooltip: "Three",
          appName: "Three",
          exePath: "",
          iconDataUrl: null,
        },
      ];

      const { container } = render(
        <MenuBarStrip
          menus={menus}
          settings={settings}
          theme="light"
          wallpaperTopLuminance={0.5}
          status={status}
          now={new Date(2026, 11, 3, 2, 23)}
          activeTrigger={null}
          trayIcons={trayIcons}
          onTriggerClick={onTriggerClick}
        />
      );

      const strip = container.querySelector(".gg-mb-strip") as HTMLElement;
      const leftEl = container.querySelector(".gg-mb-left") as HTMLElement;
      const pinnedEl = container.querySelector(".gg-mb-pinned-right") as HTMLElement;
      Object.defineProperty(strip, "clientWidth", { configurable: true, value: 490 });
      Object.defineProperty(leftEl, "scrollWidth", { configurable: true, value: 180 });
      Object.defineProperty(pinnedEl, "scrollWidth", { configurable: true, value: 130 });

      act(() => {
        roCallback?.([], {} as ResizeObserver);
      });

      const overflowBtn = container.querySelector('[data-trigger-key="overflow"]') as HTMLButtonElement;
      expect(overflowBtn).toBeTruthy();

      fireEvent.mouseDown(overflowBtn, { button: 0 });
      expect(onTriggerClick).toHaveBeenCalledTimes(1);
      const foldedTray = onTriggerClick.mock.calls[0]?.[3] as Array<{ id: string }>;
      expect(Array.isArray(foldedTray)).toBe(true);
      expect(foldedTray.length).toBeGreaterThan(0);
    } finally {
      globalThis.ResizeObserver = origRo;
    }
  });

  it("collapses tray icons into a single Apple-styled tray-drawer button left of input-source when collapseTrayIcons is true", () => {
    const onTriggerClick = vi.fn();
    const settings = {
      ...useAppearanceStore.getState().toShellSettingsDto(),
      showTrayIcons: true,
      collapseTrayIcons: true,
    };
    const status = {
      hasBattery: false,
      onAcPower: true,
      isCharging: false,
      batteryPercent: 100,
      batterySecondsRemaining: null,
      networkKind: "wifi" as const,
      wifiSignal: 90,
      networkName: "Wi-Fi",
      ipv4: "10.0.0.2",
      volumeLevel: 0.5,
      volumeMuted: false,
      audioDevices: [],
      username: "Alex",
      osPrefers24h: true,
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
        ownerHwnd: 401,
        uid: 1,
        pid: 8001,
        tooltip: "Discord",
        appName: "Discord",
        exePath: "C:\\Apps\\Discord.exe",
        iconDataUrl: "data:image/png;base64,AAAA",
      },
    ];

    const { container } = render(
      <MenuBarStrip
        menus={menus}
        settings={settings}
        theme="light"
        wallpaperTopLuminance={0.5}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={trayIcons}
        onTriggerClick={onTriggerClick}
      />
    );

    expect(container.querySelector(".gg-mb-tray-group")).toBeNull();
    const drawerBtn = container.querySelector('[data-trigger-key="tray-drawer"]') as HTMLButtonElement;
    const inputBtn = container.querySelector('[data-trigger-key="input-source"]') as HTMLButtonElement;
    expect(drawerBtn).toBeTruthy();
    expect(drawerBtn.nextElementSibling).toBe(inputBtn);

    fireEvent.mouseDown(drawerBtn, { button: 0 });
    expect(onTriggerClick).toHaveBeenCalledWith("tray-drawer", drawerBtn);
  });

  it("adapts transparent Menu Bar ink to dark, white, and split left/right backgrounds", () => {
    const baseSettings = {
      ...useAppearanceStore.getState().toShellSettingsDto(),
      showMenuBarBackground: false,
      reduceTransparency: false,
    };
    const status = {
      hasBattery: true,
      onAcPower: true,
      isCharging: false,
      batteryPercent: 90,
      batterySecondsRemaining: null,
      networkKind: "wifi" as const,
      wifiSignal: 90,
      networkName: "Studio",
      ipv4: "10.0.0.2",
      volumeLevel: 0.6,
      volumeMuted: false,
      audioDevices: [],
      username: "Alex",
      osPrefers24h: true,
      inputSourceCode: "RU",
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
        settings={baseSettings}
        theme="light"
        wallpaperTopLuminance={0.08}
        leftLuminance={0.08}
        rightLuminance={0.08}
        status={status}
        now={new Date(2026, 11, 3, 3, 34)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
      />
    );

    const leftEl = container.querySelector(".gg-mb-left") as HTMLElement;
    const rightEl = container.querySelector(".gg-mb-right") as HTMLElement;
    expect(leftEl.getAttribute("data-ink-mode")).toBe("light-ink");
    expect(rightEl.getAttribute("data-ink-mode")).toBe("light-ink");

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={baseSettings}
        theme="dark"
        wallpaperTopLuminance={0.95}
        leftLuminance={0.95}
        rightLuminance={0.95}
        status={status}
        now={new Date(2026, 11, 3, 3, 34)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
      />
    );
    expect(leftEl.getAttribute("data-ink-mode")).toBe("dark-ink");
    expect(rightEl.getAttribute("data-ink-mode")).toBe("dark-ink");

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={baseSettings}
        theme="dark"
        wallpaperTopLuminance={0.5}
        leftLuminance={0.08}
        rightLuminance={0.95}
        status={status}
        now={new Date(2026, 11, 3, 3, 34)}
        activeTrigger={null}
        onTriggerClick={vi.fn()}
      />
    );
    expect(leftEl.getAttribute("data-ink-mode")).toBe("light-ink");
    expect(rightEl.getAttribute("data-ink-mode")).toBe("dark-ink");
  });

  it("updates transparent Menu Bar ink live on foreground/layout window events without re-blurring wallpaper", async () => {
    const baseBridge = createMockNativeBridge();
    const initialSettings = {
      ...(await baseBridge.getShellSettings()),
      showMenuBarBackground: false,
      reduceTransparency: false,
      menuBarAutohide: "never" as const,
    };
    const windowEventListeners = new Set<(ev: { kind: string; hwnd: number }) => void>();
    const captureBlurSpy = vi.fn().mockResolvedValue({
      monitorIndex: 0,
      width: 1280,
      height: 720,
      elapsedMs: 1,
      dataUrl: "",
    });
    let currentZones = { overall: 0.92, left: 0.92, right: 0.92 };
    const sampleZonesSpy = vi.fn().mockImplementation(async () => currentZones);

    const mockBridge = {
      ...baseBridge,
      isNative: true,
      getShellSettings: vi.fn().mockResolvedValue(initialSettings),
      getMonitors: vi.fn().mockResolvedValue([
        {
          index: 0,
          devicePath: "\\\\.\\DISPLAY1",
          left: 0,
          top: 0,
          right: 1920,
          bottom: 1080,
          workLeft: 0,
          workTop: 0,
          workRight: 1920,
          workBottom: 1032,
          dpiX: 96,
          dpiY: 96,
          isPrimary: true,
          wallpaperPosition: 0,
          bgColorRgb: 0,
        },
      ]),
      getFullscreenState: vi.fn().mockResolvedValue({
        isFullscreen: false,
        isMaximized: false,
        isD3dExclusive: false,
        qunsCode: 5,
        foregroundHwnd: 101,
      }),
      captureBlurredWallpaper: captureBlurSpy,
      sampleMonitorTopLuminanceZones: sampleZonesSpy,
      onWindowEvent: vi.fn().mockImplementation(async (cb: (ev: { kind: string; hwnd: number }) => void) => {
        windowEventListeners.add(cb);
        return () => windowEventListeners.delete(cb);
      }),
    };
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    try {
      const { container } = render(<MenuBarWindowApp />);
      const flushAsync = async (ms = 30) => {
        await act(async () => {
          await new Promise((r) => setTimeout(r, ms));
        });
      };
      await flushAsync();
      await flushAsync();

      const leftEl = container.querySelector(".gg-mb-left") as HTMLElement;
      const rightEl = container.querySelector(".gg-mb-right") as HTMLElement;
      expect(leftEl.getAttribute("data-ink-mode")).toBe("dark-ink");
      expect(rightEl.getAttribute("data-ink-mode")).toBe("dark-ink");
      const blurCallsAfterInit = captureBlurSpy.mock.calls.length;

      currentZones = { overall: 0.06, left: 0.06, right: 0.06 };
      await act(async () => {
        for (const fn of windowEventListeners) {
          fn({ kind: "foreground", hwnd: 202 });
        }
        await new Promise((r) => setTimeout(r, 120));
      });
      await flushAsync();

      expect(leftEl.getAttribute("data-ink-mode")).toBe("light-ink");
      expect(rightEl.getAttribute("data-ink-mode")).toBe("light-ink");
      expect(captureBlurSpy.mock.calls.length).toBe(blurCallsAfterInit);
    } finally {
      spyBridge.mockRestore();
    }
  });
});
