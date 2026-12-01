import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ResolvedTheme } from "../design/glass.tokens";
import { resolveMenuBarAppearance } from "../design/menubar.tokens";
import {
  BatteryStatusIcon,
  BluetoothStatusIcon,
  ControlCenterStatusIcon,
  DisplayStatusIcon,
  EthernetStatusIcon,
  InputSourceBadge,
  MenuBarLogo,
  OverflowStatusIcon,
  SpotlightStatusIcon,
  VolumeStatusIcon,
  WifiStatusIcon,
} from "../assets/slots/icons";
import {
  DEFAULT_STATUS_ITEM_ORDER,
  type MovableStatusItemId,
  type ShellSettings,
  type SystemStatusSnapshot,
} from "../shared/ipc/types";
import { formatMenuBarClockParts } from "./menuGeometry";
import type { TopMenuDefinition, TopMenuKey } from "./menuTypes";

export type BarTriggerKey =
  | TopMenuKey
  | "calendar"
  | "network"
  | "battery"
  | "sound"
  | "display"
  | "bluetooth"
  | "input-source"
  | "overflow"
  | "control-center"
  | "spotlight";

export interface MenuBarStripProps {
  menus: TopMenuDefinition[];
  settings: ShellSettings;
  theme: ResolvedTheme;
  wallpaperTopLuminance: number;
  status: SystemStatusSnapshot;
  now: Date;
  activeTrigger: BarTriggerKey | null;
  hiddenByAutohide?: boolean;
  forceShowBatteryInPreview?: boolean;
  onTriggerClick: (
    key: BarTriggerKey,
    buttonEl: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[]
  ) => void;
  onTriggerHover: (
    key: BarTriggerKey,
    buttonEl: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[]
  ) => void;
  onShowDesktop?: () => void;
  onReorderStatusItems?: (nextOrder: MovableStatusItemId[]) => void;
  onQuickVolumeStep?: (delta: number) => void;
  onQuickBrightnessStep?: (delta: number) => void;
}

const NOMINAL_ITEM_WIDTH: Record<MovableStatusItemId, number> = {
  bluetooth: 26,
  display: 26,
  "input-source": 34,
  sound: 26,
  battery: 34,
  network: 28,
  spotlight: 26,
};

function renderClockTimeWithFlash(timePart: string, flashEnabled: boolean, oddSecond: boolean, reduceMotion: boolean): ReactNode {
  if (!flashEnabled || reduceMotion) return timePart;
  const segments = timePart.split(":");
  if (segments.length < 2) return timePart;
  return segments.map((seg, idx) => (
    <span key={idx}>
      {idx > 0 && (
        <span
          className="gg-mb-clock-colon"
          style={{ opacity: oddSecond ? 0.28 : 1 }}
        >
          :
        </span>
      )}
      {seg}
    </span>
  ));
}

