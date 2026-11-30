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
import { getNativeBridge, resetNativeBridgeForTest } from "../shared/ipc/bridge";
import { CustomizationPane } from "./CustomizationPane";
import { SettingsShellView } from "./SettingsWindowApp";

describe("CustomizationPane & Settings tab", () => {
  beforeEach(() => {
    resetNativeBridgeForTest();
    useAppearanceStore.setState({
      showMenuBarBackground: false,
      reduceMotion: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders 'Фон верхней панели' with Apple logo on left, GGShell logo on right, and toggles showMenuBarBackground", async () => {
    render(<CustomizationPane />);

    expect(screen.getByText("Фон верхней панели")).toBeTruthy();
    const sw = screen.getByTestId("customization-menubar-bg-switch");
    const appleLogo = screen.getByTestId("menubar-bg-apple-logo");
    const appLogo = screen.getByTestId("menubar-bg-app-logo");

    expect(sw.getAttribute("aria-label")).toBe("Фон верхней панели");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(appleLogo.className).toContain("is-active");
    expect(appLogo.className).not.toContain("is-active");

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("true");
      expect(appleLogo.className).not.toContain("is-active");
      expect(appLogo.className).toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.showMenuBarBackground).toBe(true);
    });

    fireEvent.click(sw);

    await waitFor(async () => {
      expect(sw.getAttribute("aria-checked")).toBe("false");
      expect(appleLogo.className).toContain("is-active");
      expect(appLogo.className).not.toContain("is-active");
      const saved = await getNativeBridge().getShellSettings();
      expect(saved.showMenuBarBackground).toBe(false);
    });
  });

  it("exposes 'Кастомизация' tab in SettingsShellView navigation", () => {
    const onPaneChange = vi.fn();
    render(<SettingsShellView pane="appearance" onPaneChange={onPaneChange} />);

    const tab = screen.getByRole("button", { name: "Кастомизация" });
    expect(tab).toBeTruthy();
    fireEvent.click(tab);
    expect(onPaneChange).toHaveBeenCalledWith("customization");
  });
});
