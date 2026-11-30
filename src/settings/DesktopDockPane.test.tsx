import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getNativeBridge, resetNativeBridgeForTest } from "../shared/ipc/bridge";
import { DesktopDockPane } from "./DesktopDockPane";

describe("DesktopDockPane autostart switch", () => {
  beforeEach(() => {
    resetNativeBridgeForTest();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders 'Запуск вместе с виндовс' switch and toggles autostart on and off", async () => {
    render(<DesktopDockPane />);

    const sw = await screen.findByTestId("shell-autostart-switch");
    expect(sw.getAttribute("aria-label")).toBe("Запуск вместе с виндовс");
    expect(screen.getByText("Запуск вместе с виндовс")).toBeTruthy();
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
