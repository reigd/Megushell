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
import type {
  DockDragGhostPayload,
  DockDragGhostUpdate,
  NativeBridge,
  ShellPopoverPayload,
  SystemStatusSnapshot,
} from "../shared/ipc/types";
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
    useAppearanceStore.setState({
      reduceMotion: false,
      reduceTransparency: false,
      systemDarkMode: false,
      themePreference: "auto",
      liquidGlass: 0.5,
      language: "en",
      syncedFromNative: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useAppearanceStore.setState({
      reduceMotion: false,
      reduceTransparency: false,
      systemDarkMode: false,
      themePreference: "auto",
      liquidGlass: 0.5,
      language: "en",
      syncedFromNative: false,
    });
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

  function setupNativeBridge(overrides?: {
    getSystemAppearance?: NativeBridge["getSystemAppearance"];
    getShellSettings?: NativeBridge["getShellSettings"];
  }) {
    const shellListeners = new Set<(payload: ShellPopoverPayload) => void>();
    const closeReqListeners = new Set<() => void>();
    const ghostListeners = new Set<(payload: DockDragGhostPayload) => void>();
    const ghostUpdateListeners = new Set<(upd: DockDragGhostUpdate) => void>();
    const ghostClosedListeners = new Set<(seq: number | null) => void>();
    let resolveBlurSync: (() => void) | null = null;

    const syncBlurSpy = vi.fn().mockImplementation(() => {
      return new Promise<void>((resolve) => {
        resolveBlurSync = resolve;
      });
    });
    const revealSpy = vi.fn().mockResolvedValue(undefined);
    const finishPrewarmSpy = vi.fn().mockResolvedValue(undefined);
    const beginCloseSpy = vi.fn().mockResolvedValue(undefined);
    const setClickThroughSpy = vi.fn().mockResolvedValue(undefined);
    const notifyGhostReadySpy = vi.fn().mockResolvedValue(undefined);
    const closeGhostSpy = vi.fn().mockResolvedValue(undefined);

    const baseMock = createMockNativeBridge();
    const mockBridge: NativeBridge = {
      ...baseMock,
      isNative: true,
      getSystemAppearance: overrides?.getSystemAppearance ?? baseMock.getSystemAppearance,
      getShellSettings: overrides?.getShellSettings ?? baseMock.getShellSettings,
      getPendingDockMenuPayload: vi.fn().mockResolvedValue(null),
      getPendingShellPopover: vi.fn().mockResolvedValue(null),
      getPendingDockDragGhost: vi.fn().mockResolvedValue(null),
      onShellPopoverPayload: vi.fn().mockImplementation(async (cb) => {
        shellListeners.add(cb);
        return () => shellListeners.delete(cb);
      }),
      onShellPopoverCloseRequest: vi.fn().mockImplementation(async (cb) => {
        closeReqListeners.add(cb);
        return () => closeReqListeners.delete(cb);
      }),
      onDockDragGhostPayload: vi.fn().mockImplementation(async (cb) => {
        ghostListeners.add(cb);
        return () => ghostListeners.delete(cb);
      }),
      onDockDragGhostUpdate: vi.fn().mockImplementation(async (cb) => {
        ghostUpdateListeners.add(cb);
        return () => ghostUpdateListeners.delete(cb);
      }),
      onDockDragGhostClosed: vi.fn().mockImplementation(async (cb) => {
        ghostClosedListeners.add(cb);
        return () => ghostClosedListeners.delete(cb);
      }),
      syncWindowBackdropBlurRects: syncBlurSpy,
      revealPopoverWindow: revealSpy,
      finishPopoverPrewarm: finishPrewarmSpy,
      beginCloseShellPopover: beginCloseSpy,
      setWindowClickThroughRects: setClickThroughSpy,
      notifyDockDragGhostReady: notifyGhostReadySpy,
      closeDockDragGhost: closeGhostSpy,
    };

    vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    return {
      syncBlurSpy,
      revealSpy,
      finishPrewarmSpy,
      beginCloseSpy,
      setClickThroughSpy,
      notifyGhostReadySpy,
      closeGhostSpy,
      emitShellPayload: async (payload: ShellPopoverPayload) => {
        await act(async () => {
          shellListeners.forEach((cb) => cb(payload));
          await Promise.resolve();
        });
      },
      emitGhostPayload: async (payload: DockDragGhostPayload) => {
        await act(async () => {
          ghostListeners.forEach((cb) => cb(payload));
          await Promise.resolve();
        });
      },
      emitGhostUpdate: async (upd: DockDragGhostUpdate) => {
        await act(async () => {
          ghostUpdateListeners.forEach((cb) => cb(upd));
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

  it("renders floating Dock drag ghost with zero blur, empty click-through, ready signal, Remove pill flip, poof burst, and clean handoff", async () => {
    vi.useFakeTimers();
    const harness = setupNativeBridge();
    const { container } = render(<PopoverWindowApp />);

    await act(async () => {
      await Promise.resolve();
    });

    await harness.emitGhostPayload({
      seq: 99,
      slotId: "pin:safari",
      kind: "app",
      label: "Safari",
      iconKey: "browser",
      iconDataUrl: null,
      iconFullBleed: true,
      sizePx: 69,
      screenX: 800,
      screenY: 600,
      scale: 1,
      theme: "dark",
      showRemove: false,
      removePillBelow: false,
    });

    expect(container.querySelector(".gg-dock-drag-ghost-stage")).toBeTruthy();
    expect(container.querySelector(".gg-dock-drag-ghost-tile")).toBeTruthy();
    expect(container.querySelector(".gg-dock-remove-pill")).toBeNull();
    expect(harness.syncBlurSpy).toHaveBeenLastCalledWith(
      "popover",
      expect.objectContaining({ enabled: false, rects: [] })
    );
    expect(harness.setClickThroughSpy).toHaveBeenLastCalledWith("popover", []);

    // Wait 2 rAFs before notifying Dock that the ghost surface is ready
    await flushOneFrame(16);
    expect(harness.notifyGhostReadySpy).not.toHaveBeenCalled();
    await flushOneFrame(32);
    expect(harness.notifyGhostReadySpy).toHaveBeenCalledWith(99);

    // Show Remove pill and flip it below
    await harness.emitGhostUpdate({
      seq: 99,
      showRemove: true,
      removePillBelow: true,
      poof: false,
    });
    const pill = container.querySelector(".gg-dock-remove-pill");
    expect(pill).toBeTruthy();
    expect(pill?.classList.contains("gg-dock-remove-pill--below")).toBe(true);

    // Trigger poof -> renders DockPoofBurstLayer and auto-closes after duration
    await harness.emitGhostUpdate({
      seq: 99,
      showRemove: false,
      removePillBelow: false,
      poof: true,
    });
    expect(container.querySelector(".gg-poof-layer")).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(harness.closeGhostSpy).toHaveBeenCalledWith(99);
    expect(container.querySelector(".gg-dock-drag-ghost-stage")).toBeNull();

    // Instant handoff: if a shell popover opens while a ghost is active, the ghost clears cleanly
    await harness.emitGhostPayload({
      seq: 100,
      slotId: "pin:safari",
      kind: "app",
      label: "Safari",
      iconKey: "browser",
      iconDataUrl: null,
      iconFullBleed: true,
      sizePx: 69,
      screenX: 800,
      screenY: 600,
      scale: 1,
      theme: "dark",
      showRemove: false,
      removePillBelow: false,
    });
    expect(container.querySelector(".gg-dock-drag-ghost-stage")).toBeTruthy();
    await harness.emitShellPayload(makeMenuPayload(101));
    expect(container.querySelector(".gg-dock-drag-ghost-stage")).toBeNull();

    vi.useRealTimers();
  });

  it("hydrates settingsSnapshot synchronously when opening a shell popover", async () => {
    const never = new Promise<never>(() => {});
    const harness = setupNativeBridge({
      getSystemAppearance: () => never,
      getShellSettings: () => never,
    });
    render(<PopoverWindowApp />);

    await act(async () => {
      await Promise.resolve();
    });

    const basePayload = makeMenuPayload(10);
    await harness.emitShellPayload({
      ...basePayload,
      settingsSnapshot: {
        ...useAppearanceStore.getState().toShellSettingsDto(),
        language: "ru",
        liquidGlass: 0.8,
        themePreference: "dark",
      },
    });

    const state = useAppearanceStore.getState();
    expect(state.language).toBe("ru");
    expect(state.liquidGlass).toBe(0.8);
    expect(state.themePreference).toBe("dark");
  });

  it("does not cancel or delay Stage 1 reveal when syncFromSystem resolves mid-Stage 1", async () => {
    let resolveSysApp!: (v: Awaited<ReturnType<NativeBridge["getSystemAppearance"]>>) => void;
    let resolveShellSettings!: (v: Awaited<ReturnType<NativeBridge["getShellSettings"]>>) => void;
    const baseSettings = useAppearanceStore.getState().toShellSettingsDto();

    const harness = setupNativeBridge({
      getSystemAppearance: () =>
        new Promise((resolve) => {
          resolveSysApp = resolve;
        }),
      getShellSettings: () =>
        new Promise((resolve) => {
          resolveShellSettings = resolve;
        }),
    });
    render(<PopoverWindowApp />);

    await act(async () => {
      await Promise.resolve();
    });

    await harness.emitShellPayload(makeMenuPayload(11));

    const enabledBlurCallCount = () =>
      harness.syncBlurSpy.mock.calls.filter((c) => Boolean(c[1]?.enabled)).length;

    // Stage 1 rAF starts blur sync while still waiting on syncFromSystem.
    await flushOneFrame(16);
    expect(enabledBlurCallCount()).toBe(1);
    expect(harness.revealSpy).not.toHaveBeenCalled();

    // Hydrate system appearance + shell settings mid-Stage 1 (flips theme & liquidGlass).
    await act(async () => {
      resolveSysApp({
        darkMode: true,
        reduceTransparency: false,
        reduceMotion: false,
        accentHex: "#0a84ff",
        textScale: 1,
      });
      resolveShellSettings({
        ...baseSettings,
        liquidGlass: 0.75,
        language: "uk",
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Resolving blur sync commits openReady=true without Stage 1 restarting.
    await harness.resolveBlurSync();
    expect(harness.revealSpy).not.toHaveBeenCalled();

    await flushOneFrame(32);
    expect(harness.revealSpy).not.toHaveBeenCalled();

    await flushOneFrame(48);
    expect(harness.revealSpy).toHaveBeenCalledTimes(1);
    expect(harness.revealSpy).toHaveBeenCalledWith(
      11,
      expect.objectContaining({ springEnabled: true, originYNorm: 0 })
    );
    expect(enabledBlurCallCount()).toBe(1);
  });

  it("completes prewarm when idle and aborts prewarm if a popover opens before completion", async () => {
    const harness = setupNativeBridge();
    const { container } = render(<PopoverWindowApp />);

    expect(container.querySelector(".gg-popover-prewarm-probe")).toBeTruthy();

    // Flush syncFromSystem + Promise.all microtasks, then 2 rAFs for the prewarm paint.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushOneFrame(16);
    expect(harness.finishPrewarmSpy).not.toHaveBeenCalled();
    await flushOneFrame(32);
    expect(harness.finishPrewarmSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".gg-popover-prewarm-probe")).toBeNull();

    cleanup();

    // If a real popover payload arrives mid-prewarm, finishPopoverPrewarm must not fire.
    const harness2 = setupNativeBridge();
    render(<PopoverWindowApp />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushOneFrame(16);
    expect(harness2.finishPrewarmSpy).not.toHaveBeenCalled();

    await harness2.emitShellPayload(makeMenuPayload(12));
    await flushOneFrame(32);
    await harness2.resolveBlurSync();
    await flushOneFrame(48);
    await flushOneFrame(64);
    expect(harness2.finishPrewarmSpy).not.toHaveBeenCalled();
    expect(harness2.revealSpy).toHaveBeenCalledTimes(1);
  });
});
