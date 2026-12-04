import { describe, expect, it } from "vitest";
import {
  FINDER_SLOT_ID,
  TRASH_SLOT_ID,
  buildContextMenuPayload,
  buildDockEntries,
  canonicalizeHelperExePath,
  computeDockClickThroughRects,
  computeDockDragShifts,
  computeDockMagnificationShifts,
  computeDockOverlayWindowBounds,
  computeDockRestCenters,
  computeDragTargetPinnedIndex,
  computeDragVisualCrossOffset,
  computeExternalPinGapCenter,
  decideDockClickAction,
  isDragClearOfDock,
  isLikelyPinnableAppPath,
  matchesExactPinRecord,
  recordRecentApp,
  reorderPinnedList,
  resolveDockMagnificationFocusOffset,
  resolveHoveredDockSlot,
} from "./dockLayout";
import {
  DOCK_METRICS,
  computeDockMagnificationArchLift,
  computeDockMagnificationScale,
} from "../design/dock.tokens";
import type { DockPersistedConfig, TrackedWindow } from "../shared/ipc/types";

function makeBaseConfig(): DockPersistedConfig {
  return {
    version: 1,
    pinnedApps: [
      {
        id: "browser",
        label: "Safari",
        exePath: "C:\\Program Files\\GGBrowser\\browser.exe",
        aumid: "",
        args: "",
        iconFullBleed: true,
      },
      {
        id: "terminal",
        label: "Terminal",
        exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
        aumid: "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
        args: "",
        iconFullBleed: true,
      },
      {
        id: "music",
        label: "Music",
        exePath: "C:\\Program Files\\GGMusic\\music.exe",
        aumid: "",
        args: "",
        iconFullBleed: true,
      },
    ],
    recentApps: [
      {
        id: "r1",
        label: "R1",
        exePath: "C:\\Apps\\r1.exe",
        aumid: "",
        args: "",
        iconFullBleed: true,
        lastUsedMs: 100,
      },
      {
        id: "r2",
        label: "R2",
        exePath: "C:\\Apps\\r2.exe",
        aumid: "",
        args: "",
        iconFullBleed: true,
        lastUsedMs: 200,
      },
      {
        id: "r3",
        label: "R3",
        exePath: "C:\\Apps\\r3.exe",
        aumid: "",
        args: "",
        iconFullBleed: true,
        lastUsedMs: 300,
      },
      {
        id: "r4",
        label: "R4",
        exePath: "C:\\Apps\\r4.exe",
        aumid: "",
        args: "",
        iconFullBleed: true,
        lastUsedMs: 400,
      },
    ],
    settings: {
      iconSize: 64,
      magnificationEnabled: false,
      magnifiedSize: 96,
      position: "bottom",
      minimizeEffect: "scale",
      animateOpeningApplications: true,
      autoHide: false,
      showIndicators: true,
      showSuggestedAndRecentApps: true,
    },
  };
}

function makeWindow(partial: Partial<TrackedWindow> & { hwnd: number }): TrackedWindow {
  return {
    pid: partial.hwnd + 1000,
    title: "Window",
    exePath: "C:\\Windows\\System32\\notepad.exe",
    aumid: "",
    isMinimized: false,
    isForeground: false,
    isFlashing: false,
    isUwp: false,
    iconDataUrl: null,
    ...partial,
  };
}

