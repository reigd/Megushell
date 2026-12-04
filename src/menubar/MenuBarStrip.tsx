import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ResolvedTheme } from "../design/glass.tokens";
import {
  resolveMenuBarZoneTones,
  type MenuBarAdaptiveTone,
} from "../design/menubar.tokens";
import {
  BatteryStatusIcon,
  BluetoothStatusIcon,
  ControlCenterStatusIcon,
  DisplayStatusIcon,
  InputSourceBadge,
  MenuBarLogo,
  OverflowStatusIcon,
  SpotlightStatusIcon,
  TrayDrawerStatusIcon,
  VolumeStatusIcon,
  WifiStatusIcon,
} from "../assets/slots/icons";
import {
  DEFAULT_STATUS_ITEM_ORDER,
  type MovableStatusItemId,
  type ShellSettings,
  type SystemStatusSnapshot,
  type TrayIconAction,
  type TrayIconEntry,
} from "../shared/ipc/types";
import { normalizeAppLanguage, translate } from "../shared/i18n";
import { formatMenuBarClockParts } from "./menuGeometry";
import { filterVisibleTrayIcons } from "./trayFilter";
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
  | "tray-drawer"
  | "overflow"
  | "control-center"
  | "spotlight";

export interface MenuBarStripProps {
  menus: TopMenuDefinition[];
  settings: ShellSettings;
  theme: ResolvedTheme;
  wallpaperTopLuminance: number;
  leftLuminance?: number;
  rightLuminance?: number;
  status: SystemStatusSnapshot;
  now: Date;
  activeTrigger: BarTriggerKey | null;
  hiddenByAutohide?: boolean;
  forceShowBatteryInPreview?: boolean;
  staticWallpaperUrl?: string | null;
  monitorHeightLogical?: number;
  trayIcons?: TrayIconEntry[];
  onZoneWidthsChange?: (widths: { leftWidthLogical: number; rightWidthLogical: number }) => void;
  onTriggerClick: (
    key: BarTriggerKey,
    buttonEl: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[],
    overflowTrayIcons?: TrayIconEntry[]
  ) => void;
  onTriggerHover?: (
    key: BarTriggerKey,
    buttonEl: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[],
    overflowTrayIcons?: TrayIconEntry[]
  ) => void;
  onTrayIconInteract?: (
    icon: TrayIconEntry,
    action: TrayIconAction,
    buttonEl: HTMLButtonElement,
    clientX: number,
    clientY: number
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

function buildZoneToneStyle(tone: MenuBarAdaptiveTone): CSSProperties {
  return {
    color: tone.textColor,
    textShadow: tone.textShadow === "none" ? "0 0 0 rgba(0, 0, 0, 0)" : tone.textShadow,
    "--gg-mb-hover": tone.hoverPillBg,
    "--gg-mb-active": tone.activePillBg,
    "--gg-mb-hover-shadow": tone.hoverPillShadow,
    "--gg-mb-active-shadow": tone.activePillShadow,
    "--gg-mb-pill-backdrop": tone.pillBackdropFilter,
    "--gg-mb-icon-shadow":
      tone.iconDropShadow === "none"
        ? "drop-shadow(0 0 0 rgba(0, 0, 0, 0))"
        : tone.iconDropShadow,
    "--gg-emblem-cutout": tone.emblemCutoutColor,
    "--gg-battery-plug": tone.batteryPlugColor,
  } as CSSProperties;
}

export function MenuBarStrip({
  menus,
  settings,
  theme,
  wallpaperTopLuminance,
  leftLuminance,
  rightLuminance,
  status,
  now,
  activeTrigger,
  hiddenByAutohide = false,
  forceShowBatteryInPreview = false,
  staticWallpaperUrl = null,
  monitorHeightLogical = 1080,
  trayIcons = [],
  onZoneWidthsChange,
  onTriggerClick,
  onTrayIconInteract,
  onShowDesktop,
  onReorderStatusItems,
  onQuickVolumeStep,
  onQuickBrightnessStep,
}: MenuBarStripProps) {
  const prevInkRef = useRef<{ left?: "light-ink" | "dark-ink"; right?: "light-ink" | "dark-ink" }>({});
  const { appearance, leftTone, rightTone } = resolveMenuBarZoneTones({
    overallLuminance: wallpaperTopLuminance,
    leftLuminance,
    rightLuminance,
    showBackground: settings.showMenuBarBackground,
    theme,
    liquidGlass: settings.liquidGlass,
    reduceTransparency: settings.reduceTransparency,
    previousLeftInk: prevInkRef.current.left,
    previousRightInk: prevInkRef.current.right,
  });
  const { tone } = appearance;

  useEffect(() => {
    prevInkRef.current = {
      left: leftTone.inkMode,
      right: rightTone.inkMode,
    };
  }, [leftTone.inkMode, rightTone.inkMode]);

  const stripRef = useRef<HTMLDivElement | null>(null);
  const leftRef = useRef<HTMLDivElement | null>(null);
  const rightRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef<HTMLDivElement | null>(null);
  const trayGroupRef = useRef<HTMLDivElement | null>(null);
  const movableWidthMapRef = useRef<Map<MovableStatusItemId, number>>(new Map());
  const lastReportedWidthsRef = useRef<{ left: number; right: number }>({ left: -1, right: -1 });

  const [stripWidth, setStripWidth] = useState(0);
  const [draggingId, setDraggingId] = useState<MovableStatusItemId | null>(null);

  const showBattery = settings.showBattery && (status.hasBattery || forceShowBatteryInPreview);
  const showBluetooth = (settings.showBluetooth ?? false) && (status.bluetoothAvailable ?? true);
  const showDisplay = settings.showDisplay ?? false;
  const showInputSource = settings.showInputSource ?? true;
  const showTrayIcons = settings.showTrayIcons ?? true;
  const collapseTrayIcons = settings.collapseTrayIcons ?? false;
  const showTrayDrawerButton = showTrayIcons && collapseTrayIcons;
  const visiblePoolTrayIcons = useMemo(
    () => filterVisibleTrayIcons(trayIcons, settings.hiddenTrayIcons),
    [settings.hiddenTrayIcons, trayIcons]
  );
  const effectiveTrayIcons = useMemo(
    () => (showTrayIcons && !collapseTrayIcons ? visiblePoolTrayIcons : []),
    [collapseTrayIcons, showTrayIcons, visiblePoolTrayIcons]
  );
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

  // Measure strip and child widths to support macOS 27 native `»` overflow folding & adaptive zone sampling.
  useEffect(() => {
    const stripEl = stripRef.current;
    if (!stripEl) return;
    const measure = () => {
      setStripWidth(stripEl.clientWidth || 0);
      if (onZoneWidthsChange) {
        const leftW = Math.round(leftRef.current?.getBoundingClientRect().width || 0);
        const rightW = Math.round(rightRef.current?.getBoundingClientRect().width || 0);
        if (leftW !== lastReportedWidthsRef.current.left || rightW !== lastReportedWidthsRef.current.right) {
          lastReportedWidthsRef.current = { left: leftW, right: rightW };
          onZoneWidthsChange({ leftWidthLogical: leftW, rightWidthLogical: rightW });
        }
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(stripEl);
    if (leftRef.current) ro.observe(leftRef.current);
    if (rightRef.current) ro.observe(rightRef.current);
    if (pinnedRef.current) ro.observe(pinnedRef.current);
    return () => ro.disconnect();
  }, [
    effectiveTrayIcons.length,
    menus.length,
    onZoneWidthsChange,
    orderedMovableItems.length,
    settings.showBatteryPercent,
    settings.showClockSeconds,
    showTrayDrawerButton,
  ]);

  const { visibleMovableItems, overflowItems, visibleTrayIcons, overflowTrayIcons } = useMemo(() => {
    if (stripWidth <= 0 || (orderedMovableItems.length === 0 && effectiveTrayIcons.length === 0)) {
      return {
        visibleMovableItems: orderedMovableItems,
        overflowItems: [] as MovableStatusItemId[],
        visibleTrayIcons: effectiveTrayIcons,
        overflowTrayIcons: [] as TrayIconEntry[],
      };
    }
    const leftW = leftRef.current?.scrollWidth ?? menus.length * 52 + 40;
    const pinnedW = pinnedRef.current?.scrollWidth ?? 168;
    const trayDrawerReserve = showTrayDrawerButton ? 28 : 0;
    const availableForMovable = stripWidth - leftW - pinnedW - trayDrawerReserve - 24;

    const getWidth = (id: MovableStatusItemId): number => {
      const measured = movableWidthMapRef.current.get(id);
      if (measured && measured > 0) return measured;
      if (id === "battery" && settings.showBatteryPercent) return 58;
      return NOMINAL_ITEM_WIDTH[id];
    };

    const TRAY_ITEM_WIDTH = 27;
    const totalMovable = orderedMovableItems.reduce((acc, id) => acc + getWidth(id) + 2, 0);
    const totalTray = effectiveTrayIcons.length * TRAY_ITEM_WIDTH;
    if (totalMovable + totalTray <= availableForMovable) {
      return {
        visibleMovableItems: orderedMovableItems,
        overflowItems: [] as MovableStatusItemId[],
        visibleTrayIcons: effectiveTrayIcons,
        overflowTrayIcons: [] as TrayIconEntry[],
      };
    }

    // Reserve ~28px for the `»` overflow toggle and keep items closest to Control Center/Clock visible first.
    const budget = Math.max(0, availableForMovable - 28);
    const keptMovable: MovableStatusItemId[] = [];
    let foldedMovable: MovableStatusItemId[] = [];
    let used = 0;
    for (let i = orderedMovableItems.length - 1; i >= 0; i--) {
      const id = orderedMovableItems[i];
      if (!id) continue;
      const w = getWidth(id) + 2;
      if (used + w <= budget) {
        keptMovable.unshift(id);
        used += w;
      } else {
        foldedMovable = orderedMovableItems.slice(0, i + 1);
        break;
      }
    }

    if (foldedMovable.length > 0) {
      return {
        visibleMovableItems: keptMovable,
        overflowItems: foldedMovable,
        visibleTrayIcons: [] as TrayIconEntry[],
        overflowTrayIcons: effectiveTrayIcons,
      };
    }

    const keptTray: TrayIconEntry[] = [];
    let foldedTray: TrayIconEntry[] = [];
    for (let i = effectiveTrayIcons.length - 1; i >= 0; i--) {
      const icon = effectiveTrayIcons[i];
      if (!icon) continue;
      if (used + TRAY_ITEM_WIDTH <= budget) {
        keptTray.unshift(icon);
        used += TRAY_ITEM_WIDTH;
      } else {
        foldedTray = effectiveTrayIcons.slice(0, i + 1);
        break;
      }
    }

    return {
      visibleMovableItems: keptMovable,
      overflowItems: foldedMovable,
      visibleTrayIcons: keptTray,
      overflowTrayIcons: foldedTray,
    };
  }, [
    effectiveTrayIcons,
    menus.length,
    orderedMovableItems,
    settings.showBatteryPercent,
    showTrayDrawerButton,
    stripWidth,
  ]);

  const hasStaticWallpaper = Boolean(staticWallpaperUrl && !settings.reduceTransparency);

  const stripStyle = {
    color: tone.textColor,
    textShadow: tone.textShadow === "none" ? "0 0 0 rgba(0, 0, 0, 0)" : tone.textShadow,
    backgroundColor: hasStaticWallpaper ? "transparent" : appearance.backgroundColor,
    backgroundImage: hasStaticWallpaper ? "none" : appearance.backgroundImage,
    borderBottom:
      appearance.borderBottom === "none" ? "1px solid transparent" : appearance.borderBottom,
    boxShadow: appearance.boxShadow,
    backdropFilter: hasStaticWallpaper ? "none" : appearance.backdropFilter,
    WebkitBackdropFilter: hasStaticWallpaper ? "none" : appearance.backdropFilter,
    "--gg-mb-hover": tone.hoverPillBg,
    "--gg-mb-active": tone.activePillBg,
    "--gg-mb-hover-shadow": tone.hoverPillShadow,
    "--gg-mb-active-shadow": tone.activePillShadow,
    "--gg-mb-pill-backdrop": tone.pillBackdropFilter,
    "--gg-mb-bg-alpha": String(appearance.tintAlpha),
    "--gg-mb-icon-shadow":
      tone.iconDropShadow === "none"
        ? "drop-shadow(0 0 0 rgba(0, 0, 0, 0))"
        : tone.iconDropShadow,
    "--gg-emblem-cutout": tone.emblemCutoutColor,
    "--gg-battery-plug": tone.batteryPlugColor,
  } as CSSProperties;

  const leftZoneStyle = buildZoneToneStyle(leftTone);
  const rightZoneStyle = buildZoneToneStyle(rightTone);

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

  const lang = normalizeAppLanguage(settings.language);
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(lang, key, params);

  const clockParts = formatMenuBarClockParts(now, {
    showDayOfWeek: settings.showDayOfWeek,
    showClockDate: settings.showClockDate,
    clockUse24h: settings.clockUse24h,
    showClockSeconds: settings.showClockSeconds,
    showClockAmPm: settings.showClockAmPm ?? true,
    language: lang,
  });
  const oddSecond = now.getSeconds() % 2 === 1;

  // Snap inline tray icons onto an exact physical pixel boundary on X so 16px icons never blur from subpixel clock shifts.
  useLayoutEffect(() => {
    const snapTrayGroup = () => {
      const el = trayGroupRef.current;
      if (!el) return;
      el.style.transform = "";
      const rawLeft = el.getBoundingClientRect().left;
      const dpr = window.devicePixelRatio || 1;
      const snapped = Math.round(rawLeft * dpr) / dpr;
      const dx = snapped - rawLeft;
      el.style.transform = Math.abs(dx) > 0.005 ? `translate3d(${dx}px, 0, 0)` : "";
    };
    snapTrayGroup();
    let cancelled = false;
    void document.fonts?.ready?.then(() => {
      if (!cancelled) snapTrayGroup();
    });
    if (typeof ResizeObserver === "undefined") {
      return () => {
        cancelled = true;
      };
    }
    const ro = new ResizeObserver(snapTrayGroup);
    if (stripRef.current) ro.observe(stripRef.current);
    if (pinnedRef.current) ro.observe(pinnedRef.current);
    if (trayGroupRef.current) ro.observe(trayGroupRef.current);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [stripWidth, visibleTrayIcons.length, clockParts.timePart, visibleMovableItems.length]);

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
          aria-label={t("menubar.aria.bluetooth")}
          aria-expanded={activeTrigger === "bluetooth"}
          onPointerDown={(e) => startAltReorderDrag("bluetooth", e)}
          onMouseDown={(e) => {
            if (e.button !== 0 || e.altKey) return;
            e.preventDefault();
            onTriggerClick("bluetooth", e.currentTarget);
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
          aria-label={t("menubar.aria.display")}
          aria-expanded={activeTrigger === "display"}
          onPointerDown={(e) => startAltReorderDrag("display", e)}
          onMouseDown={(e) => {
            if (e.button !== 0 || e.altKey) return;
            e.preventDefault();
            onTriggerClick("display", e.currentTarget);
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
          aria-label={t("menubar.aria.inputSource", { code: status.inputSourceCode || "EN" })}
          aria-expanded={activeTrigger === "input-source"}
          onPointerDown={(e) => startAltReorderDrag("input-source", e)}
          onMouseDown={(e) => {
            if (e.button !== 0 || e.altKey) return;
            e.preventDefault();
            onTriggerClick("input-source", e.currentTarget);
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
          aria-label={t("menubar.aria.sound")}
          aria-expanded={activeTrigger === "sound"}
          onPointerDown={(e) => startAltReorderDrag("sound", e)}
          onMouseDown={(e) => {
            if (e.button !== 0 || e.altKey) return;
            e.preventDefault();
            onTriggerClick("sound", e.currentTarget);
          }}
          onWheel={(e) => {
            if (!onQuickVolumeStep) return;
            e.preventDefault();
            onQuickVolumeStep(e.deltaY < 0 ? 0.05 : -0.05);
          }}
        >
          <VolumeStatusIcon size={16} level={effectiveVolume} />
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
          aria-label={t("menubar.aria.battery")}
          aria-expanded={activeTrigger === "battery"}
          onPointerDown={(e) => startAltReorderDrag("battery", e)}
          onMouseDown={(e) => {
            if (e.button !== 0 || e.altKey) return;
            e.preventDefault();
            onTriggerClick("battery", e.currentTarget);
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
          aria-label={
            status.networkKind === "ethernet"
              ? t("menubar.aria.ethernet")
              : t("menubar.aria.wifi")
          }
          aria-expanded={activeTrigger === "network"}
          onPointerDown={(e) => startAltReorderDrag("network", e)}
          onMouseDown={(e) => {
            if (e.button !== 0 || e.altKey) return;
            e.preventDefault();
            onTriggerClick("network", e.currentTarget);
          }}
        >
          <WifiStatusIcon
            size={16}
            signal={status.networkKind === "ethernet" ? 100 : status.wifiSignal}
            offline={status.networkKind === "offline"}
          />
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
        aria-label={t("menubar.aria.spotlight")}
        aria-expanded={activeTrigger === "spotlight"}
        onPointerDown={(e) => startAltReorderDrag("spotlight", e)}
        onMouseDown={(e) => {
          if (e.button !== 0 || e.altKey) return;
          e.preventDefault();
          onTriggerClick("spotlight", e.currentTarget);
        }}
      >
        <SpotlightStatusIcon size={15} />
      </button>
    );
  };

  return (
    <div
      ref={stripRef}
      className={`gg-mb-strip ${themeClass} ${surfaceClass} ${hiddenByAutohide ? "is-autohidden" : ""} ${
        hasStaticWallpaper ? "has-static-wallpaper" : ""
      } ${settings.showMenuBarHoverPill ? "has-hover-pill" : ""}`.trim()}
      style={stripStyle}
      data-ink-mode={tone.inkMode}
      role="menubar"
      aria-label={t("menubar.aria.bar")}
    >
      {hasStaticWallpaper && staticWallpaperUrl && (
        <>
          <div
            className="gg-mb-static-wallpaper"
            aria-hidden="true"
            style={{
              backgroundImage: `url("${staticWallpaperUrl}")`,
              backgroundSize: `100% ${monitorHeightLogical}px`,
            }}
          />
          {appearance.mode === "background" && (
            <div
              className="gg-mb-static-tint"
              aria-hidden="true"
              style={{
                backgroundColor: appearance.backgroundColor,
                backgroundImage: appearance.backgroundImage,
              }}
            />
          )}
        </>
      )}
      <div ref={leftRef} className="gg-mb-left" style={leftZoneStyle} data-ink-mode={leftTone.inkMode}>
        <button
          type="button"
          data-action="show-desktop"
          aria-label={t("menubar.aria.showDesktop")}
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
            aria-label={m.isEmblem ? t("menubar.aria.shellMenu") : m.title}
            aria-expanded={activeTrigger === m.key}
            className={`gg-mb-btn ${m.isEmblem ? "is-emblem" : ""} ${m.isBold ? "is-app-title" : ""} ${
              activeTrigger === m.key ? "is-open" : ""
            }`.trim()}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              onTriggerClick(m.key, e.currentTarget);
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

      <div ref={rightRef} className="gg-mb-right" style={rightZoneStyle} data-ink-mode={rightTone.inkMode}>
        {(overflowItems.length > 0 || overflowTrayIcons.length > 0) && (
          <button
            type="button"
            data-trigger-key="overflow"
            className={`gg-mb-btn is-status is-overflow ${activeTrigger === "overflow" ? "is-open" : ""}`.trim()}
            aria-label={t("menubar.aria.overflow")}
            aria-expanded={activeTrigger === "overflow"}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              onTriggerClick("overflow", e.currentTarget, overflowItems, overflowTrayIcons);
            }}
          >
            <OverflowStatusIcon size={14} />
          </button>
        )}

        {showTrayDrawerButton && (
          <button
            type="button"
            data-trigger-key="tray-drawer"
            className={`gg-mb-btn is-status is-tray-drawer ${
              activeTrigger === "tray-drawer" ? "is-open" : ""
            }`.trim()}
            aria-label={t("menubar.aria.trayDrawer")}
            aria-expanded={activeTrigger === "tray-drawer"}
            title={t("menubar.aria.trayDrawer")}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              onTriggerClick("tray-drawer", e.currentTarget);
            }}
          >
            <TrayDrawerStatusIcon
              size={15}
              open={activeTrigger === "tray-drawer"}
              hasItems={visiblePoolTrayIcons.length > 0}
            />
          </button>
        )}

        {visibleTrayIcons.length > 0 && (
          <div ref={trayGroupRef} className="gg-mb-tray-group" role="group" aria-label={t("menubar.aria.trayIcon")}>
            {visibleTrayIcons.map((icon) => {
              const titleText = icon.tooltip || icon.appName || t("menubar.aria.trayIcon");
              const fallbackLetter = (icon.appName || icon.tooltip || "?").trim().charAt(0).toUpperCase() || "?";
              return (
                <button
                  key={icon.id}
                  type="button"
                  data-tray-icon-id={icon.id}
                  className="gg-mb-btn is-status is-tray"
                  title={titleText}
                  aria-label={titleText}
                  onMouseDown={(e) => {
                    if (e.button === 0 || e.button === 1 || e.button === 2) {
                      e.preventDefault();
                    }
                  }}
                  onMouseUp={(e) => {
                    if (!onTrayIconInteract) return;
                    let action: TrayIconAction | null = null;
                    if (e.button === 0) {
                      action = e.detail >= 2 ? "double-left" : "left";
                    } else if (e.button === 1) {
                      action = "middle";
                    } else if (e.button === 2) {
                      action = "right";
                    }
                    if (!action) return;
                    e.preventDefault();
                    onTrayIconInteract(icon, action, e.currentTarget, e.clientX, e.clientY);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                >
                  {icon.iconDataUrl ? (
                    <img className="gg-mb-tray-img" src={icon.iconDataUrl} alt="" draggable={false} />
                  ) : (
                    <span className="gg-mb-tray-fallback">{fallbackLetter}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {visibleMovableItems.map((id) => renderMovableStatusItem(id))}

        <div ref={pinnedRef} className="gg-mb-pinned-right">
          {(settings.showControlCenter ?? true) && (
            <button
              type="button"
              data-trigger-key="control-center"
              className={`gg-mb-btn is-status ${activeTrigger === "control-center" ? "is-open" : ""}`.trim()}
              aria-label={t("menubar.aria.controlCenter")}
              aria-expanded={activeTrigger === "control-center"}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                onTriggerClick("control-center", e.currentTarget);
              }}
            >
              <ControlCenterStatusIcon size={16} />
            </button>
          )}

          <button
            type="button"
            data-trigger-key="calendar"
            className={`gg-mb-btn is-status is-clock ${activeTrigger === "calendar" ? "is-open" : ""}`.trim()}
            aria-label={t("menubar.aria.clockCalendar")}
            aria-expanded={activeTrigger === "calendar"}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              onTriggerClick("calendar", e.currentTarget);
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
