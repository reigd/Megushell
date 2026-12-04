import { describe, expect, it } from "vitest";
import type { SystemStatusSnapshot, TrackedWindow } from "../shared/ipc/types";
import { formatShortcutGlyphs, resolveAdaptiveMenuBarTone } from "../design/menubar.tokens";
import {
  buildMenuBarMenus,
  computeSubmenuFrame,
  filterHelpSearchEntries,
  findTypeAheadIndex,
  formatMenuBarClock,
  formatMenuBarClockParts,
  isPointInSubmenuCorridor,
  nextMenuNavIndex,
  resolveFrontmostAppDisplayName,
  resolveMenuBarAutohideState,
  resolveMenuBarClickThroughRects,
  withTimeoutFallback,
} from "./menuGeometry";

const MOCK_STATUS: SystemStatusSnapshot = {
  hasBattery: true,
  onAcPower: true,
  isCharging: false,
  batteryPercent: 84,
  batterySecondsRemaining: 12000,
  networkKind: "wifi",
  wifiSignal: 90,
  networkName: "Home-5G",
  ipv4: "192.168.1.10",
  volumeLevel: 0.65,
  volumeMuted: false,
  audioDevices: [],
  username: "Alex",
  osPrefers24h: false,
};

const FRONT_WIN: TrackedWindow = {
  hwnd: 101,
  pid: 202,
  title: "main.tsx — Megushell",
  exePath: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
  aumid: "",
  isMinimized: false,
  isForeground: true,
  isFlashing: false,
  isUwp: false,
  iconDataUrl: null,
  iconFullBleed: true,
};

const SECOND_WIN: TrackedWindow = {
  hwnd: 102,
  pid: 203,
  title: "PowerShell",
  exePath: "C:\\Program Files\\WindowsApps\\WindowsTerminal.exe",
  aumid: "",
  isMinimized: true,
  isForeground: false,
  isFlashing: false,
  isUwp: true,
  iconDataUrl: null,
  iconFullBleed: true,
};

const MOCK_WINDOWS: TrackedWindow[] = [FRONT_WIN, SECOND_WIN];

