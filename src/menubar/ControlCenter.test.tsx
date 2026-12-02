import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

import { useAppearanceStore } from "../design/appearanceStore";
import type { SystemStatusSnapshot } from "../shared/ipc/types";
import { MacMenuPanel } from "./MacMenuPanel";
import { MenuBarStatusPopover } from "./MenuBarPopovers";
import { buildMenuBarMenus } from "./menuGeometry";

describe("ControlCenter floating Liquid Glass layout", () => {
  afterEach(() => {
    cleanup();
  });

  function sampleStatus(): SystemStatusSnapshot {
    return {
      hasBattery: true,
      onAcPower: true,
      isCharging: true,
      batteryPercent: 87,
      batterySecondsRemaining: 14700,
      networkKind: "wifi",
      wifiSignal: 88,
      networkName: "Studio-5G",
      ipv4: "192.168.1.42",
      volumeLevel: 0.64,
      volumeMuted: false,
      audioDevices: [
        {
          id: "dev-speakers",
          name: "Mac Studio Speakers",
          isDefault: true,
          isMuted: false,
          volume: 0.64,
        },
        {
          id: "dev-headphones",
          name: "Studio Headphones (USB-C)",
          isDefault: false,
          isMuted: false,
          volume: 0.48,
        },
      ],
      username: "Alex",
      osPrefers24h: false,
      inputSourceCode: "EN",
      inputSourceName: "English (US)",
      inputSources: [{ hkl: "0x04090409", code: "EN", name: "English (US)", isActive: true }],
      bluetoothAvailable: true,
      bluetoothEnabled: true,
      bluetoothDevices: [{ name: "AirPods Pro", connected: true, address: "AA:BB:CC:DD:EE:FF" }],
      brightnessSupported: true,
      brightnessPercent: 78,
      media: {
        active: true,
        playing: true,
        title: "Midnight in San Francisco",
        artist: "Golden Gate Quartet",
        app: "Music",
      },
      nearbyShareMode: 1,
    };
  }

  it("renders floating dock-grade Liquid Glass tiles without an outer backdrop container", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const { container } = render(
      <div className="gg-theme-dark">
        <MenuBarStatusPopover
          kind="control-center"
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={vi.fn()}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector(".gg-cc-floating-root")).toBeTruthy();
    expect(container.querySelector(".gg-glass-backdrop-host")).toBeNull();

    const tiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(tiles.length).toBe(12);
    tiles.forEach((tile) => {
      expect(tile.querySelector(".gg-glass--dock")).toBeTruthy();
    });
  });

  it("expands floating Sound Output tile on AirPlay button click and invokes interactive callbacks", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const onSelectAudioDevice = vi.fn();
    const onUpdateShellSettings = vi.fn();
    const onOpenMenuBarSettings = vi.fn();
    const onOpenSystemAction = vi.fn();

    const { container, getByRole, getByText } = render(
      <div className="gg-theme-dark">
        <MenuBarStatusPopover
          kind="control-center"
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={vi.fn()}
          onSelectAudioDevice={onSelectAudioDevice}
          onUpdateShellSettings={onUpdateShellSettings}
          onOpenSystemAction={onOpenSystemAction}
          onOpenMenuBarSettings={onOpenMenuBarSettings}
        />
      </div>
    );

    const outputBtn = getByRole("button", { name: "Audio output devices" });
    fireEvent.click(outputBtn);
    expect(container.querySelectorAll('[data-cc-glass-tile="true"]').length).toBe(13);

    fireEvent.click(getByText("Studio Headphones (USB-C)"));
    expect(onSelectAudioDevice).toHaveBeenCalledWith("dev-headphones");

    fireEvent.click(getByRole("button", { name: "Dark Mode" }));
    expect(onUpdateShellSettings).toHaveBeenCalledWith({ themePreference: "light" });

    fireEvent.click(getByRole("button", { name: "Task View" }));
    expect(onOpenSystemAction).toHaveBeenCalledWith("task-view");

    fireEvent.click(getByRole("button", { name: "Edit Controls" }));
    expect(onOpenMenuBarSettings).toHaveBeenCalledTimes(1);
  });

  it("deduplicates Display slider pointermove updates when stepped integer percent is unchanged", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const onBrightnessChange = vi.fn();

    const { getByRole } = render(
      <div className="gg-theme-dark">
        <MenuBarStatusPopover
          kind="control-center"
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={vi.fn()}
          onBrightnessChange={onBrightnessChange}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    const sliderEl = getByRole("slider", { name: "Display brightness" });
    Object.defineProperty(sliderEl, "getBoundingClientRect", {
      value: () => ({ left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20 }),
    });
    sliderEl.setPointerCapture = vi.fn();

    fireEvent.pointerDown(sliderEl, { button: 0, clientX: 50.1, pointerId: 1 });
    fireEvent.pointerMove(sliderEl, { buttons: 1, clientX: 50.2, pointerId: 1 });
    fireEvent.pointerMove(sliderEl, { buttons: 1, clientX: 50.4, pointerId: 1 });
    fireEvent.pointerMove(sliderEl, { buttons: 1, clientX: 60.0, pointerId: 1 });
    fireEvent.pointerUp(sliderEl, { pointerId: 1 });

    expect(onBrightnessChange).toHaveBeenCalledTimes(2);
    expect(onBrightnessChange).toHaveBeenNthCalledWith(1, 50);
    expect(onBrightnessChange).toHaveBeenNthCalledWith(2, 60);
  });

  it("renders floating Liquid Glass clock & calendar tiles and handles month navigation", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();

    const { container, getByRole, queryByRole } = render(
      <div className="gg-theme-light">
        <MenuBarStatusPopover
          kind="calendar"
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={vi.fn()}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector(".gg-cal-floating-root")).toBeTruthy();
    expect(container.querySelector(".gg-glass-backdrop-host")).toBeNull();

    const tiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(tiles.length).toBe(2);
    tiles.forEach((tile) => {
      expect(tile.querySelector(".gg-glass--dock")).toBeTruthy();
    });

    expect(queryByRole("button", { name: "Today" })).toBeNull();
    fireEvent.click(getByRole("button", { name: "Previous month" }));
    const todayBtn = getByRole("button", { name: "Today" });
    fireEvent.click(todayBtn);
    expect(queryByRole("button", { name: "Today" })).toBeNull();
    expect(queryByRole("button", { name: "Date & Time Settings..." })).toBeNull();
    expect(queryByRole("button", { name: "Clock & Menu Bar Settings..." })).toBeNull();
  });

  it("renders minimal floating Liquid Glass Spotlight search input without extra buttons and shows results only while typing", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const { container, getByRole, getByText, queryAllByRole, queryByRole } = render(
      <div className="gg-theme-light">
        <MenuBarStatusPopover
          kind="spotlight"
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={vi.fn()}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector(".gg-spot-floating-root")).toBeTruthy();
    expect(container.querySelector(".gg-glass-backdrop-host")).toBeNull();

    const initialTiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(initialTiles.length).toBe(1);
    expect(initialTiles.item(0)?.querySelector(".gg-glass--dock")).toBeTruthy();
    expect(queryAllByRole("tab").length).toBe(0);
    expect(queryByRole("button", { name: "Clear search" })).toBeNull();
    expect(queryByRole("listbox")).toBeNull();

    const input = getByRole("textbox", { name: "Spotlight Search" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1920 / 2" } });
    expect(container.querySelectorAll('[data-cc-glass-tile="true"]').length).toBe(2);
    expect(getByText("= 960")).toBeTruthy();

    fireEvent.change(input, { target: { value: "" } });
    expect(container.querySelectorAll('[data-cc-glass-tile="true"]').length).toBe(1);
    expect(queryByRole("listbox")).toBeNull();
  });

  it("renders floating Liquid Glass Network popover tile for Ethernet using Wi-Fi fan icon without IPv4 or bottom settings button", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const ethStatus = {
      ...sampleStatus(),
      networkKind: "ethernet" as const,
      networkName: "Ethernet",
      ipv4: "192.168.0.183",
    };

    const { container, getByText, queryByRole, queryByText } = render(
      <div className="gg-theme-light">
        <MenuBarStatusPopover
          kind="network"
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          status={ethStatus}
          settings={settings}
          onVolumeChange={vi.fn()}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector(".gg-net-floating-root")).toBeTruthy();
    expect(container.querySelector(".gg-glass-backdrop-host")).toBeNull();

    const tiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(tiles.length).toBe(1);
    tiles.forEach((tile) => {
      expect(tile.querySelector(".gg-glass--dock")).toBeTruthy();
    });

    expect(getByText("Connected")).toBeTruthy();
    expect(getByText("Full-duplex wired link")).toBeTruthy();
    expect(queryByText(/192\.168\.0\.183/)).toBeNull();
    expect(queryByRole("button", { name: "Network Settings..." })).toBeNull();
  });

  it("renders floating Liquid Glass Sound popover tiles, toggles mute, and switches device", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const onVolumeChange = vi.fn();
    const onSelectAudioDevice = vi.fn();

    const { container, getByRole, getByText, queryByRole } = render(
      <div className="gg-theme-light">
        <MenuBarStatusPopover
          kind="sound"
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={onVolumeChange}
          onSelectAudioDevice={onSelectAudioDevice}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector(".gg-sound-floating-root")).toBeTruthy();
    expect(container.querySelector(".gg-glass-backdrop-host")).toBeNull();

    const tiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(tiles.length).toBe(2);
    tiles.forEach((tile) => {
      expect(tile.querySelector(".gg-glass--dock")).toBeTruthy();
    });

    fireEvent.click(getByRole("button", { name: "Mute audio" }));
    expect(onVolumeChange).toHaveBeenCalledWith(0.64, true);

    fireEvent.click(getByText("Studio Headphones (USB-C)"));
    expect(onSelectAudioDevice).toHaveBeenCalledWith("dev-headphones");
    expect(queryByRole("button", { name: "Sound Settings..." })).toBeNull();
  });

  it("renders floating Liquid Glass Input Sources popover tile and switches layout", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const onSelectInputSource = vi.fn();
    const multiLangStatus: SystemStatusSnapshot = {
      ...sampleStatus(),
      inputSourceCode: "RU",
      inputSourceName: "Russian (RU)",
      inputSources: [
        { hkl: "0x04090409", code: "EN", name: "English (US)", isActive: false },
        { hkl: "0x04190419", code: "RU", name: "Russian (RU)", isActive: true },
        { hkl: "0x04220422", code: "UK", name: "Ukrainian (UA)", isActive: false },
      ],
    };

    const { container, getAllByText, getByText, queryByRole } = render(
      <div className="gg-theme-light">
        <MenuBarStatusPopover
          kind="input-source"
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          status={multiLangStatus}
          settings={settings}
          onVolumeChange={vi.fn()}
          onSelectInputSource={onSelectInputSource}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector(".gg-input-floating-root")).toBeTruthy();
    expect(container.querySelector(".gg-glass-backdrop-host")).toBeNull();

    const tiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(tiles.length).toBe(1);
    tiles.forEach((tile) => {
      expect(tile.querySelector(".gg-glass--dock")).toBeTruthy();
    });

    expect(getByText("Input Sources")).toBeTruthy();
    expect(getAllByText("RU").length).toBe(2);
    expect(getByText("English (US)")).toBeTruthy();
    expect(getByText("Russian (RU)")).toBeTruthy();
    expect(getByText("Ukrainian (UA)")).toBeTruthy();

    fireEvent.click(getByText("Ukrainian (UA)"));
    expect(onSelectInputSource).toHaveBeenCalledWith("0x04220422");
    expect(queryByRole("button", { name: "Keyboard Settings..." })).toBeNull();
  });

  it("renders top Menu Bar dropdown menus and cascading submenus using floating Liquid Glass tiles", () => {
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [
        { label: "Notes.md", path: "C:\\Users\\Alex\\Documents\\Notes.md", isApp: false, modifiedMs: 10 },
      ],
      status: sampleStatus(),
      themePreference: "light",
    });
    const goMenu = menus.find((m) => m.key === "go");
    expect(goMenu).toBeTruthy();

    const { container, getByRole } = render(
      <div className="gg-theme-light">
        <MacMenuPanel
          menu={goMenu!}
          allMenus={menus}
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          altHeld={false}
          onAction={vi.fn()}
          onDismiss={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector(".gg-glass-backdrop-host")).toBeNull();
    const initialTiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(initialTiles.length).toBe(1);
    expect(initialTiles.item(0)?.querySelector(".gg-menu-glass-tile.gg-glass--dock")).toBeTruthy();

    fireEvent.click(getByRole("menuitem", { name: "Recent Folders" }));
    const openSubTiles = container.querySelectorAll('[data-cc-glass-tile="true"]');
    expect(openSubTiles.length).toBe(2);
    openSubTiles.forEach((tile) => {
      expect(tile.querySelector(".gg-menu-glass-tile.gg-glass--dock")).toBeTruthy();
    });
    expect(getByRole("menuitem", { name: "Documents" })).toBeTruthy();
  });

  it("anchors jelly spring transformOrigin on menus and popovers and holds initial state until openReady", () => {
    const settings = useAppearanceStore.getState().toShellSettingsDto();
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status: sampleStatus(),
      themePreference: "dark",
    });
    const appleMenu = menus.find((m) => m.key === "apple")!;

    const { container, rerender } = render(
      <div className="gg-theme-dark">
        <MacMenuPanel
          menu={appleMenu}
          allMenus={menus}
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion={false}
          glassBackdropMode="native-transparent"
          openReady={false}
          originXNorm={0.22}
          altHeld={false}
          onAction={vi.fn()}
          onDismiss={vi.fn()}
        />
      </div>
    );

    const slot = container.querySelector<HTMLElement>(".gg-menu-panel-slot");
    expect(slot).toBeTruthy();
    expect(slot?.style.transformOrigin).toBe("22% 0%");
    expect(slot?.style.opacity).toBe("0");
    expect(slot?.style.transform).toContain("scaleX(0.84)");

    rerender(
      <div className="gg-theme-dark">
        <MacMenuPanel
          menu={appleMenu}
          allMenus={menus}
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion={false}
          glassBackdropMode="native-transparent"
          openReady={true}
          closing={true}
          originXNorm={0.22}
          altHeld={false}
          onAction={vi.fn()}
          onDismiss={vi.fn()}
        />
      </div>
    );
    const closingSlot = container.querySelector<HTMLElement>(".gg-menu-panel-slot");
    expect(closingSlot?.style.pointerEvents).toBe("none");

    rerender(
      <div className="gg-theme-dark">
        <MenuBarStatusPopover
          kind="control-center"
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion={false}
          glassBackdropMode="native-transparent"
          openReady={false}
          originXNorm={0.88}
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={vi.fn()}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );

    const ccShell = container.querySelector<HTMLElement>(".gg-popover-shell--cc");
    expect(ccShell).toBeTruthy();
    expect(ccShell?.style.transformOrigin).toBe("88% 0%");
    expect(ccShell?.style.opacity).toBe("0");
    expect(ccShell?.style.transform).toContain("scaleX(0.8)");

    rerender(
      <div className="gg-theme-dark">
        <MenuBarStatusPopover
          kind="control-center"
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion={false}
          glassBackdropMode="native-transparent"
          openReady={true}
          closing={true}
          originXNorm={0.88}
          status={sampleStatus()}
          settings={settings}
          onVolumeChange={vi.fn()}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
      </div>
    );
    const closingCcShell = container.querySelector<HTMLElement>(".gg-popover-shell--cc");
    expect(closingCcShell?.style.pointerEvents).toBe("none");
  });
});
