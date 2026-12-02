import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useAppearanceStore } from "../design/appearanceStore";
import { getNativeBridge, resetNativeBridgeForTest } from "../shared/ipc/bridge";
import { DesktopDockPane } from "./DesktopDockPane";

describe("DesktopDockPane autostart switch", () => {
  beforeEach(() => {
    resetNativeBridgeForTest();
    useAppearanceStore.setState({ language: "en" });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders 'Launch with Windows' switch in English by default, toggles autostart, and translates to uk/ru", async () => {
    render(<DesktopDockPane />);

    const sw = await screen.findByTestId("shell-autostart-switch");
    expect(sw.getAttribute("aria-label")).toBe("Launch with Windows");
    expect(screen.getByText("Launch with Windows")).toBeTruthy();
    expect(sw.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(sw);
    await waitFor(() => {
      expect(sw.getAttribute("aria-checked")).toBe("true");
    });
    expect(await getNativeBridge().getShellAutostart()).toBe(true);

    fireEvent.click(sw);
    await waitFor(() => {
      expect(sw.getAttribute("aria-checked")).toBe("false");
    });
    expect(await getNativeBridge().getShellAutostart()).toBe(false);

    useAppearanceStore.setState({ language: "ru" });
    expect(await screen.findByText("Запуск вместе с Windows")).toBeTruthy();

    useAppearanceStore.setState({ language: "uk" });
    expect(await screen.findByText("Запуск разом із Windows")).toBeTruthy();
  });

  it("shows an accessible alert if setShellAutostart fails", async () => {
    const bridge = getNativeBridge();
    vi.spyOn(bridge, "setShellAutostart").mockRejectedValueOnce(new Error("Registry denied"));

    render(<DesktopDockPane />);

    const sw = await screen.findByTestId("shell-autostart-switch");
    fireEvent.click(sw);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Registry denied");
    expect(sw.getAttribute("aria-checked")).toBe("false");
  });
});
