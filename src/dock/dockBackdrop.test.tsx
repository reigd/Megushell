import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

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
import { DockBar } from "./DockBar";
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
});
