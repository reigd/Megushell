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
import { MenuBarStatusPopover } from "./MenuBarPopovers";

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
});