describe("menuGeometry & builders", () => {
  it("recognizes points inside the diagonal submenu aim-corridor triangle", () => {
    const subRect = { left: 260, top: 80, width: 220, height: 180 };
    const anchor = { x: 180, y: 120 };

    expect(isPointInSubmenuCorridor({ x: 220, y: 140 }, anchor, subRect, "right")).toBe(true);
    expect(isPointInSubmenuCorridor({ x: 220, y: 310 }, anchor, subRect, "right")).toBe(false);
    expect(isPointInSubmenuCorridor({ x: 150, y: 120 }, anchor, subRect, "right")).toBe(false);
  });

  it("flips cascading submenu left when hitting the right monitor boundary", () => {
    const bounds = { left: 0, top: 24, right: 1280, bottom: 800 };
    const rightPlace = computeSubmenuFrame(
      { left: 100, top: 30, width: 220, height: 300 },
      120,
      200,
      140,
      bounds
    );
    expect(rightPlace.openedSide).toBe("right");
    expect(rightPlace.left).toBe(316);

    const flipPlace = computeSubmenuFrame(
      { left: 1040, top: 30, width: 220, height: 300 },
      120,
      200,
      140,
      bounds
    );
    expect(flipPlace.openedSide).toBe("left");
    expect(flipPlace.left).toBe(844);
  });

  it("skips disabled items and separators during keyboard menu navigation and supports type-ahead", () => {
    const menus = buildMenuBarMenus({
      frontWindow: FRONT_WIN,
      allWindows: MOCK_WINDOWS,
      recentItems: [],
      status: MOCK_STATUS,
      themePreference: "auto",
    });
    const fileItems = menus.find((m) => m.key === "file")?.items ?? [];

    const first = nextMenuNavIndex(fileItems, -1, 1);
    expect(first).toBe(0);
    const afterOpen = nextMenuNavIndex(fileItems, 2, 1);
    expect(afterOpen).toBe(4);
    expect(fileItems[afterOpen]?.kind).toBe("item");

    const printIdx = findTypeAheadIndex(fileItems, "pri");
    expect(fileItems[printIdx]?.id).toBe("file-print");
  });

  it("searches across nested and top-level menu commands for Help Search", () => {
    const menus = buildMenuBarMenus({
      frontWindow: FRONT_WIN,
      allWindows: MOCK_WINDOWS,
      recentItems: [],
      status: MOCK_STATUS,
      themePreference: "dark",
    });
    const matches = filterHelpSearchEntries(menus, "dark");
    expect(matches.some((m) => m.id === "view-theme-dark")).toBe(true);
    expect(matches[0]?.breadcrumb).toContain("View › Appearance");

    const altBuild = buildMenuBarMenus({
      frontWindow: FRONT_WIN,
      allWindows: MOCK_WINDOWS,
      recentItems: [
        { label: "VS Code", path: "C:\\Code.exe", isApp: true, modifiedMs: 10 },
        { label: "Notes.md", path: "C:\\Notes.md", isApp: false, modifiedMs: 9 },
      ],
      status: MOCK_STATUS,
      themePreference: "auto",
    });
    const quitRow = altBuild.find((m) => m.key === "app")?.items.find((i) => i.id === "app-quit");
    expect(quitRow?.altLabel).toContain("Force Quit Visual Studio Code");

    const appleItems = altBuild.find((m) => m.key === "apple")?.items ?? [];
    expect(appleItems.some((i) => i.id === "apple-store" || i.label?.includes("Store"))).toBe(false);
    const aboutRow = appleItems.find((i) => i.id === "apple-about");
    expect(aboutRow?.altLabel).toBe("System Information...");
    expect(aboutRow?.altAction).toEqual({ type: "system-action", action: "system-info" });
    const recentSub = appleItems.find((i) => i.id === "apple-recent")?.submenu ?? [];
    expect(recentSub.some((i) => i.kind === "section-header" && i.label === "Applications")).toBe(true);
    expect(recentSub.some((i) => i.kind === "section-header" && i.label === "Documents")).toBe(true);
    const quitShellRow = appleItems.find((i) => i.id === "apple-quit-ggshell");
    expect(quitShellRow?.label).toBe("Quit GGShell");
    expect(quitShellRow?.action).toEqual({ type: "quit-shell" });
  });

  it("evaluates all 4 autohide modes on desktop and hides during fullscreen games until Ctrl+]", () => {
    expect(
      resolveMenuBarAutohideState({
        mode: "fullscreen",
        isFullscreen: false,
        isD3dExclusive: false,
        isHoveredTopEdge: false,
        isMenuOpen: false,
      })
    ).toEqual({ visible: true, allowEdgeReveal: false, reserveTopAppBar: true });

    expect(
      resolveMenuBarAutohideState({
        mode: "never",
        isFullscreen: false,
        isD3dExclusive: false,
        isHoveredTopEdge: false,
        isMenuOpen: false,
      })
    ).toEqual({ visible: true, allowEdgeReveal: false, reserveTopAppBar: true });

    expect(
      resolveMenuBarAutohideState({
        mode: "desktop",
        isFullscreen: false,
        isD3dExclusive: false,
        isHoveredTopEdge: false,
        isMenuOpen: false,
      })
    ).toEqual({ visible: false, allowEdgeReveal: true, reserveTopAppBar: false });

    expect(
      resolveMenuBarAutohideState({
        mode: "always",
        isFullscreen: false,
        isD3dExclusive: false,
        isHoveredTopEdge: true,
        isMenuOpen: false,
      })
    ).toEqual({ visible: true, allowEdgeReveal: true, reserveTopAppBar: false });

    // All 4 modes hide automatically during fullscreen games (even with hover) until Ctrl+].
    for (const mode of ["never", "fullscreen", "desktop", "always"] as const) {
      expect(
        resolveMenuBarAutohideState({
          mode,
          isFullscreen: true,
          isD3dExclusive: false,
          isHoveredTopEdge: true,
          isMenuOpen: false,
          gameOverlayReveal: false,
        })
      ).toEqual({ visible: false, allowEdgeReveal: false, reserveTopAppBar: false });

      expect(
        resolveMenuBarAutohideState({
          mode,
          isFullscreen: true,
          isD3dExclusive: false,
          isHoveredTopEdge: false,
          isMenuOpen: false,
          gameOverlayReveal: true,
        })
      ).toEqual({ visible: true, allowEdgeReveal: false, reserveTopAppBar: false });
    }

    // D3D exclusive games stay hidden before Ctrl+] and reveal cleanly on Ctrl+].
    expect(
      resolveMenuBarAutohideState({
        mode: "never",
        isFullscreen: true,
        isD3dExclusive: true,
        isHoveredTopEdge: true,
        isMenuOpen: false,
        gameOverlayReveal: false,
      })
    ).toEqual({ visible: false, allowEdgeReveal: false, reserveTopAppBar: false });

    expect(
      resolveMenuBarAutohideState({
        mode: "never",
        isFullscreen: true,
        isD3dExclusive: true,
        isHoveredTopEdge: false,
        isMenuOpen: false,
        gameOverlayReveal: true,
      })
    ).toEqual({ visible: true, allowEdgeReveal: false, reserveTopAppBar: false });
  });

  it("formats frontmost app name and clock options deterministically", () => {
    expect(resolveFrontmostAppDisplayName(FRONT_WIN)).toBe("Visual Studio Code");
    expect(resolveFrontmostAppDisplayName(null)).toBe("Finder");

    const sampleDate = new Date(2026, 2, 21, 21, 5, 9);
    const str24 = formatMenuBarClock(sampleDate, {
      showDayOfWeek: true,
      showClockDate: true,
      clockUse24h: true,
      showClockSeconds: true,
    });
    expect(str24).toContain("21:05:09");
    expect(str24).toContain("Mar 21");

    const timeOnly12 = formatMenuBarClock(sampleDate, {
      showDayOfWeek: false,
      showClockDate: false,
      clockUse24h: false,
      showClockSeconds: false,
    });
    expect(timeOnly12).toMatch(/9:05\s*PM/i);

    const parts = formatMenuBarClockParts(sampleDate, {
      showDayOfWeek: true,
      showClockDate: true,
      clockUse24h: true,
      showClockSeconds: false,
    });
    expect(parts.datePart).toContain("Mar 21");
    expect(parts.timePart).toBe("21:05");

    const noAmPm = formatMenuBarClockParts(sampleDate, {
      showDayOfWeek: false,
      showClockDate: false,
      clockUse24h: false,
      showClockSeconds: false,
      showClockAmPm: false,
    });
    expect(noAmPm.timePart).toBe("9:05");
  });

  it("includes Finder File and macOS 27 Go menus in full bar order and Window Move & Resize tiling submenu", () => {
    const finderMenus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: MOCK_WINDOWS,
      recentItems: [
        { label: "Notes.md", path: "C:\\Users\\Alex\\Documents\\Notes.md", isApp: false, modifiedMs: 20 },
        { label: "Iso", path: "D:\\Iso\\", isApp: false, isFolder: true, modifiedMs: 19 },
        { label: "readme.txt", path: "C:\\readme.txt", isApp: false, isFolder: false, modifiedMs: 18 },
        { label: "Alpha", path: "C:\\Projects\\Alpha", isApp: false, isFolder: true, modifiedMs: 17 },
        { label: "Beta", path: "C:\\Projects\\Beta", isApp: false, isFolder: true, modifiedMs: 16 },
        { label: "Gamma", path: "C:\\Projects\\Gamma", isApp: false, isFolder: true, modifiedMs: 15 },
        { label: "Delta", path: "C:\\Projects\\Delta", isApp: false, isFolder: true, modifiedMs: 14 },
        { label: "Epsilon", path: "C:\\Projects\\Epsilon", isApp: false, isFolder: true, modifiedMs: 13 },
        { label: "Zeta", path: "C:\\Projects\\Zeta", isApp: false, isFolder: true, modifiedMs: 12 },
        { label: "Eta", path: "C:\\Projects\\Eta", isApp: false, isFolder: true, modifiedMs: 11 },
        { label: "Theta", path: "C:\\Projects\\Theta", isApp: false, isFolder: true, modifiedMs: 10 },
      ],
      status: MOCK_STATUS,
      themePreference: "auto",
    });
    expect(finderMenus.map((m) => m.key)).toEqual([
      "apple",
      "app",
      "file",
      "edit",
      "view",
      "go",
      "window",
    ]);
    const finderFile = finderMenus.find((m) => m.key === "file");
    expect(finderFile?.items.some((i) => i.id === "file-new-finder")).toBe(true);
    expect(finderFile?.items.some((i) => i.id === "file-empty-trash")).toBe(true);

    const goMenu = finderMenus.find((m) => m.key === "go");
    expect(goMenu?.items.find((i) => i.id === "go-back")?.disabled).toBe(true);
    expect(goMenu?.items.find((i) => i.id === "go-forward")?.disabled).toBe(true);
    expect(goMenu?.items.find((i) => i.id === "go-enclosing")?.disabled).toBe(true);
    expect(goMenu?.items.some((i) => i.id === "go-recents")).toBe(true);
    expect(goMenu?.items.some((i) => i.id === "go-computer")).toBe(true);
    expect(goMenu?.items.some((i) => i.id === "go-nearby-share")).toBe(true);
    expect(goMenu?.items.some((i) => i.id === "go-utilities")).toBe(true);
    expect(goMenu?.items.some((i) => i.id === "go-trash")).toBe(true);
    const recentFoldersSub = goMenu?.items.find((i) => i.id === "go-recent-folders")?.submenu ?? [];
    expect(recentFoldersSub[0]).toMatchObject({
      label: "Documents",
      action: {
        type: "system-action",
        action: "open-path",
        arg: "C:\\Users\\Alex\\Documents",
      },
    });
    expect(recentFoldersSub[1]).toMatchObject({
      label: "Iso",
      action: {
        type: "system-action",
        action: "open-path",
        arg: "D:\\Iso",
      },
    });
    expect(recentFoldersSub[2]).toMatchObject({
      label: "C:",
      action: {
        type: "system-action",
        action: "open-path",
        arg: "C:\\",
      },
    });
    expect(recentFoldersSub).toHaveLength(10);

    const appleRecentSub = finderMenus
      .find((m) => m.key === "apple")
      ?.items.find((i) => i.id === "apple-recent")?.submenu ?? [];
    expect(appleRecentSub.some((i) => i.label === "Notes.md")).toBe(true);
    expect(appleRecentSub.some((i) => i.label === "Iso")).toBe(false);
    const desktopRow = goMenu?.items.find((i) => i.id === "go-desktop");
    expect(desktopRow?.action).toEqual({
      type: "system-action",
      action: "open-folder",
      arg: "desktop",
    });

    const codeMenus = buildMenuBarMenus({
      frontWindow: FRONT_WIN,
      allWindows: MOCK_WINDOWS,
      recentItems: [],
      status: MOCK_STATUS,
      themePreference: "auto",
    });
    const viewFullscreenDefault = codeMenus
      .find((m) => m.key === "view")
      ?.items.find((i) => i.id === "view-fullscreen");
    expect(viewFullscreenDefault?.label).toBe("Enter Full Screen");
    expect(viewFullscreenDefault?.disabled).toBe(false);

    const fullscreenCodeMenus = buildMenuBarMenus({
      frontWindow: FRONT_WIN,
      allWindows: MOCK_WINDOWS,
      recentItems: [],
      status: MOCK_STATUS,
      themePreference: "auto",
      isFullscreen: true,
    });
    const viewFullscreenActive = fullscreenCodeMenus
      .find((m) => m.key === "view")
      ?.items.find((i) => i.id === "view-fullscreen");
    expect(viewFullscreenActive?.label).toBe("Exit Full Screen");
    expect(viewFullscreenActive?.disabled).toBe(false);

    const codeAppMenu = codeMenus.find((m) => m.key === "app");
    expect(codeAppMenu?.items.some((i) => i.id === "app-settings")).toBe(false);
    expect(codeAppMenu?.items.find((i) => i.id === "app-properties")).toMatchObject({
      label: "App Properties...",
      disabled: false,
      action: { type: "system-action", action: "app-properties", arg: FRONT_WIN.exePath },
    });
    expect(codeAppMenu?.items.find((i) => i.id === "app-reveal-explorer")).toMatchObject({
      label: "Show in Explorer",
      disabled: false,
      action: { type: "system-action", action: "reveal-in-explorer", arg: FRONT_WIN.exePath },
    });
    expect(codeMenus.map((m) => m.key)).toEqual([
      "apple",
      "app",
      "file",
      "edit",
      "view",
      "go",
      "window",
    ]);
    const codeGo = codeMenus.find((m) => m.key === "go");
    expect(codeGo?.items.find((i) => i.id === "go-back")?.disabled).toBe(false);
    expect(codeGo?.items.find((i) => i.id === "go-enclosing")?.disabled).toBe(false);

    const winMenu = codeMenus.find((m) => m.key === "window");
    const moveResize = winMenu?.items.find((i) => i.id === "win-move-resize");
    expect(moveResize?.submenu?.some((i) => i.id === "tile-left")).toBe(true);
    expect(moveResize?.submenu?.some((i) => i.id === "tile-top-right")).toBe(true);
    expect(nextMenuNavIndex(moveResize?.submenu ?? [], -1, 1)).toBe(1); // skips section-header at index 0
  });

  it("maintains legible contrast across light/dark luminances and clamps submenus on 1024x768 monitors", () => {
    expect(resolveAdaptiveMenuBarTone(0.05, false, "light").inkMode).toBe("light-ink");
    expect(resolveAdaptiveMenuBarTone(0.92, false, "dark").inkMode).toBe("dark-ink");
    expect(resolveAdaptiveMenuBarTone(0.85, true, "dark").inkMode).toBe("light-ink");
    expect(resolveAdaptiveMenuBarTone(0.15, true, "light").inkMode).toBe("dark-ink");
    expect(formatShortcutGlyphs({ win: true, key: "Q" })).toBe("⌘Q");

    const compactBounds = { left: 0, top: 25, right: 1024, bottom: 768 };
    const tallSub = computeSubmenuFrame(
      { left: 810, top: 620, width: 210, height: 140 },
      640,
      200,
      260,
      compactBounds
    );
    expect(tallSub.openedSide).toBe("left");
    expect(tallSub.left).toBeGreaterThanOrEqual(compactBounds.left);
    expect(tallSub.top + 260).toBeLessThanOrEqual(compactBounds.bottom);
  });

  it("resolves desktop interactive rect, autohide edge strip, and game click-through passthrough until Ctrl+]", () => {
    const fullWidth = 1920;
    const barHeightPx = 30;
    const scale = 1.25;

    // On desktop with menuBarAutohide="never", full strip is interactive.
    const neverDesktop = resolveMenuBarAutohideState({
      mode: "never",
      isFullscreen: false,
      isD3dExclusive: false,
      isHoveredTopEdge: false,
      isMenuOpen: false,
    });
    expect(
      resolveMenuBarClickThroughRects({
        autohideState: neverDesktop,
        isFullscreen: false,
        isD3dExclusive: false,
        gameOverlayReveal: false,
        fullWidth,
        barHeightPx,
        scale,
      })
    ).toEqual([{ x: 0, y: 0, width: fullWidth, height: barHeightPx, radius: 0 }]);

    // During fullscreen games, Menu Bar hides and stays click-through until Ctrl+] (`gameOverlayReveal`),
    // regardless of menuBarAutohide ("never" included).
    const neverGameHidden = resolveMenuBarAutohideState({
      mode: "never",
      isFullscreen: true,
      isD3dExclusive: false,
      isHoveredTopEdge: false,
      isMenuOpen: false,
      gameOverlayReveal: false,
    });
    expect(neverGameHidden.visible).toBe(false);
    expect(
      resolveMenuBarClickThroughRects({
        autohideState: neverGameHidden,
        isFullscreen: true,
        isD3dExclusive: false,
        gameOverlayReveal: false,
        fullWidth,
        barHeightPx,
        scale,
      })
    ).toEqual([]);
    const neverGameRevealed = resolveMenuBarAutohideState({
      mode: "never",
      isFullscreen: true,
      isD3dExclusive: false,
      isHoveredTopEdge: false,
      isMenuOpen: false,
      gameOverlayReveal: true,
    });
    expect(neverGameRevealed.visible).toBe(true);
    expect(
      resolveMenuBarClickThroughRects({
        autohideState: neverGameRevealed,
        isFullscreen: true,
        isD3dExclusive: false,
        gameOverlayReveal: true,
        fullWidth,
        barHeightPx,
        scale,
      })
    ).toEqual([{ x: 0, y: 0, width: fullWidth, height: barHeightPx, radius: 0 }]);

    // D3D exclusive games stay hidden and click-through before Ctrl+], and become interactive on Ctrl+].
    const d3dHidden = resolveMenuBarAutohideState({
      mode: "never",
      isFullscreen: false,
      isD3dExclusive: true,
      isHoveredTopEdge: true,
      isMenuOpen: false,
      gameOverlayReveal: false,
    });
    expect(
      resolveMenuBarClickThroughRects({
        autohideState: d3dHidden,
        isFullscreen: false,
        isD3dExclusive: true,
        gameOverlayReveal: false,
        fullWidth,
        barHeightPx,
        scale,
      })
    ).toEqual([]);
    const d3dRevealed = resolveMenuBarAutohideState({
      mode: "never",
      isFullscreen: false,
      isD3dExclusive: true,
      isHoveredTopEdge: false,
      isMenuOpen: false,
      gameOverlayReveal: true,
    });
    expect(
      resolveMenuBarClickThroughRects({
        autohideState: d3dRevealed,
        isFullscreen: false,
        isD3dExclusive: true,
        gameOverlayReveal: true,
        fullWidth,
        barHeightPx,
        scale,
      })
    ).toEqual([{ x: 0, y: 0, width: fullWidth, height: barHeightPx, radius: 0 }]);

    // "always" autohide on desktop exposes thin top edge hover trigger strip.
    const alwaysDesktop = resolveMenuBarAutohideState({
      mode: "always",
      isFullscreen: false,
      isD3dExclusive: false,
      isHoveredTopEdge: false,
      isMenuOpen: false,
    });
    expect(
      resolveMenuBarClickThroughRects({
        autohideState: alwaysDesktop,
        isFullscreen: false,
        isD3dExclusive: false,
        gameOverlayReveal: false,
        fullWidth,
        barHeightPx,
        scale,
      })
    ).toEqual([{ x: 0, y: 0, width: fullWidth, height: 4, radius: 0 }]);
  });

  it("bounds pre-open metadata refreshes with withTimeoutFallback", async () => {
    const fast = await withTimeoutFallback(Promise.resolve("fresh"), "cached", 200);
    expect(fast).toBe("fresh");

    const slow = await withTimeoutFallback(
      new Promise<string>(() => {
        // intentionally never settles
      }),
      "cached",
      15
    );
    expect(slow).toBe("cached");
  });
});
