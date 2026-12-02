import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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

import { useAppearanceStore } from "../../design/appearanceStore";
import { ForceQuitDialogView, PowerConfirmDialogView } from "../../menubar/SystemDialogs";
import { SettingsShellView } from "../../settings/SettingsWindowApp";
import { MacTrafficLights } from "./MacTrafficLights";

describe("MacTrafficLights", () => {
  beforeEach(() => {
    useAppearanceStore.setState({ language: "en", reduceMotion: true });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders close and minimize glyphs on SettingsShellView while keeping disabled dot blank", () => {
    const onClose = vi.fn();
    const onMinimize = vi.fn();
    const onDragHeader = vi.fn();
    const { container } = render(
      <SettingsShellView
        pane="appearance"
        onPaneChange={vi.fn()}
        onClose={onClose}
        onMinimize={onMinimize}
        onDragHeader={onDragHeader}
      />
    );

    const closeBtn = screen.getByRole("button", { name: "Close System Settings" });
    const minimizeBtn = screen.getByRole("button", { name: "Minimize System Settings" });
    const disabledDot = container.querySelector(".gg-traffic-dot.is-disabled");

    expect(closeBtn.querySelector('[data-traffic-glyph="close"]')).toBeTruthy();
    expect(minimizeBtn.querySelector('[data-traffic-glyph="minimize"]')).toBeTruthy();
    expect(disabledDot).toBeTruthy();
    expect(disabledDot?.querySelector(".gg-traffic-glyph")).toBeNull();

    fireEvent.mouseDown(closeBtn, { button: 0 });
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDragHeader).not.toHaveBeenCalled();

    fireEvent.mouseDown(minimizeBtn, { button: 0 });
    fireEvent.click(minimizeBtn);
    expect(onMinimize).toHaveBeenCalledTimes(1);
    expect(onDragHeader).not.toHaveBeenCalled();
  });

  it("renders close glyph and two blank disabled dots on ForceQuitDialogView and PowerConfirmDialogView", () => {
    const onClose = vi.fn();
    const onDragFq = vi.fn();
    const { container: fqContainer } = render(
      <ForceQuitDialogView
        windows={[]}
        onForceQuit={vi.fn()}
        onClose={onClose}
        onDragTitlebar={onDragFq}
      />
    );

    const fqClose = screen.getByRole("button", { name: "Close Force Quit dialog" });
    expect(fqClose.querySelector('[data-traffic-glyph="close"]')).toBeTruthy();
    const fqDisabled = fqContainer.querySelectorAll(".gg-traffic-dot.is-disabled");
    expect(fqDisabled).toHaveLength(2);
    fqDisabled.forEach((dot) => expect(dot.querySelector(".gg-traffic-glyph")).toBeNull());

    fireEvent.mouseDown(fqClose, { button: 0 });
    fireEvent.click(fqClose);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDragFq).not.toHaveBeenCalled();

    cleanup();

    const onCancel = vi.fn();
    const onDragPower = vi.fn();
    const { container: powerContainer } = render(
      <PowerConfirmDialogView
        kind="restart"
        username="Alex"
        initialSeconds={60}
        onConfirm={vi.fn()}
        onCancel={onCancel}
        onDragTitlebar={onDragPower}
      />
    );

    const powerClose = screen.getByRole("button", { name: "Cancel power action" });
    expect(powerClose.querySelector('[data-traffic-glyph="close"]')).toBeTruthy();
    const powerDisabled = powerContainer.querySelectorAll(".gg-traffic-dot.is-disabled");
    expect(powerDisabled).toHaveLength(2);
    powerDisabled.forEach((dot) => expect(dot.querySelector(".gg-traffic-glyph")).toBeNull());

    fireEvent.mouseDown(powerClose, { button: 0 });
    fireEvent.click(powerClose);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDragPower).not.toHaveBeenCalled();
  });

  it("supports optional zoom dot with diagonal zoom glyph", () => {
    const onZoom = vi.fn();
    render(
      <MacTrafficLights
        closeLabel="Close"
        onClose={vi.fn()}
        minimizeLabel="Minimize"
        onMinimize={vi.fn()}
        zoomLabel="Zoom"
        onZoom={onZoom}
      />
    );

    const zoomBtn = screen.getByRole("button", { name: "Zoom" });
    expect(zoomBtn.querySelector('[data-traffic-glyph="zoom"]')).toBeTruthy();
    fireEvent.click(zoomBtn);
    expect(onZoom).toHaveBeenCalledTimes(1);
  });
});
