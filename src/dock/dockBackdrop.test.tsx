import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

vi.hoisted(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

import type { DockSettingsState } from "../shared/ipc/types";
import * as bridgeModule from "../shared/ipc/bridge";
import { createMockNativeBridge } from "../shared/ipc/mockNative";
import { DockBar } from "./DockBar";
import { DockWindowApp } from "./DockWindowApp";
import type { DockRenderEntry } from "./dockTypes";

const BASE_SETTINGS: DockSettingsState = {
  iconSize: 56,
  magnificationEnabled: false,
  magnifiedSize: 88,
  position: "bottom",
  minimizeEffect: "scale",
  animateOpeningApplications: true,
  autoHide: false,
  showIndicators: true,
  showSuggestedAndRecentApps: true,
};

const BASE_ENTRIES: DockRenderEntry[] = [
  {
    type: "item",
    item: {
      slotId: "finder",
      kind: "finder",
      section: "finder",
      label: "Finder",
      exePath: "C:\\Windows\\explorer.exe",
      aumid: "Microsoft.Windows.Explorer",
      args: "",
      iconKey: "finder",
      iconDataUrl: null,
      iconFullBleed: true,
      isPinned: true,
      isRecent: false,
      indicator: "running",
      isForeground: false,
      isFlashing: false,
      windows: [],
      pids: [],
    },
  },
  { type: "separator", id: "sep-left" },
  {
    type: "item",
    item: {
      slotId: "trash",
      kind: "trash",
      section: "trash",
      label: "Trash",
      exePath: "",
      aumid: "",
      args: "",
      iconKey: "trash",
      iconDataUrl: null,
      iconFullBleed: true,
      isPinned: true,
      isRecent: false,
      indicator: "none",
      isForeground: false,
      isFlashing: false,
      windows: [],
      pids: [],
    },
  },
];

describe("DockBar backdrop mode", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("uses native-transparent glass in overlay mode with zero fake wallpaper slice or SVG filter", () => {
    const { container } = render(
      <DockBar
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0}
        theme="light"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={false}
        isD3dExclusive={false}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
      />,
    );

    const backing = container.querySelector(".gg-dock-glass-backing");
    expect(backing).toBeTruthy();
    expect(backing?.querySelector(".gg-glass--native")).toBeTruthy();
    expect(backing?.querySelector(".gg-dock-native-wallpaper-slice")).toBeNull();
    expect(backing?.querySelector(".glass-surface__filter")).toBeNull();
  });

  it("uses dom-refraction GlassSurface in embedded preview mode", () => {
    const { container } = render(
      <DockBar
        embedded
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={false}
        isD3dExclusive={false}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
      />,
    );

    const backing = container.querySelector(".gg-dock-glass-backing");
    expect(backing).toBeTruthy();
    expect(backing?.querySelector(".glass-surface")).toBeTruthy();
    expect(backing?.querySelector(".gg-glass--native")).toBeNull();
    expect(backing?.querySelector(".gg-dock-native-wallpaper-slice")).toBeNull();
  });

  it("emits exact unpadded glass capsule bounds separately from click-through headroom and null when hidden or opaque", () => {
    const mockCapsule = { left: 100, top: 80, width: 320, height: 75, right: 420, bottom: 155 };
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(mockCapsule as DOMRect);

    const onClickThrough = vi.fn();
    const onGlassCapsule = vi.fn();
    const { rerender } = render(
      <DockBar
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={false}
        isD3dExclusive={false}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
        onClickThroughRectsChange={onClickThrough}
        onGlassCapsuleRectChange={onGlassCapsule}
      />,
    );

    const lastGlass = onGlassCapsule.mock.calls.at(-1)?.[0];
    const lastClick = onClickThrough.mock.calls.at(-1)?.[0]?.[0];
    expect(lastGlass).toEqual({
      x: 100,
      y: 80,
      width: 320,
      height: 75,
      radius: 25,
    });
    expect(lastClick.width).toBeGreaterThan(lastGlass.width);
    expect(lastClick.height).toBeGreaterThan(lastGlass.height);

    rerender(
      <DockBar
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0.5}
        theme="dark"
        reduceTransparency={true}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={false}
        isD3dExclusive={false}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
        onClickThroughRectsChange={onClickThrough}
        onGlassCapsuleRectChange={onGlassCapsule}
      />,
    );
    expect(onGlassCapsule.mock.calls.at(-1)?.[0]).toBeNull();
    spyRect.mockRestore();
  });

  it("clears glass blur and makes window 100% click-through when fullscreen-hidden, and restores on edge reveal unless D3D exclusive", () => {
    const mockCapsule = { left: 100, top: 80, width: 320, height: 75, right: 420, bottom: 155 };
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(mockCapsule as DOMRect);

    const onClickThrough = vi.fn();
    const onGlassCapsule = vi.fn();
    const { rerender } = render(
      <DockBar
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={true}
        isD3dExclusive={false}
        edgeRevealActive={false}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
        onClickThroughRectsChange={onClickThrough}
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );

    expect(onGlassCapsule.mock.calls.at(-1)?.[0]).toBeNull();
    expect(onClickThrough.mock.calls.at(-1)?.[0]).toEqual([]);

    rerender(
      <DockBar
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={true}
        isD3dExclusive={false}
        edgeRevealActive={true}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
        onClickThroughRectsChange={onClickThrough}
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );

    expect(onGlassCapsule.mock.calls.at(-1)?.[0]).toEqual({
      x: 100,
      y: 80,
      width: 320,
      height: 75,
      radius: 25,
    });
    expect(onClickThrough.mock.calls.at(-1)?.[0]?.length).toBe(1);

    rerender(
      <DockBar
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={true}
        isD3dExclusive={true}
        edgeRevealActive={true}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
        onClickThroughRectsChange={onClickThrough}
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );

    expect(onGlassCapsule.mock.calls.at(-1)?.[0]).toBeNull();
    expect(onClickThrough.mock.calls.at(-1)?.[0]).toEqual([]);
    spyRect.mockRestore();
  });

  it("magnifies with arch lift, sustains hover pill across inter-icon gaps without unmounting, and resets on leave", () => {
    vi.useFakeTimers();
    let nowMs = 1000;
    const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
    let rafId = 1;
    const spyPerf = vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    const spyRaf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = rafId++;
      rafQueue.push({ id, cb });
      return id;
    });
    const spyCaf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      const idx = rafQueue.findIndex((q) => q.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    });
    const flushFrames = (count: number, stepMs = 16) => {
      for (let i = 0; i < count; i += 1) {
        nowMs += stepMs;
        const batch = rafQueue.splice(0, rafQueue.length);
        for (const item of batch) item.cb(nowMs);
      }
    };

    const mockCapsule = { left: 100, top: 80, width: 320, height: 75, right: 420, bottom: 155 };
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(mockCapsule as DOMRect);

    const midItem: DockRenderEntry = {
      type: "item",
      item: {
        slotId: "pin:browser",
        kind: "app",
        section: "pinned",
        label: "Safari",
        exePath: "C:\\Program Files\\GGBrowser\\browser.exe",
        aumid: "",
        args: "",
        iconKey: "browser",
        iconDataUrl: null,
        iconFullBleed: true,
        isPinned: true,
        isRecent: false,
        indicator: "none",
        isForeground: false,
        isFlashing: false,
        windows: [],
        pids: [],
      },
    };
    const entries: DockRenderEntry[] = [BASE_ENTRIES[0]!, midItem, BASE_ENTRIES[1]!, BASE_ENTRIES[2]!];

    const { container } = render(
      <DockBar
        embedded
        entries={entries}
        settings={{ ...BASE_SETTINGS, iconSize: 64, magnificationEnabled: true, magnifiedSize: 104 }}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={false}
        isD3dExclusive={false}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
      />
    );

    const capsule = container.querySelector(".gg-dock-capsule") as HTMLElement;
    expect(capsule).toBeTruthy();

    // Hover Safari (centered near capCenter = 260)
    act(() => {
      fireEvent.pointerEnter(capsule, { clientX: 224, clientY: 112 });
      flushFrames(25);
    });

    const pill1 = container.querySelector(".gg-dock-hover-pill");
    expect(pill1).toBeTruthy();
    expect(pill1?.textContent).toContain("Safari");

    const tiles = container.querySelectorAll<HTMLElement>(".gg-dock-tile");
    const safariTransform = tiles[1]?.style.transform ?? "";
    expect(safariTransform).toContain("scale(");
    const scaleMatch = safariTransform.match(/scale\(([\d.]+)\)/);
    expect(Number(scaleMatch?.[1] ?? 1)).toBeGreaterThan(1.4);
    const yMatch = safariTransform.match(/translate3d\(-50%,\s*(-?[\d.]+)px/);
    expect(Number(yMatch?.[1] ?? 0)).toBeLessThan(-10);

    // Move across the inter-icon gap toward Finder without unmounting the pill element
    act(() => {
      fireEvent.pointerMove(capsule, { clientX: 190, clientY: 112 });
      flushFrames(12);
    });

    const pill2 = container.querySelector(".gg-dock-hover-pill");
    expect(pill2).toBe(pill1);

    // Leave capsule and settle spring back to rest scale 1.0000 and 0px lift
    act(() => {
      fireEvent.pointerLeave(capsule);
      flushFrames(35);
    });

    expect(container.querySelector(".gg-dock-hover-pill")).toBeNull();
    const settledTransform = tiles[1]?.style.transform ?? "";
    const settledY = settledTransform.match(/translate3d\(-50%,\s*(-?[\d.]+)px/);
    const settledScale = settledTransform.match(/scale\(([\d.]+)\)/);
    expect(Number(settledY?.[1] ?? 99)).toBeCloseTo(0, 2);
    expect(Number(settledScale?.[1] ?? 0)).toBeCloseTo(1, 3);

    spyRect.mockRestore();
    spyCaf.mockRestore();
    spyRaf.mockRestore();
    spyPerf.mockRestore();
    vi.useRealTimers();
  });

  it("prefers live backingRef rect over stale capsule calculation so companion blur matches transparent rim 1:1", () => {
    const restCapsule = { left: 100, top: 80, width: 320, height: 75, right: 420, bottom: 155 };
    const expandedBacking = { left: 72, top: 80, width: 376, height: 75, right: 448, bottom: 155 };
    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("gg-dock-glass-backing")) {
          return expandedBacking as DOMRect;
        }
        return restCapsule as DOMRect;
      });

    const onGlassCapsule = vi.fn();
    render(
      <DockBar
        entries={BASE_ENTRIES}
        settings={BASE_SETTINGS}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={false}
        launchingSlotIds={new Set()}
        flashingSlotIds={new Set()}
        poofs={[]}
        isFullscreenHidden={false}
        isD3dExclusive={false}
        activeMenu={null}
        onDismissMenu={() => {}}
        onClickSlot={() => {}}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={() => {}}
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );

    expect(onGlassCapsule.mock.calls.at(-1)?.[0]).toEqual({
      x: 72,
      y: 80,
      width: 376,
      height: 75,
      radius: 25,
    });
    expect(origGetRect).toBeDefined();
    spyRect.mockRestore();
  });

  it("coalesces rapid in-flight backdrop blur IPC updates and flushes the latest settled rect", async () => {
    const baseBridge = createMockNativeBridge();
    const pendingResolvers: Array<() => void> = [];
    const sentSpecs: Array<{ x: number; width: number }> = [];
    const mockBridge = {
      ...baseBridge,
      isNative: true,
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
      ensureDockOverlayWindow: vi.fn().mockResolvedValue(undefined),
      setWindowClickThroughRects: vi.fn().mockResolvedValue(undefined),
      syncWindowBackdropBlur: vi.fn().mockImplementation((_label: string, spec: { x: number; width: number }) => {
        sentSpecs.push({ x: spec.x, width: spec.width });
        return new Promise<void>((resolve) => {
          pendingResolvers.push(resolve);
        });
      }),
    };
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    let step = 0;
    const rects = [
      { left: 260, top: 200, width: 390, height: 83, right: 650, bottom: 283 },
      { left: 240, top: 200, width: 430, height: 83, right: 670, bottom: 283 },
      { left: 225, top: 200, width: 460, height: 83, right: 685, bottom: 283 },
    ];
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => rects[Math.min(step, rects.length - 1)]! as DOMRect);

    render(<DockWindowApp />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Only 1 blur IPC call should be in flight at once while we dispatch rapid resizes
    expect(sentSpecs.length).toBe(1);

    await act(async () => {
      step = 1;
      window.dispatchEvent(new Event("resize"));
      step = 2;
      window.dispatchEvent(new Event("resize"));
      await Promise.resolve();
    });

    // Still only 1 in-flight call; intermediate frame 1 was dropped in favor of latest frame 2
    expect(mockBridge.syncWindowBackdropBlur).toHaveBeenCalledTimes(1);

    // Resolve first IPC -> coalescer immediately dispatches only the latest frame (width=460)
    await act(async () => {
      pendingResolvers.shift()?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(sentSpecs).toEqual([
      { x: 260, width: 390 },
      { x: 225, width: 460 },
    ]);

    spyRect.mockRestore();
    spyBridge.mockRestore();
  });
});
