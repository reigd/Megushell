import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.hoisted(() => {
  if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

import { useAppearanceStore } from "../design/appearanceStore";
import { MenuBarStatusPopover } from "../menubar/MenuBarPopovers";
import { MenuBarStrip } from "../menubar/MenuBarStrip";
import { buildMenuBarMenus } from "../menubar/menuGeometry";
import { filterVisibleTrayIcons, getTrayIconFilterKey } from "../menubar/trayFilter";
import { getNativeBridge, resetNativeBridgeForTest } from "../shared/ipc/bridge";
import type { TrayIconEntry } from "../shared/ipc/types";
import { SettingsShellView } from "./SettingsWindowApp";
import { TrayPane } from "./TrayPane";

const SAMPLE_TRAY_ICONS: TrayIconEntry[] = [
  {
    id: "h:0x1001:1",
    ownerHwnd: 0x1001,
    uid: 1,
    pid: 4100,
    tooltip: "Steam",
    appName: "Steam",
    exePath: "C:\\Program Files (x86)\\Steam\\steam.exe",
    iconDataUrl: "data:image/png;base64,AAAA",
  },
  {
    id: "h:0x2002:2",
    ownerHwnd: 0x2002,
    uid: 2,
    pid: 4200,
    tooltip: "Telegram Desktop",
    appName: "Telegram",
    exePath: "C:\\Apps\\Telegram\\Telegram.exe",
    iconDataUrl: "data:image/png;base64,BBBB",
  },
  {
    id: "g:{12345678-1234-1234-1234-1234567890ab}",
    ownerHwnd: 0x3003,
    uid: 0,
    pid: 4300,
    tooltip: "Lightshot",
    appName: "Lightshot",
    exePath: "C:\\Apps\\Lightshot\\Lightshot.exe",
    iconDataUrl: null,
  },
];

describe("TrayPane & tray icon visibility filtering", () => {
  beforeEach(() => {
    resetNativeBridgeForTest();
    useAppearanceStore.setState({
      showTrayIcons: true,
      collapseTrayIcons: false,
      hiddenTrayIcons: [],
      reduceMotion: true,
      language: "en",
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("derives stable tray keys across HWND changes and filters hidden icons", () => {
    const first = SAMPLE_TRAY_ICONS[0]!;
    const restartedSameApp: TrayIconEntry = {
      ...first,
      id: "h:0x9999:1",
      ownerHwnd: 0x9999,
      pid: 9800,
    };
    const secondUidSameExe: TrayIconEntry = {
      ...first,
      id: "h:0x1001:2",
      uid: 2,
    };
    const guidIcon = SAMPLE_TRAY_ICONS[2]!;

    expect(getTrayIconFilterKey(first)).toBe("exe:c:\\program files (x86)\\steam\\steam.exe#1");
    expect(getTrayIconFilterKey(restartedSameApp)).toBe(getTrayIconFilterKey(first));
    expect(getTrayIconFilterKey(secondUidSameExe)).not.toBe(getTrayIconFilterKey(first));
    expect(getTrayIconFilterKey(guidIcon)).toBe("g:{12345678-1234-1234-1234-1234567890ab}");

    const visible = filterVisibleTrayIcons(SAMPLE_TRAY_ICONS, [getTrayIconFilterKey(first)]);
    expect(visible.map((ic) => ic.appName)).toEqual(["Telegram", "Lightshot"]);
  });

  it("navigates to Tray pane in English and Russian, hides/shows icons, and restores offline hidden keys", async () => {
    const bridge = getNativeBridge();
    vi.spyOn(bridge, "enumerateTrayIcons").mockResolvedValue(SAMPLE_TRAY_ICONS);
    const saveSpy = vi.spyOn(bridge, "saveShellSettings");

    const onPaneChange = vi.fn();
    const { rerender } = render(<SettingsShellView pane="appearance" onPaneChange={onPaneChange} />);

    const trayTab = screen.getByRole("button", { name: "Tray" });
    fireEvent.click(trayTab);
    expect(onPaneChange).toHaveBeenCalledWith("tray");

    rerender(<SettingsShellView pane="tray" onPaneChange={onPaneChange} />);

    await waitFor(() => {
      expect(screen.getByText("Steam")).toBeTruthy();
      expect(screen.getByText("Telegram")).toBeTruthy();
    });
    expect(screen.getByText("3 of 3 active icons shown")).toBeTruthy();

    const steamSwitch = screen.getByTestId("tray-visibility-switch-0");
    expect(steamSwitch.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(steamSwitch);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalled();
    });
    expect(saveSpy.mock.calls.at(-1)?.[0].hiddenTrayIcons).toEqual([
      "exe:c:\\program files (x86)\\steam\\steam.exe#1",
    ]);
    expect(steamSwitch.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("2 of 3 active icons shown")).toBeTruthy();

    // Switch back ON removes it from hiddenTrayIcons
    fireEvent.click(steamSwitch);
    await waitFor(() => {
      expect(saveSpy.mock.calls.at(-1)?.[0].hiddenTrayIcons).toEqual([]);
    });
    expect(steamSwitch.getAttribute("aria-checked")).toBe("true");

    // Hide two icons and test "Show All"
    fireEvent.click(steamSwitch);
    fireEvent.click(screen.getByTestId("tray-visibility-switch-1"));
    await waitFor(() => {
      expect(useAppearanceStore.getState().hiddenTrayIcons).toHaveLength(2);
    });
    fireEvent.click(screen.getByRole("button", { name: "Show All" }));
    await waitFor(() => {
      expect(useAppearanceStore.getState().hiddenTrayIcons).toEqual([]);
    });

    // Russian localized navigation & labels
    useAppearanceStore.setState({ language: "ru" });
    rerender(<SettingsShellView pane="tray" onPaneChange={onPaneChange} />);
    expect(screen.getByRole("button", { name: "Трей" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Трей" })).toBeTruthy();
  });

  it("shows offline hidden tray entries and lets the user restore them", async () => {
    const bridge = getNativeBridge();
    vi.spyOn(bridge, "enumerateTrayIcons").mockResolvedValue([SAMPLE_TRAY_ICONS[0]!]);
    const saveSpy = vi.spyOn(bridge, "saveShellSettings");

    useAppearanceStore.setState({
      hiddenTrayIcons: ["exe:c:\\apps\\discord\\discord.exe#1"],
    });

    render(<TrayPane />);

    await waitFor(() => {
      expect(screen.getByText("Hidden (Not Running)")).toBeTruthy();
      expect(screen.getByText("discord.exe")).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("tray-offline-show-0"));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalled();
    });
    expect(saveSpy.mock.calls.at(-1)?.[0].hiddenTrayIcons).toEqual([]);
    expect(screen.queryByText("Hidden (Not Running)")).toBeNull();
  });

  it("hides configured tray icons in both inline MenuBarStrip and tray-drawer popover and restores them live", () => {
    const baseSettings = useAppearanceStore.getState().toShellSettingsDto();
    const status = {
      hasBattery: true,
      onAcPower: true,
      isCharging: true,
      batteryPercent: 87,
      batterySecondsRemaining: 14700,
      networkKind: "wifi" as const,
      wifiSignal: 88,
      networkName: "Studio-5G",
      ipv4: "192.168.1.42",
      volumeLevel: 0.64,
      volumeMuted: false,
      audioDevices: [],
      username: "Alex",
      osPrefers24h: false,
      inputSourceCode: "RU",
    };
    const menus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status,
      themePreference: "light",
    });

    const hiddenSteam = [getTrayIconFilterKey(SAMPLE_TRAY_ICONS[0]!)];

    const { container, rerender } = render(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, showTrayIcons: true, hiddenTrayIcons: hiddenSteam }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={SAMPLE_TRAY_ICONS}
        onTriggerClick={vi.fn()}
      />
    );

    const renderedInlineIds = Array.from(container.querySelectorAll("[data-tray-icon-id]")).map(
      (el) => el.getAttribute("data-tray-icon-id")
    );
    expect(renderedInlineIds).toEqual([
      SAMPLE_TRAY_ICONS[1]!.id,
      SAMPLE_TRAY_ICONS[2]!.id,
    ]);

    rerender(
      <MenuBarStrip
        menus={menus}
        settings={{ ...baseSettings, showTrayIcons: true, hiddenTrayIcons: [] }}
        theme="light"
        wallpaperTopLuminance={0.72}
        status={status}
        now={new Date(2026, 11, 3, 2, 23)}
        activeTrigger={null}
        trayIcons={SAMPLE_TRAY_ICONS}
        onTriggerClick={vi.fn()}
      />
    );

    expect(container.querySelectorAll("[data-tray-icon-id]").length).toBe(3);

    cleanup();

    const { container: drawerContainer } = render(
      <MenuBarStatusPopover
        kind="tray-drawer"
        slider={0.5}
        theme="light"
        reduceTransparency={false}
        reduceMotion={true}
        status={status}
        settings={{
          ...baseSettings,
          showTrayIcons: true,
          collapseTrayIcons: true,
          hiddenTrayIcons: hiddenSteam,
        }}
        trayIcons={SAMPLE_TRAY_ICONS}
        onUpdateShellSettings={vi.fn()}
        onVolumeChange={vi.fn()}
        onOpenSystemAction={vi.fn()}
        onOpenMenuBarSettings={vi.fn()}
      />
    );

    const drawerIds = Array.from(drawerContainer.querySelectorAll("[data-tray-icon-id]")).map((el) =>
      el.getAttribute("data-tray-icon-id")
    );
    expect(drawerIds).toEqual([SAMPLE_TRAY_ICONS[1]!.id, SAMPLE_TRAY_ICONS[2]!.id]);
    expect(drawerContainer.textContent).toContain("2 active icons");
  });
});
