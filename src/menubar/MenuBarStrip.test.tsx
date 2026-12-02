import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAppearanceStore } from "../design/appearanceStore";
import * as bridgeModule from "../shared/ipc/bridge";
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

  it("keeps MenuBar visible with static desktop wallpaper and click-through passthrough during games until Ctrl+]", async () => {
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
    expect(strip.className).not.toContain("is-autohidden");
    expect(container.querySelector(".gg-mb-static-wallpaper")).toBeTruthy();

    // Live DXGI blur stays disabled while game is fullscreen
    const blurEnabledCalls = syncBlurSpy.mock.calls.filter(([, spec]) => Boolean(spec?.enabled));
    expect(blurEnabledCalls).toHaveLength(0);

    // Click-through is empty [] during game so cursor never touches MenuBar
    expect(setClickThroughSpy).toHaveBeenLastCalledWith("menubar-0", []);

    // Pressing Ctrl+] turns gameOverlayReveal=true -> MenuBar becomes interactive
    await act(async () => {
      for (const fn of overlayListeners) fn(true);
      await new Promise((r) => setTimeout(r, 20));
    });
    const lastInteractiveCall = setClickThroughSpy.mock.calls[setClickThroughSpy.mock.calls.length - 1];
    expect(lastInteractiveCall?.[0]).toBe("menubar-0");
    expect(lastInteractiveCall?.[1]?.length).toBeGreaterThan(0);

    // Pressing Ctrl+] again restores passthrough [] while MenuBar remains visible
    await act(async () => {
      for (const fn of overlayListeners) fn(false);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(setClickThroughSpy).toHaveBeenLastCalledWith("menubar-0", []);

    spyBridge.mockRestore();
  });
});
