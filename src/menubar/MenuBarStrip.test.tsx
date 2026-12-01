import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAppearanceStore } from "../design/appearanceStore";
import { createMockNativeBridge } from "../shared/ipc/mockNative";
import { MenuBarStrip } from "./MenuBarStrip";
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
});
