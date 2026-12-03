import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { MacMenuPanel } from "../menubar/MacMenuPanel";
import { buildMenuBarMenus } from "../menubar/menuGeometry";
import * as bridgeModule from "../shared/ipc/bridge";
import { createMockNativeBridge } from "../shared/ipc/mockNative";
import type { NativeBridge, ShellPopoverPayload, SystemStatusSnapshot } from "../shared/ipc/types";
import { PopoverWindowApp } from "./PopoverWindowApp";

function sampleStatus(): SystemStatusSnapshot {
  return {
    hasBattery: true,
    onAcPower: true,
    isCharging: false,
    batteryPercent: 85,
    batterySecondsRemaining: 12000,
    networkKind: "wifi",
    wifiSignal: 80,
    networkName: "Studio-5G",
    ipv4: "192.168.1.42",
    volumeLevel: 0.6,
    volumeMuted: false,
    audioDevices: [],
    username: "Alex",
    osPrefers24h: false,
    inputSourceCode: "EN",
    inputSourceName: "English (US)",
    inputSources: [{ hkl: "0x04090409", code: "EN", name: "English (US)", isActive: true }],
    bluetoothAvailable: false,
    bluetoothEnabled: false,
    bluetoothDevices: [],
    brightnessSupported: false,
    brightnessPercent: 100,
    media: { active: false, playing: false, title: "", artist: "", app: "" },
    nearbyShareMode: 0,
  };
}

function makeMenuPayload(seq: number): ShellPopoverPayload {
  const status = sampleStatus();
  const menus = buildMenuBarMenus({
    frontWindow: null,
    allWindows: [],
    recentItems: [],
    status,
    themePreference: "dark",
  });
  return {
    kind: "menubar-menu",
    anchorScreenX: 24,
    anchorScreenRight: 64,
    anchorScreenBottom: 24,
    monitorIndex: 0,
    menuKey: "apple",
    menuSnapshot: menus,
    statusSnapshot: status,
    _hostRect: {
      left: 0,
      top: 0,
      width: 760,
      height: 600,
      scale: 1,
    },
    _revealSeq: seq,
  };
}