describe("Dock layout order & matching", () => {
  it("orders Finder, Pinned | Running Unpinned & max 3 Recents | Trash", () => {
    const config = makeBaseConfig();
    const entries = buildDockEntries({
      config,
      windows: [
        makeWindow({
          hwnd: 1,
          title: "File Explorer",
          exePath: "C:\\Windows\\explorer.exe",
          aumid: "Microsoft.Windows.Explorer",
          isForeground: true,
        }),
        makeWindow({
          hwnd: 2,
          title: "Terminal",
          exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
          aumid: "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
        }),
        makeWindow({
          hwnd: 3,
          title: "Notepad 1",
          exePath: "C:\\Windows\\System32\\notepad.exe",
        }),
        makeWindow({
          hwnd: 4,
          title: "Notepad 2",
          exePath: "C:\\Windows\\System32\\notepad.exe",
        }),
      ],
      backgroundProcesses: [
        { pid: 9001, exePath: "C:\\Program Files\\GGMusic\\music.exe", name: "Music" },
      ],
    });

    const ids = entries.map((e) => (e.type === "separator" ? e.id : e.item.slotId));
    expect(ids).toEqual([
      FINDER_SLOT_ID,
      "pin:browser",
      "pin:terminal",
      "pin:music",
      "sep-left",
      "run:exe:c:\\windows\\system32\\notepad.exe",
      "recent:r4",
      "recent:r3",
      "recent:r2",
      "sep-right",
      TRASH_SLOT_ID,
    ]);

    const musicEntry = entries.find((e) => e.type === "item" && e.item.slotId === "pin:music");
    expect(musicEntry?.type === "item" && musicEntry.item.indicator).toBe("background");

    const notepadEntry = entries.find(
      (e) => e.type === "item" && e.item.slotId === "run:exe:c:\\windows\\system32\\notepad.exe"
    );
    expect(notepadEntry?.type === "item" && notepadEntry.item.windows.length).toBe(2);
  });

  it("hides recent apps and redundant separator when toggle disabled and no unpinned apps run", () => {
    const config = makeBaseConfig();
    config.settings.showSuggestedAndRecentApps = false;

    const entries = buildDockEntries({
      config,
      windows: [],
      backgroundProcesses: [],
    });

    expect(entries.some((e) => e.type === "separator" && e.id === "sep-left")).toBe(false);
    expect(entries.some((e) => e.type === "separator" && e.id === "sep-right")).toBe(true);
    expect(entries.some((e) => e.type === "item" && e.item.isRecent)).toBe(false);
  });

  it("never creates standalone bg: slots for unpinned background-only processes while keeping background indicators on pinned/recent apps", () => {
    const config = makeBaseConfig();
    const entries = buildDockEntries({
      config,
      windows: [],
      backgroundProcesses: [
        { pid: 9001, exePath: "C:\\Program Files\\GGMusic\\music.exe", name: "Music" },
        { pid: 9002, exePath: "C:\\Apps\\r4.exe", name: "R4" },
        { pid: 9003, exePath: "C:\\Program Files\\NVIDIA Corporation\\NvContainer\\nvcontainer.exe", name: "Nvcontainer" },
        { pid: 9004, exePath: "C:\\Program Files\\nodejs\\node.exe", name: "Node" },
        { pid: 9005, exePath: "C:\\Windows\\SystemApps\\CrossDeviceService.exe", name: "CrossDeviceService" },
      ],
    });

    const itemSlots = entries
      .filter((e): e is Extract<typeof e, { type: "item" }> => e.type === "item")
      .map((e) => e.item);

    expect(itemSlots.some((s) => s.slotId.startsWith("bg:"))).toBe(false);
    expect(itemSlots.some((s) => s.label === "Nvcontainer" || s.label === "Node")).toBe(false);

    const pinnedMusic = itemSlots.find((s) => s.slotId === "pin:music");
    expect(pinnedMusic?.indicator).toBe("background");
    expect(pinnedMusic?.pids).toEqual([9001]);

    const recentR4 = itemSlots.find((s) => s.slotId === "recent:r4");
    expect(recentR4?.indicator).toBe("background");
    expect(recentR4?.pids).toEqual([9002]);
  });
});

