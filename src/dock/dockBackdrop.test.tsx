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
import { DockBar, syncAttentionBounceQueue } from "./DockBar";
import { DockContextMenu } from "./DockContextMenu";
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

  it("emits exact unpadded capsule click-through bounds at rest (with or without magnification) and null when hidden or opaque", () => {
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
    const lastClickRects = onClickThrough.mock.calls.at(-1)?.[0];
    expect(lastGlass).toEqual({
      x: 100,
      y: 80,
      width: 320,
      height: 75,
      radius: 25,
    });
    expect(lastClickRects).toEqual([lastGlass]);

    // Even with magnification enabled, resting Dock emits zero dead zone above/beside/below the capsule
    rerender(
      <DockBar
        entries={BASE_ENTRIES}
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
        onClickThroughRectsChange={onClickThrough}
        onGlassCapsuleRectChange={onGlassCapsule}
      />,
    );
    expect(onClickThrough.mock.calls.at(-1)?.[0]).toEqual([
      {
        x: 100,
        y: 80,
        width: 320,
        height: 75,
        radius: 28,
      },
    ]);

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
    const opaqueClick = onClickThrough.mock.calls.at(-1)?.[0];
    expect(opaqueClick).toEqual([
      {
        x: 100,
        y: 80,
        width: 320,
        height: 75,
        radius: 25,
      },
    ]);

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

  it("emits per-icon protrusion click-through rects while magnified on hover and collapses to exact capsule rect on leave", () => {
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

    const mockCapsule = { left: 100, top: 200, width: 320, height: 83, right: 420, bottom: 283 };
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
    const onClickThrough = vi.fn();

    const { container } = render(
      <DockBar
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
        onClickThroughRectsChange={onClickThrough}
      />
    );

    expect(onClickThrough.mock.calls.at(-1)?.[0]).toEqual([
      { x: 100, y: 200, width: 320, height: 83, radius: 28 },
    ]);

    const capsule = container.querySelector(".gg-dock-capsule") as HTMLElement;
    act(() => {
      fireEvent.pointerEnter(capsule, { clientX: 224, clientY: 230 });
      flushFrames(25);
    });

    const hoveredRects = onClickThrough.mock.calls.at(-1)?.[0] as Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    expect(hoveredRects.length).toBeGreaterThan(1);
    expect(hoveredRects[0]).toEqual({ x: 100, y: 200, width: 320, height: 83, radius: 28 });
    expect(hoveredRects.slice(1).some((rect) => rect.y < mockCapsule.top)).toBe(true);

    act(() => {
      fireEvent.pointerLeave(capsule);
      flushFrames(5);
    });

    expect(onClickThrough.mock.calls.at(-1)?.[0]).toEqual([
      { x: 100, y: 200, width: 320, height: 83, radius: 28 },
    ]);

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

  it("pipelines up to 3 in-flight blur IPC updates with zero lag and supersedes excess pending frames", async () => {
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
      { left: 250, top: 200, width: 410, height: 83, right: 660, bottom: 283 },
      { left: 240, top: 200, width: 430, height: 83, right: 670, bottom: 283 },
      { left: 232, top: 200, width: 446, height: 83, right: 678, bottom: 283 },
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

    // Initial calibrated spec sent immediately (in-flight #1)
    expect(sentSpecs.length).toBe(1);

    // 4 rapid resizes: #2 and #3 dispatch immediately (filling 3-deep pipeline); #4 is superseded by #5
    await act(async () => {
      step = 1;
      window.dispatchEvent(new Event("resize"));
      step = 2;
      window.dispatchEvent(new Event("resize"));
      step = 3;
      window.dispatchEvent(new Event("resize"));
      step = 4;
      window.dispatchEvent(new Event("resize"));
      await Promise.resolve();
    });

    expect(mockBridge.syncWindowBackdropBlur).toHaveBeenCalledTimes(3);

    // Resolve one in-flight IPC -> coalescer immediately dispatches frame #5 (width=460), skipping #4
    await act(async () => {
      pendingResolvers.shift()?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(sentSpecs).toEqual([
      { x: 260, width: 390 },
      { x: 250, width: 410 },
      { x: 240, width: 430 },
      { x: 225, width: 460 },
    ]);

    spyRect.mockRestore();
    spyBridge.mockRestore();
  });

  it("synchronously recalculates shifts and emits matching capsule blur rect when entries are added or removed mid-magnification", () => {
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

    const restCapsules = {
      three: { left: 100, top: 80, width: 260, height: 75, right: 360, bottom: 155 },
      four: { left: 64, top: 80, width: 332, height: 75, right: 396, bottom: 155 },
    };
    let currentRest = restCapsules.three;
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("gg-dock-glass-backing")) {
          const leftExpand = parseFloat(this.style.left || "0") || 0;
          const rightExpand = parseFloat(this.style.right || "0") || 0;
          return {
            left: currentRest.left + leftExpand,
            top: currentRest.top,
            width: currentRest.width - leftExpand - rightExpand,
            height: currentRest.height,
            right: currentRest.right - rightExpand,
            bottom: currentRest.bottom,
          } as DOMRect;
        }
        return currentRest as DOMRect;
      });

    const appA: DockRenderEntry = {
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
    const appB: DockRenderEntry = {
      type: "item",
      item: {
        ...appA.item,
        slotId: "run:notes",
        label: "Notes",
        isPinned: false,
      },
    };

    const onGlassCapsule = vi.fn();
    const { container, rerender } = render(
      <DockBar
        entries={[BASE_ENTRIES[0]!, appA, BASE_ENTRIES[1]!, BASE_ENTRIES[2]!]}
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
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );

    const capsule = container.querySelector(".gg-dock-capsule") as HTMLElement;
    act(() => {
      fireEvent.pointerEnter(capsule, { clientX: 200, clientY: 112 });
      flushFrames(20);
    });

    const backing = container.querySelector(".gg-dock-glass-backing") as HTMLElement;
    const expandBefore = Math.abs(parseFloat(backing.style.left || "0"));
    expect(expandBefore).toBeGreaterThan(10);

    // Dynamically insert a new running app while magnified WITHOUT waiting for a rAF tick
    currentRest = restCapsules.four;
    onGlassCapsule.mockClear();
    rerender(
      <DockBar
        entries={[BASE_ENTRIES[0]!, appA, appB, BASE_ENTRIES[1]!, BASE_ENTRIES[2]!]}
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
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );

    const immediateEmit = onGlassCapsule.mock.calls.at(-1)?.[0];
    const backingRect = backing.getBoundingClientRect();
    expect(immediateEmit).toEqual({
      x: Math.round(backingRect.left),
      y: Math.round(backingRect.top),
      width: Math.round(backingRect.width),
      height: Math.round(backingRect.height),
      radius: 28,
    });
    // FLIP starts from the previous visual width with zero discontinuity, then smoothly expands
    expect(immediateEmit.width).toBeGreaterThan(restCapsules.three.width);
    expect(immediateEmit.width).toBeLessThan(restCapsules.four.width + 20);

    act(() => {
      flushFrames(30);
    });
    const settledEmit = onGlassCapsule.mock.calls.at(-1)?.[0];
    const settledBackingRect = backing.getBoundingClientRect();
    expect(settledEmit.width).toBeGreaterThan(restCapsules.four.width);
    expect(settledEmit.width).toBe(Math.round(settledBackingRect.width));

    spyRect.mockRestore();
    spyCaf.mockRestore();
    spyRaf.mockRestore();
    spyPerf.mockRestore();
    vi.useRealTimers();
  });

  it("smoothly reorders horizontally without lifting, shrinks/expands on drag-out/pin/unpin, and pins external apps without launching", async () => {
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

    const restCapsules = {
      four: { left: 100, top: 800, width: 320, height: 83, right: 420, bottom: 883 },
      five: { left: 64, top: 800, width: 392, height: 83, right: 456, bottom: 883 },
    };
    let currentRest = restCapsules.four;
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("gg-dock-glass-backing")) {
          const leftExpand = parseFloat(this.style.left || "0") || 0;
          const rightExpand = parseFloat(this.style.right || "0") || 0;
          return {
            left: currentRest.left + leftExpand,
            top: currentRest.top,
            width: currentRest.width - leftExpand - rightExpand,
            height: currentRest.height,
            right: currentRest.right - rightExpand,
            bottom: currentRest.bottom,
          } as DOMRect;
        }
        return currentRest as DOMRect;
      });

    let nativeDropHandler: ((ev: { phase: "enter" | "over" | "drop" | "leave"; x: number; y: number; paths: string[] }) => void) | null =
      null;
    const baseBridge = createMockNativeBridge();
    const mockBridge = {
      ...baseBridge,
      isNative: true,
      onNativeFileDrop: vi.fn(async (cb) => {
        nativeDropHandler = cb;
        return () => {
          nativeDropHandler = null;
        };
      }),
    };
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    const makePinned = (id: string, label: string): DockRenderEntry => ({
      type: "item",
      item: {
        slotId: `pin:${id}`,
        kind: "app",
        section: "pinned",
        label,
        exePath: `C:\\Apps\\${id}.exe`,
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
    });

    const app1 = makePinned("safari", "Safari");
    const app2 = makePinned("notes", "Notes");
    const app3 = makePinned("code", "VS Code");
    const initialEntries: DockRenderEntry[] = [BASE_ENTRIES[0]!, app1, app2, BASE_ENTRIES[1]!, BASE_ENTRIES[2]!];

    const onClickSlot = vi.fn();
    const onReorderPinned = vi.fn();
    const onRemovePinned = vi.fn();
    const onPinExternalApps = vi.fn();
    const onDropFiles = vi.fn();
    const onGlassCapsule = vi.fn();

    const { container, rerender } = render(
      <DockBar
        entries={initialEntries}
        settings={{ ...BASE_SETTINGS, iconSize: 64, magnificationEnabled: false }}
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
        onClickSlot={onClickSlot}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={onDropFiles}
        onReorderPinned={onReorderPinned}
        onPinExternalApps={onPinExternalApps}
        onRemovePinned={onRemovePinned}
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );

    await act(async () => {
      await Promise.resolve();
    });

    const backing = container.querySelector(".gg-dock-glass-backing") as HTMLElement;
    const safariBtn = container.querySelector('button[aria-label="Safari"]') as HTMLElement;
    const notesSlot = container.querySelector('button[aria-label="Notes"]')?.parentElement as HTMLElement;

    // 1. Horizontal reorder without lifting: Safari dragged right over Notes
    act(() => {
      fireEvent.pointerDown(safariBtn, { button: 0, pointerId: 1, clientX: 220, clientY: 842 });
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 295, clientY: 840 });
      flushFrames(4);
    });

    expect(container.querySelector(".gg-dock-drag-gap")).toBeNull();
    const safariTile = safariBtn.querySelector(".gg-dock-tile") as HTMLElement;
    const safariYMatch = safariTile.style.transform.match(/translate3d\(-50%,\s*(-?[\d.]+)px/);
    expect(Math.abs(Number(safariYMatch?.[1] ?? 99))).toBeLessThan(8);

    const midNotesTx = Number(notesSlot.style.transform.match(/translate3d\((-?[\d.]+)px/)?.[1] ?? 0);
    expect(midNotesTx).toBeLessThan(0);
    expect(midNotesTx).toBeGreaterThan(-72); // Smooth spring mid-flight, not instant snap!

    act(() => {
      flushFrames(25);
    });
    const settledNotesTx = Number(notesSlot.style.transform.match(/translate3d\((-?[\d.]+)px/)?.[1] ?? 0);
    expect(settledNotesTx).toBeCloseTo(-72, 1);

    // Drag up past Remove threshold -> capsule smoothly shrinks
    act(() => {
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 295, clientY: 720 });
      flushFrames(8);
    });
    expect(container.querySelector(".gg-dock-remove-pill")?.textContent).toBe("Remove");
    const shrunkWidth = backing.getBoundingClientRect().width;
    expect(shrunkWidth).toBeLessThan(restCapsules.four.width);

    // Pull back down inside Dock -> capsule smoothly expands back, then release to commit reorder (no launch!)
    act(() => {
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 295, clientY: 842 });
      flushFrames(25);
      fireEvent.pointerUp(window, { pointerId: 1, clientX: 295, clientY: 842 });
      fireEvent.click(safariBtn);
      flushFrames(25);
    });
    expect(onReorderPinned).toHaveBeenCalledWith("pin:safari", 1);
    expect(onClickSlot).not.toHaveBeenCalled();

    // 2. External app drag-to-pin without launching
    expect(nativeDropHandler).toBeTruthy();
    await act(async () => {
      nativeDropHandler?.({
        phase: "enter",
        x: 240,
        y: 840,
        paths: ["C:\\Desktop\\VS Code.lnk"],
      });
      await Promise.resolve();
      await Promise.resolve();
      flushFrames(25);
    });
    const expandedDuringExternal = backing.getBoundingClientRect().width;
    expect(expandedDuringExternal).toBeGreaterThan(restCapsules.four.width + 60);

    // Live dragged icon preview is visible inside the Dock gap BEFORE LMB release (drop)
    const previewBeforeRelease = container.querySelector(
      '[data-testid="dock-external-drop-preview"]'
    ) as HTMLElement | null;
    expect(previewBeforeRelease).toBeTruthy();
    expect(Number(previewBeforeRelease?.style.opacity ?? 0)).toBeGreaterThan(0.8);
    const initialTransform = previewBeforeRelease?.style.transform ?? "";
    expect(initialTransform).toContain("translate3d(");

    // Moving cursor across pinned icons slides the preview icon smoothly while keeping it visible
    await act(async () => {
      nativeDropHandler?.({
        phase: "over",
        x: 360,
        y: 840,
        paths: [],
      });
      flushFrames(25);
    });
    expect(previewBeforeRelease?.style.transform).not.toBe(initialTransform);

    // Leave cancels cleanly, unmounts preview, and shrinks capsule back
    await act(async () => {
      nativeDropHandler?.({ phase: "leave", x: 0, y: 0, paths: [] });
      flushFrames(30);
    });
    expect(container.querySelector('[data-testid="dock-external-drop-preview"]')).toBeNull();
    expect(backing.getBoundingClientRect().width).toBeCloseTo(restCapsules.four.width, 0);

    // Enter -> Over -> Drop shows preview before drop, unmounts preview cleanly on drop, and pins app
    await act(async () => {
      nativeDropHandler?.({
        phase: "enter",
        x: 240,
        y: 840,
        paths: ["C:\\Desktop\\VS Code.lnk"],
      });
      await Promise.resolve();
      await Promise.resolve();
      flushFrames(20);
    });
    expect(container.querySelector('[data-testid="dock-external-drop-preview"]')).toBeTruthy();

    await act(async () => {
      nativeDropHandler?.({
        phase: "drop",
        x: 240,
        y: 840,
        paths: ["C:\\Desktop\\VS Code.lnk"],
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="dock-external-drop-preview"]')).toBeNull();
    expect(onPinExternalApps).toHaveBeenCalledTimes(1);
    expect(onDropFiles).not.toHaveBeenCalled();
    expect(onClickSlot).not.toHaveBeenCalled();

    // 3. Context-menu unpin shrinks capsule smoothly across frames
    currentRest = restCapsules.five;
    rerender(
      <DockBar
        entries={[BASE_ENTRIES[0]!, app1, app2, app3, BASE_ENTRIES[1]!, BASE_ENTRIES[2]!]}
        settings={{ ...BASE_SETTINGS, iconSize: 64, magnificationEnabled: false }}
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
        onClickSlot={onClickSlot}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={onDropFiles}
        onReorderPinned={onReorderPinned}
        onPinExternalApps={onPinExternalApps}
        onRemovePinned={onRemovePinned}
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );
    act(() => {
      flushFrames(30);
    });
    expect(backing.getBoundingClientRect().width).toBeCloseTo(restCapsules.five.width, 0);

    currentRest = restCapsules.four;
    rerender(
      <DockBar
        entries={initialEntries}
        settings={{ ...BASE_SETTINGS, iconSize: 64, magnificationEnabled: false }}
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
        onClickSlot={onClickSlot}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={onDropFiles}
        onReorderPinned={onReorderPinned}
        onPinExternalApps={onPinExternalApps}
        onRemovePinned={onRemovePinned}
        onGlassCapsuleRectChange={onGlassCapsule}
      />
    );
    const frame0ShrinkW = backing.getBoundingClientRect().width;
    expect(frame0ShrinkW).toBeGreaterThan(restCapsules.four.width + 40);
    act(() => {
      flushFrames(30);
    });
    expect(backing.getBoundingClientRect().width).toBeCloseTo(restCapsules.four.width, 0);

    spyBridge.mockRestore();
    spyRect.mockRestore();
    spyCaf.mockRestore();
    spyRaf.mockRestore();
    spyPerf.mockRestore();
    vi.useRealTimers();
  });

  it("opens HTML5 sandbox drag gap smoothly on dragover, shrinks on dragleave, and pins dropped app without launching", async () => {
    vi.useFakeTimers();
    let nowMs = 2000;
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

    const restRect = { left: 100, top: 800, width: 320, height: 83, right: 420, bottom: 883 };
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("gg-dock-glass-backing")) {
          const leftExpand = parseFloat(this.style.left || "0") || 0;
          const rightExpand = parseFloat(this.style.right || "0") || 0;
          return {
            left: restRect.left + leftExpand,
            top: restRect.top,
            width: restRect.width - leftExpand - rightExpand,
            height: restRect.height,
            right: restRect.right - rightExpand,
            bottom: restRect.bottom,
          } as DOMRect;
        }
        return restRect as DOMRect;
      });

    const mockBridge = createMockNativeBridge();
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    const makePinned = (id: string, label: string): DockRenderEntry => ({
      type: "item",
      item: {
        slotId: `pin:${id}`,
        kind: "app",
        section: "pinned",
        label,
        exePath: `C:\\Apps\\${id}.exe`,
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
    });

    const entries: DockRenderEntry[] = [
      BASE_ENTRIES[0]!,
      makePinned("safari", "Safari"),
      makePinned("notes", "Notes"),
      BASE_ENTRIES[1]!,
      BASE_ENTRIES[2]!,
    ];

    const onClickSlot = vi.fn();
    const onDropFiles = vi.fn();
    const onPinExternalApps = vi.fn();

    const { container } = render(
      <DockBar
        entries={entries}
        settings={{ ...BASE_SETTINGS, iconSize: 64, magnificationEnabled: false }}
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
        onClickSlot={onClickSlot}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={onDropFiles}
        onReorderPinned={() => {}}
        onPinExternalApps={onPinExternalApps}
        onRemovePinned={() => {}}
      />
    );

    const capsule = container.querySelector(".gg-dock-capsule") as HTMLElement;
    const backing = container.querySelector(".gg-dock-glass-backing") as HTMLElement;
    const notesSlot = container.querySelector('button[aria-label="Notes"]')?.parentElement as HTMLElement;

    const dispatchHtml5Drag = (
      kind: "dragEnter" | "dragOver" | "dragLeave" | "drop",
      clientX: number,
      clientY: number,
      dataTransfer: unknown,
      relatedTarget?: EventTarget
    ) => {
      const ev = new MouseEvent(kind.toLowerCase(), {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        relatedTarget,
      });
      Object.defineProperty(ev, "dataTransfer", {
        value: dataTransfer,
        configurable: true,
      });
      fireEvent(capsule, ev);
    };

    // 1. HTML5 dragenter + dragover opens gap smoothly without waiting for getData
    act(() => {
      dispatchHtml5Drag("dragEnter", 240, 840, { types: ["text/ggshell-app-path"], getData: () => "" });
      dispatchHtml5Drag("dragOver", 240, 840, { types: ["text/ggshell-app-path"], getData: () => "" });
      flushFrames(25);
    });

    expect(backing.getBoundingClientRect().width).toBeGreaterThan(restRect.width + 55);
    const notesShift = Number(notesSlot.style.transform.match(/translate3d\((-?[\d.]+)px/)?.[1] ?? 0);
    expect(notesShift).toBeGreaterThan(20);

    // 2. HTML5 dragleave outside capsule smoothly shrinks back
    act(() => {
      dispatchHtml5Drag("dragLeave", 240, 600, { types: [] }, document.body);
      flushFrames(30);
    });

    expect(backing.getBoundingClientRect().width).toBeCloseTo(restRect.width, 0);

    // 3. HTML5 drop pins external app without launching or treating as file drop
    await act(async () => {
      dispatchHtml5Drag("dragEnter", 240, 840, { types: ["text/ggshell-app-path"], getData: () => "" });
      dispatchHtml5Drag("dragOver", 240, 840, { types: ["text/ggshell-app-path"], getData: () => "" });
      flushFrames(12);
      dispatchHtml5Drag("drop", 240, 840, {
        types: ["text/ggshell-app-path"],
        getData: (mime: string) => (mime === "text/ggshell-app-path" ? "C:\\Desktop\\VS Code.lnk" : ""),
      });
      await Promise.resolve();
      await Promise.resolve();
      flushFrames(25);
    });

    expect(onPinExternalApps).toHaveBeenCalledTimes(1);
    expect(onClickSlot).not.toHaveBeenCalled();
    expect(onDropFiles).not.toHaveBeenCalled();

    spyBridge.mockRestore();
    spyRect.mockRestore();
    spyCaf.mockRestore();
    spyRaf.mockRestore();
    spyPerf.mockRestore();
    vi.useRealTimers();
  });

  it("allows dragging recent apps in the right section out of Dock to Remove with smooth shrink", () => {
    vi.useFakeTimers();
    let nowMs = 3000;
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

    const restRect = { left: 100, top: 800, width: 320, height: 83, right: 420, bottom: 883 };
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("gg-dock-glass-backing")) {
          const leftExpand = parseFloat(this.style.left || "0") || 0;
          const rightExpand = parseFloat(this.style.right || "0") || 0;
          return {
            left: restRect.left + leftExpand,
            top: restRect.top,
            width: restRect.width - leftExpand - rightExpand,
            height: restRect.height,
            right: restRect.right - rightExpand,
            bottom: restRect.bottom,
          } as DOMRect;
        }
        return restRect as DOMRect;
      });

    const recentItem: DockRenderEntry = {
      type: "item",
      item: {
        slotId: "recent:notes",
        kind: "app",
        section: "running",
        label: "Notes",
        exePath: "C:\\Apps\\notes.exe",
        aumid: "",
        args: "",
        iconKey: "notes",
        iconDataUrl: null,
        iconFullBleed: true,
        isPinned: false,
        isRecent: true,
        indicator: "none",
        isForeground: false,
        isFlashing: false,
        windows: [],
        pids: [],
      },
    };
    const pinnedItem: DockRenderEntry = {
      type: "item",
      item: {
        slotId: "pin:safari",
        kind: "app",
        section: "pinned",
        label: "Safari",
        exePath: "C:\\Apps\\safari.exe",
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

    const onClickSlot = vi.fn();
    const onRemovePinned = vi.fn();

    const { container } = render(
      <DockBar
        entries={[
          BASE_ENTRIES[0]!,
          pinnedItem,
          BASE_ENTRIES[1]!,
          recentItem,
          { type: "separator", id: "sep-right" },
          BASE_ENTRIES[2]!,
        ]}
        settings={{ ...BASE_SETTINGS, iconSize: 64, magnificationEnabled: false }}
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
        onClickSlot={onClickSlot}
        onOpenContextMenu={() => {}}
        onMenuAction={() => {}}
        onDropFiles={() => {}}
        onReorderPinned={() => {}}
        onRemovePinned={onRemovePinned}
      />
    );

    const backing = container.querySelector(".gg-dock-glass-backing") as HTMLElement;
    const notesBtn = container.querySelector('button[aria-label="Notes"]') as HTMLElement;

    // 1. Drag recent item upward past Remove threshold -> shows "Remove" and smoothly shrinks capsule
    act(() => {
      fireEvent.pointerDown(notesBtn, { button: 0, pointerId: 2, clientX: 300, clientY: 842 });
      fireEvent.pointerMove(window, { pointerId: 2, clientX: 300, clientY: 720 });
      flushFrames(20);
    });
    expect(container.querySelector(".gg-dock-remove-pill")?.textContent).toBe("Remove");
    expect(backing.getBoundingClientRect().width).toBeLessThan(restRect.width - 40);

    // 2. Pull back into Dock -> capsule smoothly expands back to rest width
    act(() => {
      fireEvent.pointerMove(window, { pointerId: 2, clientX: 300, clientY: 842 });
      flushFrames(25);
    });
    expect(backing.getBoundingClientRect().width).toBeCloseTo(restRect.width, 0);

    // 3. Drag up clear of Dock again and release -> removes recent item without launching
    act(() => {
      fireEvent.pointerMove(window, { pointerId: 2, clientX: 300, clientY: 710 });
      flushFrames(10);
      fireEvent.pointerUp(window, { pointerId: 2, clientX: 300, clientY: 710 });
      fireEvent.click(notesBtn);
      flushFrames(10);
    });

    expect(onRemovePinned).toHaveBeenCalledTimes(1);
    expect(onRemovePinned.mock.calls[0]?.[0]?.slotId).toBe("recent:notes");
    expect(onClickSlot).not.toHaveBeenCalled();

    spyRect.mockRestore();
    spyCaf.mockRestore();
    spyRaf.mockRestore();
    spyPerf.mockRestore();
    vi.useRealTimers();
  });

  it("suppresses bottom-edge reveal in fullscreen games while allowing Ctrl+] game overlay toggle and app switch cleanup", async () => {
    vi.useFakeTimers();
    const baseBridge = createMockNativeBridge();
    let cursorPos = { screenX: 960, screenY: 1079, altDown: false };
    let fsState = {
      isFullscreen: true,
      isMaximized: false,
      isD3dExclusive: false,
      qunsCode: 5,
      foregroundHwnd: 7777,
    };
    const overlayListeners = new Set<(active: boolean) => void>();
    const setGameDockOverlaySpy = vi.fn().mockImplementation(async (active: boolean) => {
      for (const fn of overlayListeners) fn(active);
      return active;
    });
    const activateWindowSpy = vi.fn().mockResolvedValue(undefined);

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
      syncWindowBackdropBlur: vi.fn().mockResolvedValue(undefined),
      getFullscreenState: vi.fn().mockImplementation(async () => ({ ...fsState })),
      getCursorAndModifiers: vi.fn().mockImplementation(async () => ({ ...cursorPos })),
      getGameDockOverlayState: vi.fn().mockResolvedValue(false),
      onGameDockOverlayChanged: vi.fn().mockImplementation(async (cb: (active: boolean) => void) => {
        overlayListeners.add(cb);
        return () => overlayListeners.delete(cb);
      }),
      setGameDockOverlay: setGameDockOverlaySpy,
      activateWindow: activateWindowSpy,
    };
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    const { container } = render(<DockWindowApp />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    // 1. Borderless fullscreen game active: bottom-edge hover must NOT reveal Dock
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    const shell = container.querySelector(".gg-dock-anchor") as HTMLElement;
    expect(shell.className).toContain("gg-dock-anchor--hidden");

    // 2. Normal maximized app (isFullscreen=false, isMaximized=true): bottom-edge hover DOES reveal Dock
    fsState = {
      isFullscreen: false,
      isMaximized: true,
      isD3dExclusive: false,
      qunsCode: 5,
      foregroundHwnd: 8888,
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(shell.className).not.toContain("gg-dock-anchor--hidden");

    // 3. Return to fullscreen game & move cursor away -> hides again; then trigger Ctrl+] overlay -> reveals Dock
    cursorPos = { screenX: 960, screenY: 500, altDown: false };
    fsState = {
      isFullscreen: true,
      isMaximized: false,
      isD3dExclusive: false,
      qunsCode: 5,
      foregroundHwnd: 7777,
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(shell.className).toContain("gg-dock-anchor--hidden");

    await act(async () => {
      for (const fn of overlayListeners) fn(true);
      await Promise.resolve();
    });
    expect(shell.className).not.toContain("gg-dock-anchor--hidden");

    // 4. Clicking an app while game overlay is active clears the shield without restoring game focus
    const terminalBtn = container.querySelector('button[aria-label="Terminal"]') as HTMLElement;
    expect(terminalBtn).toBeTruthy();
    await act(async () => {
      fireEvent.click(terminalBtn);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(setGameDockOverlaySpy).toHaveBeenCalledWith(false, false);
    expect(activateWindowSpy).toHaveBeenCalled();

    spyBridge.mockRestore();
    vi.useRealTimers();
  });

  it("queues a finite attention bounce burst per flash rising edge and clears immediately when dismissed", () => {
    const state = {
      wasFlashing: false,
      flashHopsRemaining: 0,
      hopping: false,
      nextHopAt: 9999,
    };

    // 1. Idle -> flashing queues exactly `count` (2) hops and schedules the first immediately
    syncAttentionBounceQueue(state, true, 1000, 2);
    expect(state.wasFlashing).toBe(true);
    expect(state.flashHopsRemaining).toBe(2);
    expect(state.nextHopAt).toBe(1000);

    // 2. Staying flashing while hops are consumed must NOT re-queue indefinitely
    state.flashHopsRemaining = 1;
    state.hopping = true;
    state.nextHopAt = 1840;
    syncAttentionBounceQueue(state, true, 1500, 2);
    expect(state.flashHopsRemaining).toBe(1);
    expect(state.nextHopAt).toBe(1840);

    state.flashHopsRemaining = 0;
    state.hopping = false;
    syncAttentionBounceQueue(state, true, 2600, 2);
    expect(state.flashHopsRemaining).toBe(0);

    // 3. Clearing flash cancels any remaining hops and rearms for the next distinct flash
    syncAttentionBounceQueue(state, true, 3000, 2);
    state.flashHopsRemaining = 2;
    syncAttentionBounceQueue(state, false, 3100, 2);
    expect(state.wasFlashing).toBe(false);
    expect(state.flashHopsRemaining).toBe(0);

    syncAttentionBounceQueue(state, true, 4200, 2);
    expect(state.wasFlashing).toBe(true);
    expect(state.flashHopsRemaining).toBe(2);
    expect(state.nextHopAt).toBe(4200);
  });

  it("renders the macOS 27 Golden Gate Trash icon image unplated inside .gg-dock-trash-frame", () => {
    const { container } = render(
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
      />,
    );

    const trashFrame = container.querySelector(".gg-dock-trash-frame");
    expect(trashFrame).toBeTruthy();
    expect(trashFrame?.classList.contains("gg-squircle-icon--plated")).toBe(false);

    const trashImg = trashFrame?.querySelector("img.gg-dock-trash-img") as HTMLImageElement | null;
    expect(trashImg).toBeTruthy();
    expect(trashImg?.getAttribute("data-trash-state")).toBe("empty");
    expect(trashImg?.getAttribute("src")).toBeTruthy();
  });

  it("renders the macOS 27 Golden Gate Finder icon image unplated inside .gg-dock-finder-frame", () => {
    const { container } = render(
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
      />,
    );

    const finderFrame = container.querySelector(".gg-dock-finder-frame");
    expect(finderFrame).toBeTruthy();
    expect(finderFrame?.classList.contains("gg-squircle-icon--plated")).toBe(false);

    const finderImg = finderFrame?.querySelector("img.gg-dock-finder-img") as HTMLImageElement | null;
    expect(finderImg).toBeTruthy();
    expect(finderImg?.getAttribute("data-finder-icon")).toBe("macos27");
    expect(finderImg?.getAttribute("src")).toBeTruthy();
  });

  it("switches Trash icon between empty and full states and renders Empty Trash in DockContextMenu", async () => {
    const emptySrc = (() => {
      const { container } = render(
        <DockBar
          entries={BASE_ENTRIES}
          settings={BASE_SETTINGS}
          slider={0.5}
          theme="dark"
          reduceTransparency={false}
          reduceMotion={true}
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
      return (container.querySelector("img.gg-dock-trash-img") as HTMLImageElement).getAttribute("src");
    })();
    cleanup();

    const fullEntries: DockRenderEntry[] = BASE_ENTRIES.map((e) =>
      e.type === "item" && e.item.kind === "trash"
        ? { type: "item", item: { ...e.item, trashFull: true } }
        : e,
    );
    const { container: fullContainer } = render(
      <DockBar
        entries={fullEntries}
        settings={BASE_SETTINGS}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={true}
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
    const fullImg = fullContainer.querySelector("img.gg-dock-trash-img") as HTMLImageElement;
    expect(fullImg.getAttribute("data-trash-state")).toBe("full");
    expect(fullImg.getAttribute("src")).toContain("trash-full");
    expect(fullImg.getAttribute("src")).not.toBe(emptySrc);
    cleanup();

    // Trash empty context menu -> Empty Trash... disabled
    const onActionEmpty = vi.fn();
    const { getAllByRole: getRowsEmpty } = render(
      <DockContextMenu
        payload={{
          slotId: "trash",
          appLabel: "Trash",
          kind: "trash",
          exePath: "shell:RecycleBinFolder",
          aumid: "",
          args: "",
          isPinned: true,
          isRunning: false,
          isBackgroundOnly: false,
          pids: [],
          windows: [],
          openAtLogin: false,
          trashHasItems: false,
          anchorScreenX: 600,
          anchorScreenY: 800,
          position: "bottom",
        }}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={true}
        onAction={onActionEmpty}
        onDismiss={() => {}}
      />,
    );
    const emptyRows = getRowsEmpty("menuitem") as HTMLButtonElement[];
    expect(emptyRows).toHaveLength(2);
    expect(emptyRows[0]?.disabled).toBe(false);
    expect(emptyRows[1]?.disabled).toBe(true);
    cleanup();

    // Trash full context menu -> Empty Trash... enabled, danger-styled, and dispatches empty-trash
    vi.useFakeTimers();
    const onActionFull = vi.fn();
    const onDismissFull = vi.fn();
    const { getAllByRole: getRowsFull } = render(
      <DockContextMenu
        payload={{
          slotId: "trash",
          appLabel: "Trash",
          kind: "trash",
          exePath: "shell:RecycleBinFolder",
          aumid: "",
          args: "",
          isPinned: true,
          isRunning: false,
          isBackgroundOnly: false,
          pids: [],
          windows: [],
          openAtLogin: false,
          trashHasItems: true,
          anchorScreenX: 600,
          anchorScreenY: 800,
          position: "bottom",
        }}
        slider={0.5}
        theme="dark"
        reduceTransparency={false}
        reduceMotion={true}
        onAction={onActionFull}
        onDismiss={onDismissFull}
      />,
    );
    const fullRows = getRowsFull("menuitem") as HTMLButtonElement[];
    expect(fullRows).toHaveLength(2);
    expect(fullRows[1]?.disabled).toBe(false);
    expect(fullRows[1]?.classList.contains("is-danger")).toBe(true);
    fireEvent.click(fullRows[1]!);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(onActionFull).toHaveBeenCalledWith({
      slotId: "trash",
      action: "empty-trash",
      hwnd: undefined,
    });
    expect(onDismissFull).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("allows dragging Dock icons across the full sandbox viewport and flips Remove pill below near top edge", () => {
    vi.useFakeTimers();
    let nowMs = 5000;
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

    const origInnerW = window.innerWidth;
    const origInnerH = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { value: 1920, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 1080, configurable: true });

    const capRect = { left: 760, top: 997, width: 400, height: 83, right: 1160, bottom: 1080 };
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("gg-dock-glass-backing")) {
          const leftExpand = parseFloat(this.style.left || "0") || 0;
          const rightExpand = parseFloat(this.style.right || "0") || 0;
          return {
            left: capRect.left + leftExpand,
            top: capRect.top,
            width: capRect.width - leftExpand - rightExpand,
            height: capRect.height,
            right: capRect.right - rightExpand,
            bottom: capRect.bottom,
          } as DOMRect;
        }
        return capRect as DOMRect;
      });

    const safariEntry: DockRenderEntry = {
      type: "item",
      item: {
        slotId: "pin:safari",
        kind: "app",
        section: "pinned",
        label: "Safari",
        exePath: "C:\\Apps\\safari.exe",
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

    const initialEntries: DockRenderEntry[] = [
      BASE_ENTRIES[0]!,
      safariEntry,
      { type: "separator", id: "sep-left" },
      BASE_ENTRIES[2]!,
    ];

    const onRemovePinned = vi.fn();
    const { container } = render(
      <DockBar
        entries={initialEntries}
        settings={{ ...BASE_SETTINGS, iconSize: 64, magnificationEnabled: false }}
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
        onRemovePinned={onRemovePinned}
      />
    );

    const safariBtn = container.querySelector('button[aria-label="Safari"]') as HTMLElement;
    const safariTile = safariBtn.querySelector(".gg-dock-tile") as HTMLElement;

    act(() => {
      fireEvent.pointerDown(safariBtn, { button: 0, pointerId: 11, clientX: 890, clientY: 1037 });
      fireEvent.pointerMove(window, { pointerId: 11, clientX: 890, clientY: 20 });
      flushFrames(8);
    });

    const yMatch = safariTile.style.transform.match(/translate3d\(-50%,\s*(-?[\d.]+)px/);
    expect(Number(yMatch?.[1] ?? 0)).toBeLessThan(-900);
    const removePill = container.querySelector(".gg-dock-remove-pill");
    expect(removePill).toBeTruthy();
    expect(removePill?.classList.contains("gg-dock-remove-pill--below")).toBe(true);

    act(() => {
      fireEvent.pointerUp(window, { pointerId: 11, clientX: 890, clientY: 20 });
    });
    expect(onRemovePinned).toHaveBeenCalledWith(safariEntry.item, 890, 44, false);

    Object.defineProperty(window, "innerWidth", { value: origInnerW, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: origInnerH, configurable: true });
    spyRect.mockRestore();
    spyCaf.mockRestore();
    spyRaf.mockRestore();
    spyPerf.mockRestore();
    vi.useRealTimers();
  });

  it("keeps Dock HWND stationary during native drag and drives floating drag ghost across the full monitor", async () => {
    vi.useFakeTimers();
    let nowMs = 7000;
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

    const origInnerW = window.innerWidth;
    const origInnerH = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { value: 1920, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 297, configurable: true });

    const capRect = { left: 660, top: 214, width: 600, height: 83, right: 1260, bottom: 297 };
    const spyRect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("gg-dock-glass-backing")) {
          const leftExpand = parseFloat(this.style.left || "0") || 0;
          const rightExpand = parseFloat(this.style.right || "0") || 0;
          return {
            left: capRect.left + leftExpand,
            top: capRect.top,
            width: capRect.width - leftExpand - rightExpand,
            height: capRect.height,
            right: capRect.right - rightExpand,
            bottom: capRect.bottom,
          } as DOMRect;
        }
        return capRect as DOMRect;
      });

    const ghostReadyListeners = new Set<(seq: number) => void>();
    const ensureDockOverlaySpy = vi.fn().mockResolvedValue(undefined);
    const openGhostSpy = vi.fn().mockResolvedValue(42);
    const setGhostVisibleSpy = vi.fn().mockResolvedValue(undefined);
    const moveGhostSpy = vi.fn().mockResolvedValue(undefined);
    const updateGhostSpy = vi.fn().mockResolvedValue(undefined);
    const closeGhostSpy = vi.fn().mockResolvedValue(undefined);

    const baseBridge = createMockNativeBridge();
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
          workBottom: 1080,
          dpiX: 96,
          dpiY: 96,
          isPrimary: true,
          wallpaperPosition: 0,
          bgColorRgb: 0,
        },
      ]),
      enumerateWindows: vi.fn().mockResolvedValue([
        {
          hwnd: 5001,
          pid: 9101,
          title: "Untitled - Notepad",
          exePath: "C:\\Windows\\System32\\notepad.exe",
          aumid: "",
          isMinimized: false,
          isForeground: false,
          isFlashing: false,
          isUwp: false,
          iconDataUrl: null,
          iconFullBleed: true,
        },
      ]),
      getFullscreenState: vi.fn().mockResolvedValue({
        isFullscreen: false,
        isMaximized: false,
        isD3dExclusive: false,
        qunsCode: 5,
        foregroundHwnd: 0,
      }),
      ensureDockOverlayWindow: ensureDockOverlaySpy,
      setWindowClickThroughRects: vi.fn().mockResolvedValue(undefined),
      syncWindowBackdropBlur: vi.fn().mockResolvedValue(undefined),
      openDockDragGhost: openGhostSpy,
      setDockDragGhostVisible: setGhostVisibleSpy,
      moveDockDragGhost: moveGhostSpy,
      updateDockDragGhost: updateGhostSpy,
      closeDockDragGhost: closeGhostSpy,
      onDockDragGhostReady: vi.fn().mockImplementation(async (cb: (seq: number) => void) => {
        ghostReadyListeners.add(cb);
        return () => ghostReadyListeners.delete(cb);
      }),
    };
    const spyBridge = vi.spyOn(bridgeModule, "getNativeBridge").mockReturnValue(mockBridge);

    const { container } = render(<DockWindowApp />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      flushFrames(4);
    });

    expect(ensureDockOverlaySpy).toHaveBeenCalledTimes(1);
    expect(ensureDockOverlaySpy).toHaveBeenCalledWith(true, {
      left: 0,
      top: 783,
      width: 1920,
      height: 297,
    });

    // 1. Start internal drag on pinned Safari -> opens cloaked ghost without resizing Dock HWND
    const safariBtn = container.querySelector('button[aria-label="Safari"]') as HTMLElement;
    const safariSlot = safariBtn.parentElement as HTMLElement;
    await act(async () => {
      fireEvent.pointerDown(safariBtn, { button: 0, pointerId: 21, clientX: 800, clientY: 254 });
      fireEvent.pointerMove(window, { pointerId: 21, clientX: 800, clientY: -750 });
      await Promise.resolve();
    });
    expect(ensureDockOverlaySpy).toHaveBeenCalledTimes(1);
    expect(openGhostSpy).toHaveBeenCalledTimes(1);

    // Ghost becomes ready -> reveals floating ghost, hides inline slot (opacity 0), moves to top of monitor & flips pill below
    await act(async () => {
      ghostReadyListeners.forEach((cb) => cb(42));
      flushFrames(4);
      await Promise.resolve();
    });
    expect(setGhostVisibleSpy).toHaveBeenCalledWith(42, true, expect.any(Number), expect.any(Number));
    expect(safariSlot.style.opacity).toBe("0");
    const lastVisY = setGhostVisibleSpy.mock.calls.at(-1)?.[3] as number;
    expect(lastVisY).toBeLessThanOrEqual(45);
    expect(updateGhostSpy).toHaveBeenCalledWith(42, true, true, false);

    // 2. Release to remove -> triggers poof inside Popover ghost without local Dock poof
    await act(async () => {
      fireEvent.pointerUp(window, { pointerId: 21, clientX: 800, clientY: -750 });
      await Promise.resolve();
    });
    expect(updateGhostSpy).toHaveBeenCalledWith(42, false, false, true);
    expect(container.querySelector(".gg-poof-layer")).toBeNull();
    expect(ensureDockOverlaySpy).toHaveBeenCalledTimes(1);

    // 3. Running unpinned app (Notepad) dragged high and released -> flies back via moveDockDragGhost and closes ghost
    openGhostSpy.mockResolvedValueOnce(43);
    setGhostVisibleSpy.mockClear();
    moveGhostSpy.mockClear();
    closeGhostSpy.mockClear();

    const notepadBtn = container.querySelector('button[aria-label="Notepad"]') as HTMLElement;
    const notepadSlot = notepadBtn.parentElement as HTMLElement;
    await act(async () => {
      fireEvent.pointerDown(notepadBtn, { button: 0, pointerId: 22, clientX: 1120, clientY: 254 });
      fireEvent.pointerMove(window, { pointerId: 22, clientX: 1120, clientY: -400 });
      await Promise.resolve();
      ghostReadyListeners.forEach((cb) => cb(43));
      flushFrames(4);
      await Promise.resolve();
    });
    expect(setGhostVisibleSpy).toHaveBeenCalledWith(43, true, expect.any(Number), expect.any(Number));
    expect(notepadSlot.style.opacity).toBe("0");

    await act(async () => {
      fireEvent.pointerUp(window, { pointerId: 22, clientX: 1120, clientY: -400 });
      flushFrames(3);
      await Promise.resolve();
    });
    expect(moveGhostSpy).toHaveBeenCalled();

    await act(async () => {
      flushFrames(40);
      await Promise.resolve();
    });
    expect(closeGhostSpy).toHaveBeenCalledWith(43);
    expect(notepadSlot.style.opacity).not.toBe("0");
    expect(ensureDockOverlaySpy).toHaveBeenCalledTimes(1);

    Object.defineProperty(window, "innerWidth", { value: origInnerW, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: origInnerH, configurable: true });
    spyBridge.mockRestore();
    spyRect.mockRestore();
    spyCaf.mockRestore();
    spyRaf.mockRestore();
    spyPerf.mockRestore();
    vi.useRealTimers();
  });
});