export function MenuBarStrip({
  menus,
  settings,
  theme,
  wallpaperTopLuminance,
  status,
  now,
  activeTrigger,
  hiddenByAutohide = false,
  forceShowBatteryInPreview = false,
  onTriggerClick,
  onTriggerHover,
  onShowDesktop,
  onReorderStatusItems,
  onQuickVolumeStep,
  onQuickBrightnessStep,
}: MenuBarStripProps) {
  const appearance = resolveMenuBarAppearance({
    wallpaperTopLuminance,
    showBackground: settings.showMenuBarBackground,
    theme,
    liquidGlass: settings.liquidGlass,
    reduceTransparency: settings.reduceTransparency,
  });
  const { tone } = appearance;

  const stripRef = useRef<HTMLDivElement | null>(null);
  const leftRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef<HTMLDivElement | null>(null);
  const movableWidthMapRef = useRef<Map<MovableStatusItemId, number>>(new Map());

  const [stripWidth, setStripWidth] = useState(0);
  const [draggingId, setDraggingId] = useState<MovableStatusItemId | null>(null);

  const showBattery = settings.showBattery && (status.hasBattery || forceShowBatteryInPreview);
  const showBluetooth = (settings.showBluetooth ?? false) && (status.bluetoothAvailable ?? true);
  const showDisplay = settings.showDisplay ?? false;
  const showInputSource = settings.showInputSource ?? true;
  const effectiveVolume = status.volumeMuted ? 0 : status.volumeLevel;

  const orderedMovableItems = useMemo<MovableStatusItemId[]>(() => {
    const rawOrder = settings.statusItemOrder?.length
      ? settings.statusItemOrder
      : DEFAULT_STATUS_ITEM_ORDER;
    const seen = new Set<MovableStatusItemId>();
    const fullOrder: MovableStatusItemId[] = [];
    for (const id of rawOrder) {
      if (!seen.has(id)) {
        seen.add(id);
        fullOrder.push(id);
      }
    }
    for (const def of DEFAULT_STATUS_ITEM_ORDER) {
      if (!seen.has(def)) {
        seen.add(def);
        fullOrder.push(def);
      }
    }
    return fullOrder.filter((id) => {
      switch (id) {
        case "bluetooth":
          return showBluetooth;
        case "display":
          return showDisplay;
        case "input-source":
          return showInputSource;
        case "sound":
          return settings.showSound;
        case "battery":
          return showBattery;
        case "network":
          return settings.showWifi;
        case "spotlight":
          return settings.showSpotlight ?? true;
      }
    });
  }, [
    settings.showSound,
    settings.showSpotlight,
    settings.showWifi,
    settings.statusItemOrder,
    showBattery,
    showBluetooth,
    showDisplay,
    showInputSource,
  ]);

  // Measure strip and child widths to support macOS 27 native `»` overflow folding.
  useEffect(() => {
    const stripEl = stripRef.current;
    if (!stripEl) return;
    const measure = () => {
      setStripWidth(stripEl.clientWidth || 0);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(stripEl);
    if (leftRef.current) ro.observe(leftRef.current);
    if (pinnedRef.current) ro.observe(pinnedRef.current);
    return () => ro.disconnect();
  }, [menus.length, orderedMovableItems.length, settings.showBatteryPercent, settings.showClockSeconds]);

  const { visibleMovableItems, overflowItems } = useMemo(() => {
    if (stripWidth <= 0 || orderedMovableItems.length === 0) {
      return { visibleMovableItems: orderedMovableItems, overflowItems: [] as MovableStatusItemId[] };
    }
    const leftW = leftRef.current?.scrollWidth ?? menus.length * 52 + 40;
    const pinnedW = pinnedRef.current?.scrollWidth ?? 168;
    const availableForMovable = stripWidth - leftW - pinnedW - 24;

    const getWidth = (id: MovableStatusItemId): number => {
      const measured = movableWidthMapRef.current.get(id);
      if (measured && measured > 0) return measured;
      if (id === "battery" && settings.showBatteryPercent) return 58;
      return NOMINAL_ITEM_WIDTH[id];
    };

    const totalMovable = orderedMovableItems.reduce((acc, id) => acc + getWidth(id) + 2, 0);
    if (totalMovable <= availableForMovable) {
      return { visibleMovableItems: orderedMovableItems, overflowItems: [] as MovableStatusItemId[] };
    }

    // Reserve ~28px for the `»` overflow toggle and keep items closest to Control Center/Clock visible first.
    const budget = Math.max(0, availableForMovable - 28);
    const kept: MovableStatusItemId[] = [];
    let used = 0;
    for (let i = orderedMovableItems.length - 1; i >= 0; i--) {
      const id = orderedMovableItems[i];
      if (!id) continue;
      const w = getWidth(id) + 2;
      if (used + w <= budget) {
        kept.unshift(id);
        used += w;
      } else {
        const folded = orderedMovableItems.slice(0, i + 1);
        return { visibleMovableItems: kept, overflowItems: folded };
      }
    }
    return { visibleMovableItems: kept, overflowItems: [] as MovableStatusItemId[] };
  }, [menus.length, orderedMovableItems, settings.showBatteryPercent, stripWidth]);

  const stripStyle = {
    color: tone.textColor,
    textShadow: tone.textShadow,
    backgroundColor: appearance.backgroundColor,
    backgroundImage: appearance.backgroundImage,
    borderBottom: appearance.borderBottom,
    boxShadow: appearance.boxShadow,
    backdropFilter: appearance.backdropFilter,
    WebkitBackdropFilter: appearance.backdropFilter,
    "--gg-mb-hover": tone.hoverPillBg,
    "--gg-mb-active": tone.activePillBg,
    "--gg-mb-bg-alpha": String(appearance.tintAlpha),
    "--gg-mb-icon-shadow": tone.iconDropShadow,
    "--gg-emblem-cutout": tone.emblemCutoutColor,
  } as CSSProperties;

  const surfaceClass =
    appearance.mode === "solid"
      ? theme === "light"
        ? "is-solid-light has-bg-light"
        : "is-solid-dark has-bg-dark"
      : appearance.mode === "background"
        ? theme === "light"
          ? "has-bg-light"
          : "has-bg-dark"
        : "is-transparent-bar";
  const themeClass = theme === "light" ? "gg-theme-light" : "gg-theme-dark";

  const clockParts = formatMenuBarClockParts(now, {
    showDayOfWeek: settings.showDayOfWeek,
    showClockDate: settings.showClockDate,
    clockUse24h: settings.clockUse24h,
    showClockSeconds: settings.showClockSeconds,
    showClockAmPm: settings.showClockAmPm ?? true,
  });
  const oddSecond = now.getSeconds() % 2 === 1;

  const startAltReorderDrag = (id: MovableStatusItemId, startEvent: React.PointerEvent<HTMLButtonElement>) => {
    if (!startEvent.altKey || startEvent.button !== 0 || !onReorderStatusItems) return false;
    startEvent.preventDefault();
    startEvent.stopPropagation();

    const startX = startEvent.clientX;
    let baseOrder = [...(settings.statusItemOrder?.length ? settings.statusItemOrder : DEFAULT_STATUS_ITEM_ORDER)];
    for (const def of DEFAULT_STATUS_ITEM_ORDER) {
      if (!baseOrder.includes(def)) baseOrder.push(def);
    }
    let lastShift = 0;
    setDraggingId(id);

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      const steps = Math.trunc(dx / 26);
      if (steps === lastShift) return;
      const visibleSeq = visibleMovableItems.slice();
      const visIdx = visibleSeq.indexOf(id);
      if (visIdx < 0) return;
      const targetVisIdx = Math.max(0, Math.min(visibleSeq.length - 1, visIdx + steps));
      const targetNeighbor = visibleSeq[targetVisIdx];
      if (!targetNeighbor || targetNeighbor === id) return;

      const next = [...baseOrder];
      const fromFull = next.indexOf(id);
      const toFull = next.indexOf(targetNeighbor);
      if (fromFull >= 0 && toFull >= 0) {
        next.splice(fromFull, 1);
        next.splice(toFull, 0, id);
        lastShift = steps;
        baseOrder = next;
        onReorderStatusItems(next);
      }
    };

    const onUp = () => {
      setDraggingId(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return true;
  };

  const renderMovableStatusItem = (id: MovableStatusItemId) => {
    const isReordering = draggingId === id;
    const commonRef = (el: HTMLButtonElement | null) => {
      if (el && el.offsetWidth > 0) {
        movableWidthMapRef.current.set(id, el.offsetWidth);
      }
    };

    if (id === "bluetooth") {
      const anyConnected = Boolean(status.bluetoothDevices?.some((d) => d.connected));
      return (
        <button
          key="bluetooth"
          ref={commonRef}
          type="button"
          data-trigger-key="bluetooth"
          data-movable-status="bluetooth"
          className={`gg-mb-btn is-status ${activeTrigger === "bluetooth" ? "is-open" : ""} ${
            isReordering ? "is-reordering" : ""
          }`.trim()}
          aria-label="Bluetooth"
          aria-expanded={activeTrigger === "bluetooth"}
          onPointerDown={(e) => startAltReorderDrag("bluetooth", e)}
          onMouseDown={(e) => {
            if (e.altKey) return;
            e.preventDefault();
            onTriggerClick("bluetooth", e.currentTarget);
          }}
          onMouseEnter={(e) => {
            if (activeTrigger !== null && activeTrigger !== "bluetooth") {
              onTriggerHover("bluetooth", e.currentTarget);
            }
          }}
        >
          <BluetoothStatusIcon
            size={15}
            enabled={status.bluetoothEnabled ?? true}
            connected={anyConnected}
          />
        </button>
      );
    }

    if (id === "display") {
      return (
        <button
          key="display"
          ref={commonRef}
          type="button"
          data-trigger-key="display"
          data-movable-status="display"
          className={`gg-mb-btn is-status ${activeTrigger === "display" ? "is-open" : ""} ${
            isReordering ? "is-reordering" : ""
          }`.trim()}
          aria-label="Display Brightness"
          aria-expanded={activeTrigger === "display"}
          onPointerDown={(e) => startAltReorderDrag("display", e)}
          onMouseDown={(e) => {
            if (e.altKey) return;
            e.preventDefault();
            onTriggerClick("display", e.currentTarget);
          }}
          onMouseEnter={(e) => {
            if (activeTrigger !== null && activeTrigger !== "display") {
              onTriggerHover("display", e.currentTarget);
            }
          }}
          onWheel={(e) => {
            if (!onQuickBrightnessStep) return;
            e.preventDefault();
            onQuickBrightnessStep(e.deltaY < 0 ? 5 : -5);
          }}
        >
          <DisplayStatusIcon size={15} />
        </button>
      );
    }

    if (id === "input-source") {
      return (
        <button
          key="input-source"
          ref={commonRef}
          type="button"
          data-trigger-key="input-source"
          data-movable-status="input-source"
          className={`gg-mb-btn is-status ${activeTrigger === "input-source" ? "is-open" : ""} ${
            isReordering ? "is-reordering" : ""
          }`.trim()}
          aria-label={`Input Source ${status.inputSourceCode || "EN"}`}
          aria-expanded={activeTrigger === "input-source"}
          onPointerDown={(e) => startAltReorderDrag("input-source", e)}
          onMouseDown={(e) => {
            if (e.altKey) return;
            e.preventDefault();
            onTriggerClick("input-source", e.currentTarget);
          }}
          onMouseEnter={(e) => {
            if (activeTrigger !== null && activeTrigger !== "input-source") {
              onTriggerHover("input-source", e.currentTarget);
            }
          }}
        >
          <InputSourceBadge code={status.inputSourceCode || "EN"} />
        </button>
      );
    }

    if (id === "sound") {
      return (
        <button
          key="sound"
          ref={commonRef}
          type="button"
          data-trigger-key="sound"
          data-movable-status="sound"
          className={`gg-mb-btn is-status ${activeTrigger === "sound" ? "is-open" : ""} ${
            isReordering ? "is-reordering" : ""
          }`.trim()}
          aria-label="Sound"
          aria-expanded={activeTrigger === "sound"}
          onPointerDown={(e) => startAltReorderDrag("sound", e)}
          onMouseDown={(e) => {
            if (e.altKey) return;
            e.preventDefault();
            onTriggerClick("sound", e.currentTarget);
          }}
          onMouseEnter={(e) => {
            if (activeTrigger !== null && activeTrigger !== "sound") {
              onTriggerHover("sound", e.currentTarget);
            }
          }}
          onWheel={(e) => {
            if (!onQuickVolumeStep) return;
            e.preventDefault();
            onQuickVolumeStep(e.deltaY < 0 ? 0.05 : -0.05);
          }}
        >
          <VolumeStatusIcon size={15} level={effectiveVolume} />
        </button>
      );
    }

    if (id === "battery") {
      return (
        <button
          key="battery"
          ref={commonRef}
          type="button"
          data-trigger-key="battery"
          data-movable-status="battery"
          className={`gg-mb-btn is-status ${activeTrigger === "battery" ? "is-open" : ""} ${
            isReordering ? "is-reordering" : ""
          }`.trim()}
          aria-label="Battery"
          aria-expanded={activeTrigger === "battery"}
          onPointerDown={(e) => startAltReorderDrag("battery", e)}
          onMouseDown={(e) => {
            if (e.altKey) return;
            e.preventDefault();
            onTriggerClick("battery", e.currentTarget);
          }}
          onMouseEnter={(e) => {
            if (activeTrigger !== null && activeTrigger !== "battery") {
              onTriggerHover("battery", e.currentTarget);
            }
          }}
        >
          {settings.showBatteryPercent && (
            <span className="gg-mb-battery-pct">{status.batteryPercent}%</span>
          )}
          <BatteryStatusIcon
            size={22}
            percent={status.batteryPercent}
            charging={status.isCharging}
            onAcPower={status.onAcPower}
          />
        </button>
      );
    }

    if (id === "network") {
      return (
        <button
          key="network"
          ref={commonRef}
          type="button"
          data-trigger-key="network"
          data-movable-status="network"
          className={`gg-mb-btn is-status ${activeTrigger === "network" ? "is-open" : ""} ${
            isReordering ? "is-reordering" : ""
          }`.trim()}
          aria-label={status.networkKind === "ethernet" ? "Ethernet" : "Wi-Fi"}
          aria-expanded={activeTrigger === "network"}
          onPointerDown={(e) => startAltReorderDrag("network", e)}
          onMouseDown={(e) => {
            if (e.altKey) return;
            e.preventDefault();
            onTriggerClick("network", e.currentTarget);
          }}
          onMouseEnter={(e) => {
            if (activeTrigger !== null && activeTrigger !== "network") {
              onTriggerHover("network", e.currentTarget);
            }
          }}
        >
          {status.networkKind === "ethernet" ? (
            <EthernetStatusIcon size={16} />
          ) : (
            <WifiStatusIcon
              size={16}
              signal={status.wifiSignal}
              offline={status.networkKind === "offline"}
            />
          )}
        </button>
      );
    }

    return (
      <button
        key="spotlight"
        ref={commonRef}
        type="button"
        data-trigger-key="spotlight"
        data-movable-status="spotlight"
        className={`gg-mb-btn is-status ${activeTrigger === "spotlight" ? "is-open" : ""} ${
          isReordering ? "is-reordering" : ""
        }`.trim()}
        aria-label="Spotlight"
        aria-expanded={activeTrigger === "spotlight"}
        onPointerDown={(e) => startAltReorderDrag("spotlight", e)}
        onMouseDown={(e) => {
          if (e.altKey) return;
          e.preventDefault();
          onTriggerClick("spotlight", e.currentTarget);
        }}
        onMouseEnter={(e) => {
          if (activeTrigger !== null && activeTrigger !== "spotlight") {
            onTriggerHover("spotlight", e.currentTarget);
          }
        }}
      >
        <SpotlightStatusIcon size={15} />
      </button>
    );
  };

  return (
    <div
      ref={stripRef}
      className={`gg-mb-strip ${themeClass} ${surfaceClass} ${hiddenByAutohide ? "is-autohidden" : ""}`.trim()}
      style={stripStyle}
      role="menubar"
      aria-label="GGShell menu bar"
    >
      <div ref={leftRef} className="gg-mb-left">
        <button
          type="button"
          data-action="show-desktop"
          aria-label="Show Desktop"
          className="gg-mb-desktop-corner"
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            onShowDesktop?.();
          }}
        />
        {menus.map((m) => (
          <button
            key={m.key}
            type="button"
            role="menuitem"
            data-trigger-key={m.key}
            aria-label={m.isEmblem ? "GGShell menu" : m.title}
            aria-expanded={activeTrigger === m.key}
            className={`gg-mb-btn ${m.isEmblem ? "is-emblem" : ""} ${m.isBold ? "is-app-title" : ""} ${
              activeTrigger === m.key ? "is-open" : ""
            }`.trim()}
            onMouseDown={(e) => {
              e.preventDefault();
              onTriggerClick(m.key, e.currentTarget);
            }}
            onMouseEnter={(e) => {
              if (activeTrigger !== null && activeTrigger !== m.key) {
                onTriggerHover(m.key, e.currentTarget);
              }
            }}
          >
            {m.isEmblem ? (
              <MenuBarLogo useCustomLogo={settings.useCustomMenuBarLogo ?? false} size={16} />
            ) : (
              m.title
            )}
          </button>
        ))}
      </div>

      <div className="gg-mb-right">
        {overflowItems.length > 0 && (
          <button
            type="button"
            data-trigger-key="overflow"
            className={`gg-mb-btn is-status is-overflow ${activeTrigger === "overflow" ? "is-open" : ""}`.trim()}
            aria-label="More Menu Bar Items"
            aria-expanded={activeTrigger === "overflow"}
            onMouseDown={(e) => {
              e.preventDefault();
              onTriggerClick("overflow", e.currentTarget, overflowItems);
            }}
            onMouseEnter={(e) => {
              if (activeTrigger !== null && activeTrigger !== "overflow") {
                onTriggerHover("overflow", e.currentTarget, overflowItems);
              }
            }}
          >
            <OverflowStatusIcon size={14} />
          </button>
        )}

        {visibleMovableItems.map((id) => renderMovableStatusItem(id))}

        <div ref={pinnedRef} className="gg-mb-pinned-right">
          {(settings.showControlCenter ?? true) && (
            <button
              type="button"
              data-trigger-key="control-center"
              className={`gg-mb-btn is-status ${activeTrigger === "control-center" ? "is-open" : ""}`.trim()}
              aria-label="Control Center"
              aria-expanded={activeTrigger === "control-center"}
              onMouseDown={(e) => {
                e.preventDefault();
                onTriggerClick("control-center", e.currentTarget);
              }}
              onMouseEnter={(e) => {
                if (activeTrigger !== null && activeTrigger !== "control-center") {
                  onTriggerHover("control-center", e.currentTarget);
                }
              }}
            >
              <ControlCenterStatusIcon size={16} />
            </button>
          )}

          <button
            type="button"
            data-trigger-key="calendar"
            className={`gg-mb-btn is-status is-clock ${activeTrigger === "calendar" ? "is-open" : ""}`.trim()}
            aria-label="Clock and Calendar"
            aria-expanded={activeTrigger === "calendar"}
            onMouseDown={(e) => {
              e.preventDefault();
              onTriggerClick("calendar", e.currentTarget);
            }}
            onMouseEnter={(e) => {
              if (activeTrigger !== null && activeTrigger !== "calendar") {
                onTriggerHover("calendar", e.currentTarget);
              }
            }}
          >
            <span className="gg-mb-clock">
              {clockParts.datePart ? <span className="gg-mb-clock-date">{clockParts.datePart}</span> : null}
              <span className="gg-mb-clock-time">
                {renderClockTimeWithFlash(
                  clockParts.timePart,
                  settings.flashClockSeparators ?? false,
                  oddSecond,
                  settings.reduceMotion
                )}
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
