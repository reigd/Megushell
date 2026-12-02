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
import { DockContextMenu } from "../dock/DockContextMenu";
import { MenuBarStatusPopover } from "../menubar/MenuBarPopovers";
import { buildMenuBarMenus, formatMenuBarClockParts } from "../menubar/menuGeometry";
import { ForceQuitDialogView, PowerConfirmDialogView } from "../menubar/SystemDialogs";
import { formatSecondsUnit, formatWindowCount } from "../shared/i18n";
import { EN_MESSAGES } from "../shared/i18n/en";
import { RU_MESSAGES } from "../shared/i18n/ru";
import { UK_MESSAGES } from "../shared/i18n/uk";
import { getNativeBridge, resetNativeBridgeForTest } from "../shared/ipc/bridge";
import type { SystemStatusSnapshot, TrackedWindow } from "../shared/ipc/types";
import { LanguagePane } from "./LanguagePane";
import { SettingsShellView } from "./SettingsWindowApp";

const SAMPLE_STATUS: SystemStatusSnapshot = {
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
  audioDevices: [],
  username: "Alex",
  osPrefers24h: false,
};

const SAMPLE_WINDOWS: TrackedWindow[] = [
  {
    hwnd: 101,
    pid: 202,
    title: "Editor",
    exePath: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
    aumid: "",
    isMinimized: false,
    isForeground: true,
    isFlashing: false,
    isUwp: false,
    iconDataUrl: null,
    iconFullBleed: true,
  },
  {
    hwnd: 102,
    pid: 202,
    title: "Settings",
    exePath: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
    aumid: "",
    isMinimized: false,
    isForeground: false,
    isFlashing: false,
    isUwp: false,
    iconDataUrl: null,
    iconFullBleed: true,
  },
];