describe("PopoverWindowApp two-stage reveal synchronization", () => {
  let rafSeq = 0;
  let rafQueue = new Map<number, FrameRequestCallback>();

  beforeEach(() => {
    rafSeq = 0;
    rafQueue = new Map();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = ++rafSeq;
      rafQueue.set(id, cb);
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafQueue.delete(id);
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({
      left: 20,
      top: 8,
      right: 264,
      bottom: 308,
      width: 244,
      height: 300,
      x: 20,
      y: 8,
      toJSON: () => ({}),
    }));
    useAppearanceStore.setState({ reduceMotion: false, reduceTransparency: false });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function flushOneFrame(nowMs: number) {
    const batch = Array.from(rafQueue.entries());
    rafQueue.clear();
    await act(async () => {
      for (const [, cb] of batch) {
        cb(nowMs);
      }
      await Promise.resolve();
    });
  }

  function setupNativeBridge() {
    const shellListeners = new Set<(payload: ShellPopoverPayload) => void>();
    const closeReqListeners = new Set<() => void>();
    let resolveBlurSync: (() => void) | null = null;

    const syncBlurSpy = vi.fn().mockImplementation(() => {
      return new Promise<void>((resolve) => {
        resolveBlurSync = resolve;
      });
    });
    const revealSpy = vi.fn().mockResolvedValue(undefined);
    const beginCloseSpy = vi.fn().mockResolvedValue(undefined);

    const mockBridge: NativeBridge = {
      ...createMockNativeBridge(),
      isNative: true,
      getPendingDockMenuPayload: vi.fn().mockResolvedValue(null),
      getPendingShellPopover: vi.fn().mockResolvedValue(null),
      onShellPopoverPayload: vi.fn().mockImplementation(async (cb) => {
        shellListeners.add(cb);
        return () => shellListeners.delete(cb);
      }),
      onShellPopoverCloseRequest: vi.fn().mockImplementation(async (cb) => {
        closeReqListeners.add(cb);
        return () => closeReqListeners.delete(cb);
      }),
      syncWindowBackdropBlurRects: syncBlurSpy,
      revealPopoverWindow: revealSpy,
      beginCloseShellPopover: beginCloseSpy,
      setWindowClickThroughRects: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    return {
      syncBlurSpy,
      revealSpy,
      beginCloseSpy,
      emitShellPayload: async (payload: ShellPopoverPayload) => {
        await act(async () => {
          shellListeners.forEach((cb) => cb(payload));
          await Promise.resolve();
        });
      },
      emitCloseRequest: async () => {
        await act(async () => {
          closeReqListeners.forEach((cb) => cb());
          await Promise.resolve();
        });
      },
      resolveBlurSync: async () => {
        await act(async () => {
          resolveBlurSync?.();
          resolveBlurSync = null;
          await Promise.resolve();
        });
      },
    };
  }

  it("syncs backdrop blur while cloaked and waits two animation frames after openReady before uncloaking", async () => {
    const harness = setupNativeBridge();
    const { container } = render(<PopoverWindowApp />);

    await act(async () => {
      await Promise.resolve();
    });

    await harness.emitShellPayload(makeMenuPayload(1));

    // Before Stage 1 rAF fires: blur sync hasn't resolved, menu stays at initial opacity 0, reveal not called.
    expect(harness.revealSpy).not.toHaveBeenCalled();
    const slotBefore = container.querySelector<HTMLElement>(".gg-menu-panel-slot");
    expect(slotBefore?.style.opacity).toBe("0");

    // Stage 1 rAF: syncs native backdrop blur rects while still cloaked.
    await flushOneFrame(16);
    expect(harness.syncBlurSpy).toHaveBeenCalledWith(
      "popover",
      expect.objectContaining({
        enabled: true,
        rects: [expect.objectContaining({ width: 244, height: 300 })],
      })
    );
    expect(harness.revealSpy).not.toHaveBeenCalled();

    // Resolving blur sync commits openReady=true in React, queuing Stage 2 raf1 -> raf2.
    await harness.resolveBlurSync();
    expect(harness.revealSpy).not.toHaveBeenCalled();

    // Stage 2 raf1: motion/react begins interpolating; still do not uncloak early.
    await flushOneFrame(32);
    expect(harness.revealSpy).not.toHaveBeenCalled();

    // Stage 2 raf2: first animated frame is ready -> uncloak + trigger DComp animation.
    await flushOneFrame(48);
    expect(harness.revealSpy).toHaveBeenCalledTimes(1);
    expect(harness.revealSpy).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        springEnabled: true,
        originYNorm: 0,
      })
    );
  });

  it("cancels pending Stage 2 reveal if popover is dismissed before raf2", async () => {
    const harness = setupNativeBridge();
    render(<PopoverWindowApp />);

    await act(async () => {
      await Promise.resolve();
    });

    await harness.emitShellPayload(makeMenuPayload(2));
    await flushOneFrame(16);
    await harness.resolveBlurSync();

    // Dismiss after Stage 2 raf1 but before raf2.
    await flushOneFrame(32);
    expect(harness.revealSpy).not.toHaveBeenCalled();

    await harness.emitCloseRequest();
    expect(harness.beginCloseSpy).toHaveBeenCalledTimes(1);

    await flushOneFrame(48);
    await flushOneFrame(64);
    expect(harness.revealSpy).not.toHaveBeenCalled();
  });

  it("delays reporting submenu glass rect by two animation frames and drops it immediately on close", async () => {
    const status = sampleStatus();
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [
        { label: "Notes.md", path: "C:\\Users\\Alex\\Documents\\Notes.md", isApp: false, isFolder: false, modifiedMs: 10 },
      ],
      status,
      themePreference: "light",
    });
    const goMenu = menus.find((m) => m.key === "go")!;
    const onPanelRectsChange = vi.fn();

    const { getByRole } = render(
      <div className="gg-theme-light">
        <MacMenuPanel
          menu={goMenu}
          allMenus={menus}
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion={false}
          altHeld={false}
          onAction={vi.fn()}
          onDismiss={vi.fn()}
          onPanelRectsChange={onPanelRectsChange}
        />
      </div>
    );

    expect(onPanelRectsChange).toHaveBeenCalled();
    expect(onPanelRectsChange.mock.calls.at(-1)?.[0]).toHaveLength(1);

    onPanelRectsChange.mockClear();
    await act(async () => {
      fireEvent.click(getByRole("menuitem", { name: "Recent Folders" }));
      await Promise.resolve();
    });

    // Synchronously and after raf1, only primary panel rect is reported so submenu blur waits for submenu DOM.
    expect(onPanelRectsChange.mock.calls.at(-1)?.[0]).toHaveLength(1);
    await flushOneFrame(16);
    expect(onPanelRectsChange.mock.calls.at(-1)?.[0]).toHaveLength(1);

    // After raf2, submenu glass rect is promoted.
    await flushOneFrame(32);
    expect(onPanelRectsChange.mock.calls.at(-1)?.[0]).toHaveLength(2);

    // Pressing ArrowLeft closes submenu and immediately drops the submenu glass rect.
    onPanelRectsChange.mockClear();
    await act(async () => {
      fireEvent.keyDown(window, { key: "ArrowLeft" });
      await Promise.resolve();
    });
    expect(onPanelRectsChange.mock.calls.at(-1)?.[0]).toHaveLength(1);
  });
});
