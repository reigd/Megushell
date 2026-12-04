import { describe, expect, it, beforeEach } from "vitest";
import { getNativeBridge, resetNativeBridgeForTest } from "./bridge";

describe("NativeBridge sandbox fallback", () => {
  beforeEach(() => {
    resetNativeBridgeForTest();
  });

  it("uses mock native bridge when not inside Tauri", async () => {
    const bridge = getNativeBridge();
    expect(bridge.isNative).toBe(false);

    const monitors = await bridge.getMonitors();
    expect(monitors.length).toBeGreaterThan(0);
    expect(monitors[0]?.isPrimary).toBe(true);
  });

  it("updates work area when toggling spike appbar in mock", async () => {
    const bridge = getNativeBridge();
    const initial = await bridge.getMonitors();
    expect(initial[0]?.workTop).toBe(0);

    const reserved = await bridge.setSpikeAppBar(true, 28);
    expect(reserved[0]?.workTop).toBe(28);

    const released = await bridge.setSpikeAppBar(false, 28);
    expect(released[0]?.workTop).toBe(0);
  });

  it("captures blurred wallpaper svg preview and enumerates windows", async () => {
    const bridge = getNativeBridge();
    const wall = await bridge.captureBlurredWallpaper(0, 18);
    expect(wall.dataUrl.startsWith("data:image/svg+xml")).toBe(true);

    const windows = await bridge.enumerateWindows(false);
    expect(windows.length).toBe(3);
    expect(windows[0]?.title).toContain("Explorer");
  });

  it("toggles shell autostart cleanly in mock bridge", async () => {
    const bridge = getNativeBridge();
    expect(await bridge.getShellAutostart()).toBe(false);
    expect(await bridge.setShellAutostart(true)).toBe(true);
    expect(await bridge.getShellAutostart()).toBe(true);
    expect(await bridge.setShellAutostart(false)).toBe(false);
    expect(await bridge.getShellAutostart()).toBe(false);
  });

  it("queries and empties mock recycle bin state and notifies subscribers", async () => {
    const bridge = getNativeBridge();
    const initial = await bridge.getRecycleBinState();
    expect(initial.hasItems).toBe(true);
    expect(initial.itemCount).toBeGreaterThan(0);

    const events: boolean[] = [];
    const unlisten = await bridge.onRecycleBinChanged((st) => events.push(st.hasItems));
    const cleared = await bridge.emptyRecycleBin();
    unlisten();

    expect(cleared.hasItems).toBe(false);
    expect(cleared.itemCount).toBe(0);
    expect((await bridge.getRecycleBinState()).hasItems).toBe(false);
    expect(events).toEqual([false]);
  });
});