describe("Dock click rules & drag behavior", () => {
  it("never minimizes a foreground app on click and activates minimized/inactive apps", () => {
    const config = makeBaseConfig();
    const entries = buildDockEntries({
      config,
      windows: [
        makeWindow({
          hwnd: 10,
          exePath: "C:\\Program Files\\GGBrowser\\browser.exe",
          isForeground: true,
          isMinimized: false,
        }),
        makeWindow({
          hwnd: 11,
          exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
          aumid: "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
          isForeground: false,
          isMinimized: true,
        }),
      ],
      backgroundProcesses: [],
    });

    const browser = entries.find((e) => e.type === "item" && e.item.slotId === "pin:browser");
    const terminal = entries.find((e) => e.type === "item" && e.item.slotId === "pin:terminal");
    const music = entries.find((e) => e.type === "item" && e.item.slotId === "pin:music");

    expect(browser?.type === "item" && decideDockClickAction(browser.item)).toEqual({ type: "noop" });
    expect(terminal?.type === "item" && decideDockClickAction(terminal.item)).toEqual({
      type: "activate",
      hwnd: 11,
    });
    expect(music?.type === "item" && decideDockClickAction(music.item)).toEqual({ type: "launch" });
  });

  it("reorders pinned apps, caps recents at 3, and detects drag-out removal zone on bottom/left/right", () => {
    const config = makeBaseConfig();
    const reordered = reorderPinnedList(config.pinnedApps, 0, 2);
    expect(reordered.map((p) => p.id)).toEqual(["terminal", "music", "browser"]);

    const capped = recordRecentApp(
      config.recentApps,
      { id: "r5", label: "R5", exePath: "C:\\Apps\\r5.exe", aumid: "", args: "", iconFullBleed: true },
      999
    );
    expect(capped.length).toBe(3);
    expect(capped[0]?.id).toBe("r5");

    const rect = { left: 400, top: 800, right: 900, bottom: 880 };
    expect(isDragClearOfDock(600, 780, rect, "bottom", 64)).toBe(false);
    expect(isDragClearOfDock(600, 740, rect, "bottom", 64)).toBe(true);
    expect(isDragClearOfDock(960, 500, { left: 8, top: 200, right: 88, bottom: 700 }, "left", 64)).toBe(true);
    expect(isDragClearOfDock(1300, 500, { left: 1380, top: 200, right: 1460, bottom: 700 }, "right", 64)).toBe(true);
  });

  it("computes symmetric transform-only magnification shifts with exact adjacent gaps", () => {
    const config = makeBaseConfig();
    const entries = buildDockEntries({ config, windows: [], backgroundProcesses: [] });
    const items = entries.filter((e) => e.type === "item");
    const sizes = new Map<string, number>();
    for (const e of items) {
      if (e.type === "item") sizes.set(e.item.slotId, 64);
    }
    const mid = items[1];
    if (!mid || mid.type !== "item") throw new Error("expected middle item");
    sizes.set(mid.item.slotId, 96); // +32px growth

    const layout = computeDockMagnificationShifts(entries, 64, 500, sizes);
    expect(layout.totalDelta).toBeCloseTo(32, 3);
    expect(layout.backingScale).toBeCloseTo(532 / 500, 5);
    const first = items[0];
    const third = items[2];
    if (first?.type !== "item" || third?.type !== "item") throw new Error("expected neighbors");
    expect(layout.itemShifts.get(first.item.slotId)).toBeCloseTo(-16, 3);
    expect(layout.itemShifts.get(mid.item.slotId)).toBeCloseTo(0, 3);
    expect(layout.itemShifts.get(third.item.slotId)).toBeCloseTo(16, 3);
  });

  it("inverts fisheye shifts cleanly for outer edge slots and sustains continuous hover across gaps", () => {
    const config = makeBaseConfig();
    const entries = buildDockEntries({ config, windows: [], backgroundProcesses: [] });
    const baseSize = 64;
    const peakSize = 104;
    const { restCenters, separatorRestCenters, restOuterSpan } = computeDockRestCenters(
      entries,
      baseSize
    );

    const checkOuterSlot = (slotId: string) => {
      const restC = restCenters.get(slotId)!;
      const steadySizes = new Map<string, number>();
      for (const e of entries) {
        if (e.type !== "item") continue;
        const c = restCenters.get(e.item.slotId)!;
        steadySizes.set(
          e.item.slotId,
          baseSize * computeDockMagnificationScale(restC - c, baseSize, peakSize, true)
        );
      }
      const shifts = computeDockMagnificationShifts(entries, baseSize, restOuterSpan, steadySizes);
      const shiftedScreenOffset = restC + (shifts.itemShifts.get(slotId) ?? 0);

      const focus = resolveDockMagnificationFocusOffset(
        entries,
        shiftedScreenOffset,
        baseSize,
        peakSize,
        true
      );
      expect(focus).toBeCloseTo(restC, 0);
      expect(computeDockMagnificationScale(focus - restC, baseSize, peakSize, true)).toBeCloseTo(
        peakSize / baseSize,
        3
      );
    };

    checkOuterSlot(FINDER_SLOT_ID);
    checkOuterSlot(TRASH_SLOT_ID);

    // Continuous hover across an 8px inter-icon gap between Finder and Browser
    const flatSizes = new Map<string, number>();
    for (const e of entries) {
      if (e.type === "item") flatSizes.set(e.item.slotId, baseSize);
    }
    const flatShifts = computeDockMagnificationShifts(entries, baseSize, restOuterSpan, flatSizes);
    const finderCenter = restCenters.get(FINDER_SLOT_ID)!;
    const browserCenter = restCenters.get("pin:browser")!;
    const gapMid = (finderCenter + browserCenter) * 0.5;

    const gapHover = resolveHoveredDockSlot({
      entries,
      restCenters,
      separatorRestCenters,
      itemShifts: flatShifts.itemShifts,
      separatorShifts: flatShifts.separatorShifts,
      itemSizes: flatSizes,
      baseSize,
      restOuterSpan,
      totalDelta: flatShifts.totalDelta,
      pointerOffsetPx: gapMid - 1,
      inwardCrossPastCapsulePx: 0,
    });
    expect(gapHover.withinLocalEnvelope).toBe(true);
    expect(gapHover.slotId).toBe(FINDER_SLOT_ID);

    // Separator clears hovered slot while staying inside capsule envelope
    const sepRight = separatorRestCenters.get("sep-right")!;
    const sepHover = resolveHoveredDockSlot({
      entries,
      restCenters,
      separatorRestCenters,
      itemShifts: flatShifts.itemShifts,
      separatorShifts: flatShifts.separatorShifts,
      itemSizes: flatSizes,
      baseSize,
      restOuterSpan,
      totalDelta: flatShifts.totalDelta,
      pointerOffsetPx: sepRight,
      inwardCrossPastCapsulePx: 0,
    });
    expect(sepHover.withinLocalEnvelope).toBe(true);
    expect(sepHover.slotId).toBeNull();

    // Moving into open desktop above unmagnified icons exits the local hit envelope
    const aboveUnmagnified = resolveHoveredDockSlot({
      entries,
      restCenters,
      separatorRestCenters,
      itemShifts: flatShifts.itemShifts,
      separatorShifts: flatShifts.separatorShifts,
      itemSizes: flatSizes,
      baseSize,
      restOuterSpan,
      totalDelta: flatShifts.totalDelta,
      pointerOffsetPx: finderCenter,
      inwardCrossPastCapsulePx: 30,
    });
    expect(aboveUnmagnified.withinLocalEnvelope).toBe(false);
    expect(aboveUnmagnified.slotId).toBeNull();
  });

  it("identifies likely pinnable app paths, matches exact pins, and keeps drag rail smooth", () => {
    expect(isLikelyPinnableAppPath("C:\\Apps\\Code.exe")).toBe(true);
    expect(isLikelyPinnableAppPath("C:\\Desktop\\My App.lnk")).toBe(true);
    expect(isLikelyPinnableAppPath("C:\\Desktop\\Game.url")).toBe(true);
    expect(isLikelyPinnableAppPath("C:\\Desktop\\Tool.appref-ms")).toBe(true);
    expect(isLikelyPinnableAppPath("C:\\Windows\\explorer.exe")).toBe(false);
    expect(isLikelyPinnableAppPath("C:\\Docs\\report.pdf")).toBe(false);
    expect(isLikelyPinnableAppPath("C:\\Docs\\readme.txt")).toBe(false);

    expect(
      matchesExactPinRecord(
        { exePath: "C:\\Program Files\\Chrome\\chrome.exe", aumid: "", args: "--app-id=1" },
        { exePath: "C:\\Program Files\\Chrome\\chrome.exe", aumid: "", args: "--app-id=2" }
      )
    ).toBe(false);
    expect(
      matchesExactPinRecord(
        { exePath: "C:\\Program Files\\Chrome\\chrome.exe", aumid: "", args: "--app-id=1" },
        { exePath: "c:/program files/chrome/chrome.exe", aumid: "", args: "--app-id=1" }
      )
    ).toBe(true);

    // Rail deadzone keeps horizontal drags planted, then smoothsteps upward
    const rail = computeDragVisualCrossOffset({ rawCrossLiftPx: 10, removeThresholdPx: 50 });
    expect(rail.liftProgress).toBe(0);
    expect(rail.visualCrossLiftPx).toBeCloseTo(3 + 10 * 0.14, 3);

    const lifted = computeDragVisualCrossOffset({ rawCrossLiftPx: 55, removeThresholdPx: 50 });
    expect(lifted.liftProgress).toBe(1);
    expect(lifted.visualCrossLiftPx).toBeCloseTo(55, 3);

    // Reorder hysteresis prevents jitter at exact midpoint
    const centers = [-108, -36, 36, 108];
    expect(
      computeDragTargetPinnedIndex({
        pinnedRestCenters: centers,
        pointerCenterOffset: -70, // slightly past midpoint -72, still within 8% hysteresis (5.76px)
        slotPitch: 72,
        currentTargetIndex: 0,
        mode: "reorder",
        hysteresisRatio: 0.08,
      })
    ).toBe(0);
    expect(
      computeDragTargetPinnedIndex({
        pinnedRestCenters: centers,
        pointerCenterOffset: -60, // clearly past midpoint + hysteresis
        slotPitch: 72,
        currentTargetIndex: 0,
        mode: "reorder",
        hysteresisRatio: 0.08,
      })
    ).toBe(1);
    expect(
      computeDragTargetPinnedIndex({
        pinnedRestCenters: [],
        pointerCenterOffset: 20,
        slotPitch: 72,
        currentTargetIndex: 0,
        mode: "insert",
      })
    ).toBe(0);
  });

  it("computes zero-discontinuity drag shifts for reorder, drag-out collapse, external pin, and running promote", () => {
    const config = makeBaseConfig();
    config.settings.showSuggestedAndRecentApps = false;
    const baseSize = 64;
    const slotPitch = 64 + 8;
    const entries = buildDockEntries({ config, windows: [], backgroundProcesses: [] });
    const { restCenters, separatorRestCenters } = computeDockRestCenters(entries, baseSize);

    // 1. Reorder pinned index 0 -> 2 shifts siblings 1 and 2 left by -slotPitch, spanDelta == 0
    const reorderShifts = computeDockDragShifts({
      entries,
      baseSize,
      mode: "reorder-pinned",
      sourceSlotId: "pin:browser",
      targetPinnedIndex: 2,
      sourcePresence: 1,
    });
    expect(reorderShifts.spanDelta).toBe(0);
    expect(reorderShifts.itemTargetShifts.get("pin:terminal")).toBe(-slotPitch);
    expect(reorderShifts.itemTargetShifts.get("pin:music")).toBe(-slotPitch);
    expect(reorderShifts.itemTargetShifts.get(FINDER_SLOT_ID)).toBe(0);
    expect(reorderShifts.itemTargetShifts.get(TRASH_SLOT_ID)).toBe(0);

    // 2. Dragging pin:browser clear of Dock (sourcePresence = 0) matches post-removal rest centers 1:1
    const collapseShifts = computeDockDragShifts({
      entries,
      baseSize,
      mode: "reorder-pinned",
      sourceSlotId: "pin:browser",
      targetPinnedIndex: 0,
      sourcePresence: 0,
    });
    expect(collapseShifts.spanDelta).toBe(-slotPitch);
    const removedCfg = {
      ...config,
      pinnedApps: config.pinnedApps.filter((p) => p.id !== "browser"),
    };
    const postRemoveEntries = buildDockEntries({ config: removedCfg, windows: [], backgroundProcesses: [] });
    const postRemoveRest = computeDockRestCenters(postRemoveEntries, baseSize);
    for (const sid of [FINDER_SLOT_ID, "pin:terminal", "pin:music", TRASH_SLOT_ID]) {
      const shiftedPos = (restCenters.get(sid) ?? 0) + (collapseShifts.itemTargetShifts.get(sid) ?? 0);
      expect(shiftedPos).toBeCloseTo(postRemoveRest.restCenters.get(sid)!, 3);
    }
    expect(
      (separatorRestCenters.get("sep-right") ?? 0) +
        (collapseShifts.separatorTargetShifts.get("sep-right") ?? 0)
    ).toBeCloseTo(postRemoveRest.separatorRestCenters.get("sep-right")!, 3);

    // 3. External pin gap open (insertGapOpen = 1 at index 1) matches post-pin rest centers 1:1
    const extShifts = computeDockDragShifts({
      entries,
      baseSize,
      mode: "external-pin",
      targetPinnedIndex: 1,
      insertGapOpen: 1,
    });
    expect(extShifts.spanDelta).toBe(slotPitch);
    const addedCfg = {
      ...config,
      pinnedApps: [
        config.pinnedApps[0]!,
        {
          id: "vscode",
          label: "VS Code",
          exePath: "C:\\Apps\\Code.exe",
          aumid: "",
          args: "",
          iconFullBleed: true,
        },
        config.pinnedApps[1]!,
        config.pinnedApps[2]!,
      ],
    };
    const postPinEntries = buildDockEntries({ config: addedCfg, windows: [], backgroundProcesses: [] });
    const postPinRest = computeDockRestCenters(postPinEntries, baseSize);
    for (const sid of [FINDER_SLOT_ID, "pin:browser", "pin:terminal", "pin:music", TRASH_SLOT_ID]) {
      const shiftedPos = (restCenters.get(sid) ?? 0) + (extShifts.itemTargetShifts.get(sid) ?? 0);
      expect(shiftedPos).toBeCloseTo(postPinRest.restCenters.get(sid)!, 3);
    }

    // 4. Dragging a recent app clear of Dock (mode: "remove-slot", sourcePresence = 0) shrinks cleanly
    const recentCfg = makeBaseConfig();
    recentCfg.settings.showSuggestedAndRecentApps = true;
    const recentEntries = buildDockEntries({
      config: recentCfg,
      windows: [],
      backgroundProcesses: [],
    });
    const recentRest = computeDockRestCenters(recentEntries, baseSize);
    const recentRemoveShifts = computeDockDragShifts({
      entries: recentEntries,
      baseSize,
      mode: "remove-slot",
      sourceSlotId: "recent:r4",
      sourcePresence: 0,
    });
    expect(recentRemoveShifts.spanDelta).toBe(-slotPitch);
    expect(recentRemoveShifts.itemTargetShifts.get("pin:browser")).toBeCloseTo(0.5 * slotPitch, 3);
    expect(recentRemoveShifts.itemTargetShifts.get(TRASH_SLOT_ID)).toBeCloseTo(-0.5 * slotPitch, 3);
    expect(recentRemoveShifts.separatorTargetShifts.get("sep-right")).toBeCloseTo(-0.5 * slotPitch, 3);
    expect(recentRest.restCenters.has("recent:r4")).toBe(true);

    // 5. External pin gap center matches exact rest center of the newly pinned app at each index
    for (const idx of [0, 1, 2, 3]) {
      const gapCenter = computeExternalPinGapCenter(entries, restCenters, baseSize, idx);
      const nextPinned = [...config.pinnedApps];
      nextPinned.splice(idx, 0, {
        id: "vscode",
        label: "VS Code",
        exePath: "C:\\Apps\\Code.exe",
        aumid: "",
        args: "",
        iconFullBleed: true,
      });
      const postPinIdxEntries = buildDockEntries({
        config: { ...config, pinnedApps: nextPinned },
        windows: [],
        backgroundProcesses: [],
      });
      const postPinIdxRest = computeDockRestCenters(postPinIdxEntries, baseSize);
      expect(gapCenter).toBeCloseTo(postPinIdxRest.restCenters.get("pin:vscode")!, 3);
    }
  });

  it("propagates trashFull into the Trash slot and DockContextMenu payload", () => {
    const config = makeBaseConfig();
    const emptyEntries = buildDockEntries({
      config,
      windows: [],
      backgroundProcesses: [],
      trashFull: false,
    });
    const emptyTrash = emptyEntries.find((e) => e.type === "item" && e.item.slotId === TRASH_SLOT_ID);
    expect(emptyTrash?.type === "item" && emptyTrash.item.trashFull).toBe(false);
    if (emptyTrash?.type === "item") {
      expect(buildContextMenuPayload(emptyTrash.item, false, 100, 100, "bottom").trashHasItems).toBe(false);
    }

    const fullEntries = buildDockEntries({
      config,
      windows: [],
      backgroundProcesses: [],
      trashFull: true,
    });
    const fullTrash = fullEntries.find((e) => e.type === "item" && e.item.slotId === TRASH_SLOT_ID);
    expect(fullTrash?.type === "item" && fullTrash.item.trashFull).toBe(true);
    if (fullTrash?.type === "item") {
      expect(buildContextMenuPayload(fullTrash.item, false, 100, 100, "bottom").trashHasItems).toBe(true);
    }
  });

  it("emits exact capsule click-through rect at rest and tight per-icon protrusions only while hovered", () => {
    const config = makeBaseConfig();
    config.settings.showSuggestedAndRecentApps = false;
    const baseSize = 64;
    const entries = buildDockEntries({ config, windows: [], backgroundProcesses: [] });
    const { restCenters, restOuterSpan } = computeDockRestCenters(entries, baseSize);

    const itemSizes = new Map<string, number>();
    for (const e of entries) {
      if (e.type === "item") itemSizes.set(e.item.slotId, baseSize);
    }
    itemSizes.set("pin:terminal", 104); // +40px growth + arch lift above capsule
    const magShifts = computeDockMagnificationShifts(entries, baseSize, restOuterSpan, itemSizes);
    const emptyLayoutShifts = new Map<string, number>();

    // 1. At rest (pointerInside = false), returns ONLY the exact capsule rect across bottom/left/right even if itemSizes has entries
    for (const position of ["bottom", "left", "right"] as const) {
      const restCap =
        position === "bottom"
          ? { left: 400, top: 980, width: 400, height: 83 }
          : position === "left"
            ? { left: 8, top: 300, width: 83, height: 400 }
            : { left: 1829, top: 300, width: 83, height: 400 };
      const restingRects = computeDockClickThroughRects({
        capsuleRect: restCap,
        restCapsuleRect: restCap,
        capsuleRadius: 28,
        position,
        baseSize,
        dpr: 1,
        viewportWidth: 1920,
        viewportHeight: 1080,
        entries,
        restCenters,
        itemShifts: magShifts.itemShifts,
        itemLayoutShifts: emptyLayoutShifts,
        itemSizes,
        pointerInside: false,
        externalDragActive: false,
      });
      expect(restingRects).toEqual([
        {
          x: restCap.left,
          y: restCap.top,
          width: restCap.width,
          height: restCap.height,
          radius: 28,
        },
      ]);
    }

    // 2. While pointerInside = true, emits capsule + tight protrusion ONLY for pin:terminal (leaving unmagnified Finder/Trash overhead clear)
    const bottomCap = { left: 400, top: 980, width: 400, height: 83 };
    const hoveredBottom = computeDockClickThroughRects({
      capsuleRect: bottomCap,
      restCapsuleRect: bottomCap,
      capsuleRadius: 28,
      position: "bottom",
      baseSize,
      dpr: 1.5,
      viewportWidth: 1920,
      viewportHeight: 1080,
      entries,
      restCenters,
      itemShifts: magShifts.itemShifts,
      itemLayoutShifts: emptyLayoutShifts,
      itemSizes,
      pointerInside: true,
      externalDragActive: false,
    });
    expect(hoveredBottom.length).toBe(2);
    const expectedProtrusion = 104 - baseSize + computeDockMagnificationArchLift(104, baseSize) - DOCK_METRICS.capsulePaddingY;
    const termRect = hoveredBottom[1]!;
    expect(termRect.y).toBe(Math.floor((bottomCap.top - expectedProtrusion - 2) * 1.5));
    expect(termRect.y + termRect.height).toBeGreaterThanOrEqual(Math.ceil(bottomCap.top * 1.5));

    // Left and right orientations protrude inward horizontally
    const leftCap = { left: 8, top: 300, width: 83, height: 400 };
    const hoveredLeft = computeDockClickThroughRects({
      capsuleRect: leftCap,
      restCapsuleRect: leftCap,
      capsuleRadius: 28,
      position: "left",
      baseSize,
      dpr: 1,
      viewportWidth: 1920,
      viewportHeight: 1080,
      entries,
      restCenters,
      itemShifts: magShifts.itemShifts,
      itemLayoutShifts: emptyLayoutShifts,
      itemSizes,
      pointerInside: true,
      externalDragActive: false,
    });
    expect(hoveredLeft.length).toBe(2);
    expect(hoveredLeft[1]!.x).toBeLessThan(leftCap.left + leftCap.width);
    expect(hoveredLeft[1]!.x + hoveredLeft[1]!.width).toBe(
      Math.ceil(leftCap.left + leftCap.width + expectedProtrusion + 2)
    );

    const rightCap = { left: 1829, top: 300, width: 83, height: 400 };
    const hoveredRight = computeDockClickThroughRects({
      capsuleRect: rightCap,
      restCapsuleRect: rightCap,
      capsuleRadius: 28,
      position: "right",
      baseSize,
      dpr: 1,
      viewportWidth: 1920,
      viewportHeight: 1080,
      entries,
      restCenters,
      itemShifts: magShifts.itemShifts,
      itemLayoutShifts: emptyLayoutShifts,
      itemSizes,
      pointerInside: true,
      externalDragActive: false,
    });
    expect(hoveredRight.length).toBe(2);
    expect(hoveredRight[1]!.x).toBe(Math.floor(rightCap.left - expectedProtrusion - 2));
    expect(hoveredRight[1]!.x + hoveredRight[1]!.width).toBeGreaterThan(rightCap.left);

    // 3. During active external drag, adds only an 8px inward cushion on the capsule
    const extRects = computeDockClickThroughRects({
      capsuleRect: bottomCap,
      restCapsuleRect: bottomCap,
      capsuleRadius: 28,
      position: "bottom",
      baseSize,
      dpr: 1,
      viewportWidth: 1920,
      viewportHeight: 1080,
      entries,
      restCenters,
      itemShifts: magShifts.itemShifts,
      itemLayoutShifts: emptyLayoutShifts,
      itemSizes,
      pointerInside: false,
      externalDragActive: true,
    });
    expect(extRects).toEqual([
      {
        x: bottomCap.left,
        y: bottomCap.top - 8,
        width: bottomCap.width,
        height: bottomCap.height + 8,
        radius: 28,
      },
    ]);
  });

  it("computes compact Dock overlay bounds across positions and DPI", () => {
    const mon100 = { left: 0, top: 0, right: 1920, bottom: 1080, dpiX: 96 };
    const mon200 = { left: 1920, top: 0, right: 5760, bottom: 2160, dpiX: 192 };
    const baseSettings = {
      iconSize: 64,
      magnificationEnabled: true,
      magnifiedSize: 104,
      position: "bottom" as const,
    };

    expect(
      computeDockOverlayWindowBounds({
        monitor: mon100,
        settings: baseSettings,
      })
    ).toEqual({ left: 0, top: 1080 - 297, width: 1920, height: 297 });

    expect(
      computeDockOverlayWindowBounds({
        monitor: mon100,
        settings: { ...baseSettings, position: "left" },
      })
    ).toEqual({ left: 0, top: 0, width: 297, height: 1080 });

    expect(
      computeDockOverlayWindowBounds({
        monitor: mon100,
        settings: { ...baseSettings, position: "right" },
      })
    ).toEqual({ left: 1920 - 297, top: 0, width: 297, height: 1080 });

    expect(
      computeDockOverlayWindowBounds({
        monitor: mon200,
        settings: baseSettings,
      })
    ).toEqual({ left: 1920, top: 2160 - 594, width: 3840, height: 594 });
  });

  it("clears the Dock and detaches smoothly when dragged far beyond the main-axis ends", () => {
    const bottomRect = { left: 400, top: 980, right: 900, bottom: 1063 };
    expect(isDragClearOfDock(360, 1020, bottomRect, "bottom", 64)).toBe(false);
    expect(isDragClearOfDock(340, 1020, bottomRect, "bottom", 64)).toBe(true);
    expect(isDragClearOfDock(960, 1020, bottomRect, "bottom", 64)).toBe(true);

    const leftRect = { left: 8, top: 200, right: 91, bottom: 700 };
    expect(isDragClearOfDock(45, 140, leftRect, "left", 64)).toBe(true);
    expect(isDragClearOfDock(45, 760, leftRect, "left", 64)).toBe(true);

    const rightRect = { left: 1829, top: 200, right: 1912, bottom: 700 };
    expect(isDragClearOfDock(1870, 140, rightRect, "right", 64)).toBe(true);
    expect(isDragClearOfDock(1870, 760, rightRect, "right", 64)).toBe(true);

    const cornerDetach = computeDragVisualCrossOffset({
      rawCrossLiftPx: 4,
      removeThresholdPx: 50,
      mainOutOfCapsulePx: 60,
    });
    expect(cornerDetach.liftProgress).toBe(1);
    expect(cornerDetach.visualCrossLiftPx).toBeCloseTo(4, 3);
  });

  it("canonicalizes steamwebhelper.exe to steam.exe for unpinned running windows, pinned matches, and labels", () => {
    expect(
      canonicalizeHelperExePath("D:\\Aps\\Steam\\bin\\cef\\cef.win64\\steamwebhelper.exe")
    ).toBe("D:\\Aps\\Steam\\steam.exe");
    expect(
      canonicalizeHelperExePath("C:/Program Files (x86)/Steam/bin/cef/cef.win7x64/steamwebhelper.exe")
    ).toBe("C:\\Program Files (x86)\\Steam\\steam.exe");
    expect(
      canonicalizeHelperExePath("D:\\Aps\\Steam\\bin\\steamwebhelper.exe")
    ).toBe("D:\\Aps\\Steam\\steam.exe");
    expect(
      canonicalizeHelperExePath("D:\\Aps\\Opera\\opera.exe")
    ).toBe("D:\\Aps\\Opera\\opera.exe");

    const baseCfg = makeBaseConfig();
    const unpinnedEntries = buildDockEntries({
      config: { ...baseCfg, pinnedApps: [], recentApps: [] },
      windows: [
        makeWindow({
          hwnd: 701,
          pid: 15944,
          title: "Steam",
          exePath: "D:\\Aps\\Steam\\bin\\cef\\cef.win64\\steamwebhelper.exe",
        }),
      ],
      backgroundProcesses: [
        { pid: 16108, exePath: "D:\\Aps\\Steam\\steam.exe", name: "Steam" },
      ],
    });
    const steamUnpinned = unpinnedEntries.find(
      (e): e is Extract<typeof e, { type: "item" }> =>
        e.type === "item" && e.item.section === "running"
    );
    expect(steamUnpinned).toBeDefined();
    expect(steamUnpinned!.item.label).toBe("Steam");
    expect(steamUnpinned!.item.exePath).toBe("D:\\Aps\\Steam\\steam.exe");
    expect(steamUnpinned!.item.pids).toContain(15944);
    expect(steamUnpinned!.item.pids).toContain(16108);

    const pinnedEntries = buildDockEntries({
      config: {
        ...baseCfg,
        pinnedApps: [
          {
            id: "exe:d:\\aps\\steam\\steam.exe",
            label: "Steam",
            exePath: "D:\\Aps\\Steam\\steam.exe",
            aumid: "",
            args: "",
            iconFullBleed: true,
          },
        ],
        recentApps: [],
      },
      windows: [
        makeWindow({
          hwnd: 702,
          pid: 15944,
          title: "Steam",
          exePath: "D:\\Aps\\Steam\\bin\\cef\\cef.win64\\steamwebhelper.exe",
        }),
      ],
      backgroundProcesses: [],
    });
    const steamPinned = pinnedEntries.filter(
      (e): e is Extract<typeof e, { type: "item" }> =>
        e.type === "item" && e.item.exePath.toLowerCase().endsWith("\\steam.exe")
    );
    expect(steamPinned).toHaveLength(1);
    expect(steamPinned[0]!.item.section).toBe("pinned");
    expect(steamPinned[0]!.item.indicator).toBe("running");
    expect(steamPinned[0]!.item.windows).toHaveLength(1);
  });
});