describe("LanguagePane & i18n localization", () => {
  beforeEach(() => {
    resetNativeBridgeForTest();
    useAppearanceStore.setState({
      language: "en",
      reduceMotion: true,
      clockUse24h: false,
      showClockDate: true,
      showDayOfWeek: true,
      showClockSeconds: false,
      showClockAmPm: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("ensures EN, UK, and RU dictionaries share identical non-empty keys", () => {
    const enKeys = Object.keys(EN_MESSAGES).sort();
    const ukKeys = Object.keys(UK_MESSAGES).sort();
    const ruKeys = Object.keys(RU_MESSAGES).sort();
    expect(ukKeys).toEqual(enKeys);
    expect(ruKeys).toEqual(enKeys);

    for (const k of enKeys) {
      const key = k as keyof typeof EN_MESSAGES;
      expect(EN_MESSAGES[key].trim().length).toBeGreaterThan(0);
      expect(UK_MESSAGES[key].trim().length).toBeGreaterThan(0);
      expect(RU_MESSAGES[key].trim().length).toBeGreaterThan(0);
    }
  });

  it("formats Slavic plurals accurately for window counts and countdown seconds", () => {
    expect(formatWindowCount("en", 1)).toBe("1 window");
    expect(formatWindowCount("en", 2)).toBe("2 windows");
    expect(formatWindowCount("uk", 1)).toBe("1 вікно");
    expect(formatWindowCount("uk", 2)).toBe("2 вікна");
    expect(formatWindowCount("uk", 5)).toBe("5 вікон");
    expect(formatWindowCount("uk", 11)).toBe("11 вікон");
    expect(formatWindowCount("uk", 21)).toBe("21 вікно");
    expect(formatWindowCount("ru", 1)).toBe("1 окно");
    expect(formatWindowCount("ru", 2)).toBe("2 окна");
    expect(formatWindowCount("ru", 5)).toBe("5 окон");
    expect(formatWindowCount("ru", 12)).toBe("12 окон");
    expect(formatWindowCount("ru", 22)).toBe("22 окна");

    expect(formatSecondsUnit("en", 1)).toBe("second");
    expect(formatSecondsUnit("en", 5)).toBe("seconds");
    expect(formatSecondsUnit("uk", 1)).toBe("секунду");
    expect(formatSecondsUnit("uk", 2)).toBe("секунди");
    expect(formatSecondsUnit("uk", 5)).toBe("секунд");
    expect(formatSecondsUnit("uk", 11)).toBe("секунд");
    expect(formatSecondsUnit("uk", 21)).toBe("секунду");
    expect(formatSecondsUnit("ru", 1)).toBe("секунду");
    expect(formatSecondsUnit("ru", 4)).toBe("секунды");
    expect(formatSecondsUnit("ru", 14)).toBe("секунд");
    expect(formatSecondsUnit("ru", 22)).toBe("секунды");
  });

  it("defaults to English ('en'), persists Ukrainian ('uk') and Russian ('ru'), and syncs document.documentElement.lang", async () => {
    render(<LanguagePane />);

    const enOption = screen.getByTestId("language-option-en");
    const ukOption = screen.getByTestId("language-option-uk");
    const ruOption = screen.getByTestId("language-option-ru");

    expect(enOption.getAttribute("aria-checked")).toBe("true");
    expect(ukOption.getAttribute("aria-checked")).toBe("false");
    expect(ruOption.getAttribute("aria-checked")).toBe("false");
    expect(document.documentElement.lang).toBe("en");

    fireEvent.click(ukOption);

    await waitFor(async () => {
      expect(ukOption.getAttribute("aria-checked")).toBe("true");
      expect(document.documentElement.lang).toBe("uk");
      expect(screen.getByText("Мова інтерфейсу")).toBeTruthy();
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.language).toBe("uk");
    });

    fireEvent.click(ruOption);

    await waitFor(async () => {
      expect(ruOption.getAttribute("aria-checked")).toBe("true");
      expect(document.documentElement.lang).toBe("ru");
      expect(screen.getByText("Язык интерфейса")).toBeTruthy();
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.language).toBe("ru");
    });
  });

  it("updates SettingsShellView, ControlCenter, DockContextMenu, and SystemDialogs immediately on language switch", () => {
    const onPaneChange = vi.fn();
    const { rerender } = render(
      <SettingsShellView pane="language" onPaneChange={onPaneChange} />
    );

    expect(screen.getByRole("heading", { name: "Language" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Appearance" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Desktop & Dock" })).toBeTruthy();

    fireEvent.click(screen.getByTestId("language-option-uk"));
    rerender(<SettingsShellView pane="language" onPaneChange={onPaneChange} />);
    expect(screen.getByRole("heading", { name: "Мова" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Оформлення" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Робочий стіл і Dock" })).toBeTruthy();

    fireEvent.click(screen.getByTestId("language-option-ru"));
    rerender(<SettingsShellView pane="language" onPaneChange={onPaneChange} />);
    expect(screen.getByRole("heading", { name: "Язык" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Оформление" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Рабочий стол и Dock" })).toBeTruthy();

    cleanup();

    useAppearanceStore.setState({ language: "uk" });
    const dtoUk = useAppearanceStore.getState().toShellSettingsDto();
    render(
      <>
        <MenuBarStatusPopover
          kind="control-center"
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          status={SAMPLE_STATUS}
          settings={dtoUk}
          onVolumeChange={vi.fn()}
          onUpdateShellSettings={vi.fn()}
          onOpenSystemAction={vi.fn()}
          onOpenMenuBarSettings={vi.fn()}
        />
        <DockContextMenu
          payload={{
            slotId: "pin:code",
            appLabel: "VS Code",
            kind: "app",
            exePath: "C:\\Code.exe",
            aumid: "",
            args: "",
            isPinned: true,
            isRunning: true,
            isBackgroundOnly: false,
            pids: [202],
            windows: [],
            openAtLogin: false,
            anchorScreenX: 300,
            anchorScreenY: 800,
            position: "bottom",
          }}
          slider={0.5}
          theme="light"
          reduceTransparency={false}
          reduceMotion
          onAction={vi.fn()}
          onDismiss={vi.fn()}
        />
        <ForceQuitDialogView
          windows={SAMPLE_WINDOWS}
          onForceQuit={vi.fn()}
          onClose={vi.fn()}
        />
        <PowerConfirmDialogView
          kind="restart"
          username="Alex"
          initialSeconds={2}
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />
      </>
    );

    expect(screen.getByText("Змінити елементи")).toBeTruthy();
    expect(screen.getByText("Параметри")).toBeTruthy();
    expect(screen.getByText("2 вікна")).toBeTruthy();
    expect(screen.getByText("Ви справді хочете перезавантажити компʼютер зараз?")).toBeTruthy();
    expect(screen.getByText("Скасувати")).toBeTruthy();
  });

  it("localizes buildMenuBarMenus and formatMenuBarClockParts for uk and ru", () => {
    const sampleDate = new Date(2026, 2, 21, 14, 5, 0);
    const ukClock = formatMenuBarClockParts(sampleDate, {
      showDayOfWeek: true,
      showClockDate: true,
      clockUse24h: true,
      showClockSeconds: false,
      language: "uk",
    });
    expect(ukClock.timePart).toBe("14:05");
    expect(ukClock.datePart.length).toBeGreaterThan(2);

    const ukMenus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status: SAMPLE_STATUS,
      themePreference: "auto",
      language: "uk",
    });
    expect(ukMenus.find((m) => m.key === "file")?.title).toBe("Файл");
    expect(ukMenus.find((m) => m.key === "edit")?.title).toBe("Правка");
    expect(ukMenus.find((m) => m.key === "view")?.title).toBe("Вигляд");
    expect(ukMenus.find((m) => m.key === "go")?.title).toBe("Перехід");
    expect(ukMenus.find((m) => m.key === "window")?.title).toBe("Вікно");

    const ruMenus = buildMenuBarMenus({
      frontWindow: null,
      allWindows: [],
      recentItems: [],
      status: SAMPLE_STATUS,
      themePreference: "auto",
      language: "ru",
    });
    expect(ruMenus.find((m) => m.key === "file")?.title).toBe("Файл");
    expect(ruMenus.find((m) => m.key === "edit")?.title).toBe("Правка");
    expect(ruMenus.find((m) => m.key === "view")?.title).toBe("Вид");
    expect(ruMenus.find((m) => m.key === "go")?.title).toBe("Переход");
    expect(ruMenus.find((m) => m.key === "window")?.title).toBe("Окно");
  });
});
