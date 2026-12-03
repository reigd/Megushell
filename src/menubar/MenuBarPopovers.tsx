import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import {
  BatteryCharging,
  Bluetooth,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Moon,
  Music,
  RefreshCw,
  Search,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { ResolvedTheme } from "../design/glass.tokens";
import { MENUBAR_METRICS } from "../design/menubar.tokens";
import { buildJellyCloseTransition, buildJellyOpenTransition, MOTION_TIMINGS } from "../design/motion.tokens";
import {
  AppearanceToggleIcon,
  AudioOutputIcon,
  BatteryStatusIcon,
  BluetoothStatusIcon,
  DesktopToggleIcon,
  DisplayStatusIcon,
  InputSourceBadge,
  MediaNextIcon,
  MediaPauseIcon,
  MediaPlayIcon,
  MediaPrevIcon,
  NearbyShareIcon,
  ScreenMirroringIcon,
  SpotlightStatusIcon,
  StageManagerIcon,
  VolumeStatusIcon,
  WifiStatusIcon,
} from "../assets/slots/icons";
import { getNativeBridge } from "../shared/ipc/bridge";
import {
  getCalendarWeekdays,
  getIntlLocale,
  normalizeAppLanguage,
  translate,
  type MessageKey,
} from "../shared/i18n";
import type {
  AppLanguage,
  DockLaunchTarget,
  DockPinRecord,
  MovableStatusItemId,
  RecentItemEntry,
  ScreenBackdropSnapshot,
  SettingsPaneId,
  ShellSettings,
  SystemActionKind,
  SystemStatusSnapshot,
  TrackedWindow,
  TrayIconAction,
  TrayIconEntry,
} from "../shared/ipc/types";
import { GlassBackdropCard } from "../shared/ui/GlassBackdropCard";
import { LiquidGlassSurface, type LiquidGlassBackdropMode } from "../shared/ui/LiquidGlassSurface";
import { getUntransformedViewportRect } from "./menuGeometry";
import type { MenuActionDescriptor, TopMenuDefinition } from "./menuTypes";
import {
  buildSpotlightResults,
  type SpotlightResultItem,
} from "./spotlightSearch";
import { filterVisibleTrayIcons } from "./trayFilter";

export type StatusPopoverKind =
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

export interface FloatingGlassTileRect {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}

export interface MenuBarStatusPopoverProps {
  kind: StatusPopoverKind;
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  openReady?: boolean;
  closing?: boolean;
  originXNorm?: number;
  backdrop?: ScreenBackdropSnapshot | null;
  glassBackdropMode?: LiquidGlassBackdropMode;
  status: SystemStatusSnapshot;
  settings: ShellSettings;
  overflowItems?: MovableStatusItemId[];
  overflowTrayIcons?: TrayIconEntry[];
  trayIcons?: TrayIconEntry[];
  trackedWindows?: TrackedWindow[];
  recentItems?: RecentItemEntry[];
  menus?: TopMenuDefinition[];
  onVolumeChange: (level: number, muted: boolean) => void;
  onSelectAudioDevice?: (deviceId: string) => void;
  onBrightnessChange?: (percent: number) => void;
  onSelectInputSource?: (hkl: string) => void;
  onMediaControl?: (action: "toggle" | "next" | "previous") => void;
  onOpenOverflowItem?: (id: MovableStatusItemId) => void;
  onTrayIconInteract?: (
    icon: TrayIconEntry,
    action: TrayIconAction,
    buttonEl: HTMLButtonElement,
    clientX: number,
    clientY: number
  ) => void;
  onRefreshTrayIcons?: () => void;
  onFloatingGlassRectsChange?: (rects: FloatingGlassTileRect[]) => void;
  onUpdateShellSettings: (patch: Partial<ShellSettings>) => void;
  onOpenSystemAction: (action: SystemActionKind) => void;
  onOpenMenuBarSettings: () => void;
  onOpenSettingsPane?: (pane: SettingsPaneId) => void;
  onExecuteMenuAction?: (action: MenuActionDescriptor) => void;
  onLaunchDockTarget?: (target: DockLaunchTarget) => void;
  onDismiss?: () => void;
}

const SEGMENT_COUNT = 16;

interface MacGlassSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  ariaLabel: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  onLeftIconClick?: () => void;
  leftIconLabel?: string;
  segmented?: boolean;
  variant?: "pill" | "segmented" | "thin";
  onChange: (nextValue: number) => void;
}

export function MacGlassSlider({
  value,
  min = 0,
  max = 100,
  step = 1,
  ariaLabel,
  leftIcon,
  rightIcon,
  onLeftIconClick,
  leftIconLabel,
  segmented = false,
  variant,
  onChange,
}: MacGlassSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lastEmittedRef = useRef<number | null>(null);
  const effectiveVariant = variant ?? (segmented ? "segmented" : "pill");
  const span = Math.max(1, max - min);
  const clamped = Math.max(min, Math.min(max, value));
  const ratio = (clamped - min) / span;

  const commitClientX = (clientX: number, force = false) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawRatio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const stepped = Math.round((min + rawRatio * span) / step) * step;
    const next = Math.max(min, Math.min(max, stepped));
    if (!force && lastEmittedRef.current === next) return;
    lastEmittedRef.current = next;
    onChange(next);
  };

  return (
    <div
      className={`gg-mac-slider-wrap ${
        effectiveVariant === "segmented"
          ? "is-segmented"
          : effectiveVariant === "thin"
            ? "is-thin"
            : ""
      }`.trim()}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onChange(Math.max(min, clamped - Math.max(step, Math.round(span / 20))));
        } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onChange(Math.min(max, clamped + Math.max(step, Math.round(span / 20))));
        } else if (e.key === "Home") {
          e.preventDefault();
          onChange(min);
        } else if (e.key === "End") {
          e.preventDefault();
          onChange(max);
        }
      }}
    >
      {leftIcon &&
        (onLeftIconClick ? (
          <button
            type="button"
            className="gg-mac-slider-icon-btn"
            aria-label={leftIconLabel ?? ariaLabel}
            onClick={onLeftIconClick}
          >
            {leftIcon}
          </button>
        ) : (
          <span className="gg-mac-slider-icon" aria-hidden="true">
            {leftIcon}
          </span>
        ))}

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(clamped)}
        className={`gg-mac-slider-track ${
          effectiveVariant === "segmented"
            ? "is-segmented"
            : effectiveVariant === "thin"
              ? "is-thin"
              : ""
        }`.trim()}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          commitClientX(e.clientX, true);
        }}
        onPointerMove={(e) => {
          if (e.buttons !== 1) return;
          commitClientX(e.clientX, false);
        }}
        onPointerUp={() => {
          lastEmittedRef.current = null;
        }}
        onPointerCancel={() => {
          lastEmittedRef.current = null;
        }}
      >
        {effectiveVariant === "segmented" ? (
          <div className="gg-mac-slider-segments" aria-hidden="true">
            {Array.from({ length: SEGMENT_COUNT }, (_, idx) => {
              const segThreshold = (idx + 0.5) / SEGMENT_COUNT;
              const active = ratio >= segThreshold || (ratio > 0 && idx === 0);
              return (
                <span
                  key={idx}
                  className={`gg-mac-slider-seg ${active ? "is-filled" : ""}`.trim()}
                />
              );
            })}
          </div>
        ) : effectiveVariant === "thin" ? (
          <>
            <div className="gg-mac-slider-thin-rail" aria-hidden="true">
              <div className="gg-mac-slider-thin-fill" style={{ width: `${ratio * 100}%` }} />
            </div>
            <div
              className="gg-mac-slider-thin-thumb"
              aria-hidden="true"
              style={{ left: `calc((100% - 12px) * ${ratio})` }}
            />
          </>
        ) : (
          <>
            <div
              className="gg-mac-slider-fill"
              style={{ width: ratio <= 0 ? "0px" : `calc(20px + (100% - 20px) * ${ratio})` }}
            />
            <div
              className="gg-mac-slider-knob"
              style={{ left: `calc(2px + (100% - 20px) * ${ratio})` }}
            />
          </>
        )}
      </div>

      {rightIcon && (
        <span className="gg-mac-slider-icon gg-mac-slider-icon--right" aria-hidden="true">
          {rightIcon}
        </span>
      )}
    </div>
  );
}

function buildCalendarCells(viewYear: number, viewMonth: number, today: Date) {
  const firstDow = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

  const cells: Array<{ day: number; inMonth: boolean; isToday: boolean; key: string }> = [];
  for (let i = firstDow - 1; i >= 0; i--) {
    const day = prevMonthDays - i;
    cells.push({ day, inMonth: false, isToday: false, key: `prev-${day}` });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const isToday =
      d === today.getDate() &&
      viewMonth === today.getMonth() &&
      viewYear === today.getFullYear();
    cells.push({ day: d, inMonth: true, isToday, key: `cur-${d}` });
  }
  let nextDay = 1;
  while (cells.length % 7 !== 0) {
    cells.push({ day: nextDay, inMonth: false, isToday: false, key: `next-${nextDay}` });
    nextDay++;
  }
  return cells;
}

function formatRemainingDuration(seconds: number | null, lang: AppLanguage): string | null {
  if (seconds === null || seconds <= 0) return null;
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return translate(lang, "popover.battery.remainingHours", { hours: hrs, mins });
  return translate(lang, "popover.battery.remainingMins", { mins });
}

function ControlCenterGlassTile({
  slider,
  theme,
  reduceTransparency,
  glassBackdropMode,
  borderRadius,
  slotClassName,
  children,
}: {
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  glassBackdropMode: LiquidGlassBackdropMode;
  borderRadius: number;
  slotClassName?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`gg-cc-tile-slot ${slotClassName ?? ""}`.trim()}
      data-cc-glass-tile="true"
      data-cc-radius={borderRadius}
    >
      <LiquidGlassSurface
        slider={slider}
        theme={theme}
        reduceTransparency={reduceTransparency}
        kind="dock"
        backdropMode={glassBackdropMode}
        width="100%"
        height="100%"
        borderRadius={borderRadius}
        className="gg-cc-glass-tile"
      >
        {children}
      </LiquidGlassSurface>
    </div>
  );
}

export function MenuBarStatusPopover({
  kind,
  slider,
  theme,
  reduceTransparency,
  reduceMotion,
  openReady = true,
  closing = false,
  originXNorm,
  backdrop = null,
  glassBackdropMode = "dom-refraction",
  status,
  settings,
  overflowItems = [],
  overflowTrayIcons = [],
  trayIcons = [],
  trackedWindows = [],
  recentItems = [],
  menus = [],
  onVolumeChange,
  onSelectAudioDevice,
  onBrightnessChange,
  onSelectInputSource,
  onMediaControl,
  onOpenOverflowItem,
  onTrayIconInteract,
  onRefreshTrayIcons,
  onFloatingGlassRectsChange,
  onUpdateShellSettings,
  onOpenSystemAction,
  onOpenMenuBarSettings,
  onOpenSettingsPane,
  onExecuteMenuAction,
  onLaunchDockTarget,
  onDismiss,
}: MenuBarStatusPopoverProps) {
  const bridge = useMemo(() => getNativeBridge(), []);
  const lang = normalizeAppLanguage(settings.language);
  const intlLocale = getIntlLocale(lang);
  const t = (key: MessageKey, params?: Record<string, string | number>) =>
    translate(lang, key, params);
  const [now, setNow] = useState(() => new Date());
  const [calMonthOffset, setCalMonthOffset] = useState(0);
  const [spotQuery, setSpotQuery] = useState("");
  const [spotCursor, setSpotCursor] = useState(0);
  const [copiedCalcText, setCopiedCalcText] = useState<string | null>(null);
  const [pinnedApps, setPinnedApps] = useState<DockPinRecord[]>([]);
  const [ccSoundExpanded, setCcSoundExpanded] = useState(false);
  const [hoveredTrayLabel, setHoveredTrayLabel] = useState<string | null>(null);
  const spotInputRef = useRef<HTMLInputElement | null>(null);
  const ccRootRef = useRef<HTMLDivElement | null>(null);
  const onFloatingRectsRef = useRef(onFloatingGlassRectsChange);
  onFloatingRectsRef.current = onFloatingGlassRectsChange;

  useEffect(() => {
    if (kind !== "calendar") return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [kind]);

  useEffect(() => {
    setCcSoundExpanded(false);
    setHoveredTrayLabel(null);
  }, [kind]);

  const viewDate = useMemo(
    () => new Date(now.getFullYear(), now.getMonth() + calMonthOffset, 1),
    [calMonthOffset, now]
  );
  const calCells = useMemo(
    () => buildCalendarCells(viewDate.getFullYear(), viewDate.getMonth(), now),
    [now, viewDate]
  );

  useEffect(() => {
    if (kind !== "spotlight") return;
    setSpotQuery("");
    setSpotCursor(0);
    setCopiedCalcText(null);
    let alive = true;
    void bridge
      .loadDockConfig()
      .then((cfg) => {
        if (alive) setPinnedApps(cfg.pinnedApps ?? []);
      })
      .catch(() => {});
    if (!bridge.isNative) {
      window.setTimeout(() => spotInputRef.current?.focus(), 20);
    }
    return () => {
      alive = false;
    };
  }, [bridge, kind]);

  const hasSpotQuery = spotQuery.trim().length > 0;
  const visibleDrawerTrayIcons = useMemo(
    () => filterVisibleTrayIcons(trayIcons, settings.hiddenTrayIcons),
    [settings.hiddenTrayIcons, trayIcons]
  );
  const visibleOverflowTrayIcons = useMemo(
    () => filterVisibleTrayIcons(overflowTrayIcons, settings.hiddenTrayIcons),
    [overflowTrayIcons, settings.hiddenTrayIcons]
  );

  const spotResults = useMemo(() => {
    if (kind !== "spotlight" || !hasSpotQuery) return [];
    return buildSpotlightResults({
      query: spotQuery,
      windows: trackedWindows,
      pinnedApps,
      recentItems,
      menus,
      filterTab: "all",
      limit: 9,
      language: lang,
    });
  }, [hasSpotQuery, kind, lang, menus, pinnedApps, recentItems, spotQuery, trackedWindows]);

  const executeSpotlightItem = (item: SpotlightResultItem) => {
    if (item.action.type === "copy-text") {
      const text = item.action.text;
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).catch(() => {});
      }
      setCopiedCalcText(text);
      return;
    }
    if (item.action.type === "launch-finder") {
      if (onLaunchDockTarget) {
        onLaunchDockTarget({ kind: "finder" });
      } else {
        onOpenSystemAction("open-folder");
      }
      return;
    }
    if (item.action.type === "launch-trash") {
      if (onLaunchDockTarget) {
        onLaunchDockTarget({ kind: "trash" });
      } else {
        onOpenSystemAction("open-folder");
      }
      return;
    }
    if (onExecuteMenuAction) {
      onExecuteMenuAction(item.action);
    } else if (item.action.type === "system-action") {
      onOpenSystemAction(item.action.action);
    } else if (item.action.type === "open-settings") {
      if (onOpenSettingsPane) onOpenSettingsPane(item.action.pane ?? "appearance");
      else onOpenMenuBarSettings();
    } else {
      onDismiss?.();
    }
  };

  useEffect(() => {
    if (kind !== "spotlight" || !bridge.isNative) return;
    let unlisten: (() => void) | null = null;
    let alive = true;
    void bridge
      .onMenuKey((ev) => {
        if (!alive || !ev.isDown) return;
        if (ev.vkCode === 0x1b) {
          onDismiss?.();
          return;
        }
        if (ev.vkCode === 0x28 && spotResults.length > 0) {
          setSpotCursor((c) => (c + 1) % spotResults.length);
          return;
        }
        if (ev.vkCode === 0x26 && spotResults.length > 0) {
          setSpotCursor((c) => (c - 1 + spotResults.length) % spotResults.length);
          return;
        }
        if (ev.vkCode === 0x0d) {
          const hit = spotResults[spotCursor] ?? spotResults[0];
          if (hit) executeSpotlightItem(hit);
          return;
        }
        if (ev.vkCode === 0x08) {
          setSpotQuery((q) => q.slice(0, -1));
          setSpotCursor(0);
          setCopiedCalcText(null);
          return;
        }
        if (!ev.ctrl && !ev.alt && !ev.win && ev.charText && ev.charText.length === 1 && ev.charText >= " ") {
          setSpotQuery((q) => q + ev.charText);
          setSpotCursor(0);
          setCopiedCalcText(null);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });
    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [bridge, kind, onDismiss, spotCursor, spotResults]);

  const width =
    kind === "spotlight"
      ? 560
      : kind === "control-center"
        ? 328
        : kind === "calendar"
          ? 316
          : kind === "sound"
            ? 308
            : kind === "network" || kind === "bluetooth"
              ? 296
              : kind === "display"
                ? 292
                : kind === "battery"
                  ? 284
                  : kind === "input-source"
                    ? 260
                    : 256;
  const padding = kind === "overflow" ? 8 : MENUBAR_METRICS.popoverPadding;
  const openTransition = buildJellyOpenTransition("popover", reduceMotion);
  const closeTransition = buildJellyCloseTransition("popover", reduceMotion);

  const effectiveVolPct = status.volumeMuted ? 0 : Math.round(status.volumeLevel * 100);
  const brightnessPct = Math.max(0, Math.min(100, status.brightnessPercent ?? 80));
  const remainingText = formatRemainingDuration(status.batterySecondsRemaining, lang);
  const connectedBt = status.bluetoothDevices?.filter((d) => d.connected) ?? [];
  const nearbyMode = status.nearbyShareMode ?? 0;
  const nearbySub =
    nearbyMode === 2
      ? t("popover.cc.nearbyEveryone")
      : nearbyMode === 1
        ? t("popover.cc.nearbyMyDevices")
        : t("popover.cc.off");
  const inputSources =
    status.inputSources && status.inputSources.length > 0
      ? status.inputSources
      : [
          {
            hkl: "0x04090409",
            code: status.inputSourceCode || "EN",
            name: status.inputSourceName || "English (US)",
            isActive: true,
          },
        ];

  useLayoutEffect(() => {
    const root = ccRootRef.current;
    const report = onFloatingRectsRef.current;
    if (!root || !report) return;

    const measure = () => {
      const nodes = root.querySelectorAll<HTMLElement>('[data-cc-glass-tile="true"]');
      const rects: FloatingGlassTileRect[] = [];
      for (const el of nodes) {
        const box = getUntransformedViewportRect(el);
        if (box.width > 0 && box.height > 0) {
          rects.push({
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
            radius: Number(el.dataset.ccRadius) || 34,
          });
        }
      }
      report(rects);
    };

    measure();
    const raf = window.requestAnimationFrame(measure);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(root);
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => window.requestAnimationFrame(measure))
        : null;
    mo?.observe(root, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [
    calMonthOffset,
    ccSoundExpanded,
    inputSources.length,
    kind,
    overflowItems.length,
    overflowTrayIcons.length,
    trayIcons.length,
    spotQuery,
    spotResults.length,
    status.audioDevices.length,
    status.bluetoothDevices?.length,
    status.hasBattery,
    status.networkKind,
  ]);

  const renderOverflowIcon = (id: MovableStatusItemId) => {
    switch (id) {
      case "bluetooth":
        return (
          <BluetoothStatusIcon
            size={15}
            enabled={status.bluetoothEnabled ?? true}
            connected={connectedBt.length > 0}
          />
        );
      case "display":
        return <DisplayStatusIcon size={15} />;
      case "input-source":
        return <InputSourceBadge code={status.inputSourceCode || "EN"} />;
      case "sound":
        return <VolumeStatusIcon size={15} level={status.volumeMuted ? 0 : status.volumeLevel} />;
      case "battery":
        return (
          <BatteryStatusIcon
            size={21}
            percent={status.batteryPercent}
            charging={status.isCharging}
            onAcPower={status.onAcPower}
          />
        );
      case "network":
        return (
          <WifiStatusIcon
            size={15}
            signal={status.networkKind === "ethernet" ? 100 : status.wifiSignal}
            offline={status.networkKind === "offline"}
          />
        );
      case "spotlight":
        return <SpotlightStatusIcon size={15} />;
    }
  };

  const resolvedOriginX = Math.max(
    0.08,
    Math.min(0.92, Number.isFinite(originXNorm) ? (originXNorm as number) : kind === "spotlight" ? 0.5 : 0.88)
  );
  const popoverInitial = reduceMotion
    ? { opacity: 0 }
    : {
        opacity: 0,
        scaleX: MOTION_TIMINGS.popover.initialScaleX,
        scaleY: MOTION_TIMINGS.popover.initialScaleY,
        y: MOTION_TIMINGS.popover.initialY,
      };
  const popoverTarget = reduceMotion
    ? { opacity: 1 }
    : { opacity: 1, scaleX: 1, scaleY: 1, y: 0 };
  const popoverExit = reduceMotion
    ? { opacity: 0 }
    : {
        opacity: 0,
        scaleX: MOTION_TIMINGS.popover.exitScaleX,
        scaleY: MOTION_TIMINGS.popover.exitScaleY,
        y: MOTION_TIMINGS.popover.exitY,
      };
  const floatingMotionProps = {
    style: {
      transformOrigin: `${Math.round(resolvedOriginX * 100)}% 0%`,
      ...(closing ? { pointerEvents: "none" as const } : {}),
    },
    initial: popoverInitial,
    animate: closing ? popoverExit : openReady ? popoverTarget : popoverInitial,
    exit: {
      ...popoverExit,
      transition: closeTransition,
    },
    transition: closing ? closeTransition : openTransition,
  };

  if (kind === "control-center") {
    return (
      <motion.div className="gg-popover-shell gg-popover-shell--cc" {...floatingMotionProps}>
        <div ref={ccRootRef} className="gg-cc-floating-root">
          <div className="gg-cc-grid-v2">
            {/* Row 1, Col 1-2: Wi-Fi / Ethernet */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-2x1"
            >
              <button
                type="button"
                className="gg-cc-pill-btn"
                onClick={() => onOpenSystemAction("network-settings")}
              >
                <span className={`gg-cc-disc ${status.networkKind !== "offline" ? "is-active" : ""}`.trim()}>
                  <WifiStatusIcon
                    size={17}
                    signal={status.networkKind === "ethernet" ? 100 : status.wifiSignal}
                    offline={status.networkKind === "offline"}
                  />
                </span>
                <span className="gg-cc-pill-copy">
                  <span className="gg-cc-pill-title">
                    {status.networkKind === "ethernet"
                      ? t("popover.cc.ethernet")
                      : t("popover.cc.wifi")}
                  </span>
                  <span className="gg-cc-pill-sub">
                    {status.networkKind === "offline"
                      ? t("popover.cc.offline")
                      : status.networkName || t("popover.cc.connected")}
                  </span>
                </span>
              </button>
            </ControlCenterGlassTile>

            {/* Rows 1-2, Col 3-4: 2x2 Now Playing */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={30}
              slotClassName="gg-cc-span-2x2"
            >
              <div className="gg-cc-np-inner">
                <div className="gg-cc-np-art" aria-hidden="true">
                  <Music size={18} />
                </div>
                <div className="gg-cc-np-copy">
                  <span className="gg-cc-np-title">
                    {status.media?.active ? status.media.title : t("popover.cc.notPlaying")}
                  </span>
                  {status.media?.active && (status.media.artist || status.media.app) && (
                    <span className="gg-cc-np-sub">
                      {[status.media.artist, status.media.app].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </div>
                <div className="gg-cc-np-transport">
                  <button
                    type="button"
                    className="gg-cc-np-btn"
                    aria-label={t("popover.cc.prevTrack")}
                    disabled={!status.media?.active}
                    onClick={() => onMediaControl?.("previous")}
                  >
                    <MediaPrevIcon size={17} />
                  </button>
                  <button
                    type="button"
                    className="gg-cc-np-btn"
                    aria-label={
                      status.media?.playing ? t("popover.cc.pause") : t("popover.cc.play")
                    }
                    disabled={!status.media?.active}
                    onClick={() => onMediaControl?.("toggle")}
                  >
                    {status.media?.playing ? <MediaPauseIcon size={19} /> : <MediaPlayIcon size={19} />}
                  </button>
                  <button
                    type="button"
                    className="gg-cc-np-btn"
                    aria-label={t("popover.cc.nextTrack")}
                    disabled={!status.media?.active}
                    onClick={() => onMediaControl?.("next")}
                  >
                    <MediaNextIcon size={17} />
                  </button>
                </div>
              </div>
            </ControlCenterGlassTile>

            {/* Row 2, Col 1-2: Bluetooth */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-2x1"
            >
              <button
                type="button"
                className="gg-cc-pill-btn"
                onClick={() => onOpenSystemAction("bluetooth-settings")}
              >
                <span
                  className={`gg-cc-disc ${
                    (status.bluetoothAvailable ?? false) && (status.bluetoothEnabled ?? false)
                      ? "is-active"
                      : ""
                  }`.trim()}
                >
                  <Bluetooth size={17} strokeWidth={2.2} />
                </span>
                <span className="gg-cc-pill-copy">
                  <span className="gg-cc-pill-title">{t("popover.cc.bluetooth")}</span>
                  <span className="gg-cc-pill-sub">
                    {!(status.bluetoothAvailable ?? false)
                      ? t("popover.cc.unavailable")
                      : connectedBt.length > 0
                        ? connectedBt[0]?.name
                        : status.bluetoothEnabled
                          ? t("popover.cc.on")
                          : t("popover.cc.off")}
                  </span>
                </span>
              </button>
            </ControlCenterGlassTile>

            {/* Row 3, Col 1-2: Nearby Share */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-2x1"
            >
              <button
                type="button"
                className="gg-cc-pill-btn"
                onClick={() => onOpenSystemAction("nearby-share")}
              >
                <span className={`gg-cc-disc ${nearbyMode > 0 ? "is-active" : ""}`.trim()}>
                  <NearbyShareIcon size={18} />
                </span>
                <span className="gg-cc-pill-copy">
                  <span className="gg-cc-pill-title">{t("popover.cc.nearbyShare")}</span>
                  <span className="gg-cc-pill-sub">{nearbySub}</span>
                </span>
              </button>
            </ControlCenterGlassTile>

            {/* Row 3, Col 3: Task View */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-1x1"
            >
              <button
                type="button"
                className="gg-cc-circle-btn"
                aria-label={t("popover.cc.taskView")}
                title={t("popover.cc.taskView")}
                onClick={() => onOpenSystemAction("task-view")}
              >
                <StageManagerIcon size={23} />
              </button>
            </ControlCenterGlassTile>

            {/* Row 3, Col 4: Screen Mirroring */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-1x1"
            >
              <button
                type="button"
                className="gg-cc-circle-btn"
                aria-label={t("popover.cc.screenMirroring")}
                title={t("popover.cc.screenMirroringTitle")}
                onClick={() => onOpenSystemAction("screen-mirroring")}
              >
                <ScreenMirroringIcon size={23} />
              </button>
            </ControlCenterGlassTile>

            {/* Row 4, Col 1: Dark Mode Toggle */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-1x1"
            >
              <button
                type="button"
                className={`gg-cc-circle-btn ${theme === "dark" ? "is-active" : ""}`.trim()}
                aria-label={t("popover.cc.darkMode")}
                aria-pressed={theme === "dark"}
                title={
                  theme === "dark" ? t("popover.cc.darkModeOn") : t("popover.cc.darkModeOff")
                }
                onClick={() =>
                  onUpdateShellSettings({
                    themePreference: theme === "dark" ? "light" : "dark",
                  })
                }
              >
                <AppearanceToggleIcon size={23} />
              </button>
            </ControlCenterGlassTile>

            {/* Row 4, Col 2: Show Desktop */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-1x1"
            >
              <button
                type="button"
                className="gg-cc-circle-btn"
                aria-label={t("popover.cc.showDesktop")}
                title={t("popover.cc.showDesktop")}
                onClick={() => onOpenSystemAction("show-desktop")}
              >
                <DesktopToggleIcon size={23} />
              </button>
            </ControlCenterGlassTile>

            {/* Row 4, Col 3-4: Focus */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-2x1"
            >
              <button
                type="button"
                className="gg-cc-pill-btn"
                onClick={() => onOpenSystemAction("focus-settings")}
              >
                <span className="gg-cc-disc">
                  <Moon size={16} fill="currentColor" strokeWidth={1.6} />
                </span>
                <span className="gg-cc-pill-copy">
                  <span className="gg-cc-pill-title">{t("popover.cc.focus")}</span>
                </span>
              </button>
            </ControlCenterGlassTile>

            {/* Row 5, Col 1-4: Display */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-4x1"
            >
              <div className="gg-cc-slider-capsule">
                <div className="gg-cc-slider-head">
                  <span className="gg-cc-slider-title">{t("popover.cc.display")}</span>
                  {!status.brightnessSupported && (
                    <button
                      type="button"
                      className="gg-cc-slider-link"
                      onClick={() => onOpenSystemAction("display-settings")}
                    >
                      {t("popover.cc.displaySettingsArrow")}
                    </button>
                  )}
                </div>
                {status.brightnessSupported ? (
                  <MacGlassSlider
                    variant="thin"
                    value={brightnessPct}
                    ariaLabel={t("popover.cc.displayBrightness")}
                    leftIcon={<Sun size={13} />}
                    rightIcon={<Sun size={17} />}
                    onChange={(pct) => onBrightnessChange?.(pct)}
                  />
                ) : (
                  <button
                    type="button"
                    className="gg-cc-slider-fallback-hit"
                    aria-label={t("popover.cc.openDisplaySettings")}
                    onClick={() => onOpenSystemAction("display-settings")}
                  >
                    <Sun size={13} />
                    <span className="gg-mac-slider-thin-rail gg-mac-slider-thin-rail--muted" aria-hidden="true">
                      <span className="gg-mac-slider-thin-fill" style={{ width: `${brightnessPct}%` }} />
                    </span>
                    <Sun size={17} />
                  </button>
                )}
              </div>
            </ControlCenterGlassTile>

            {/* Row 6, Col 1-4: Sound */}
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={34}
              slotClassName="gg-cc-span-4x1"
            >
              <div className="gg-cc-slider-capsule">
                <div className="gg-cc-slider-head">
                  <span className="gg-cc-slider-title">{t("popover.cc.sound")}</span>
                </div>
                <div className="gg-cc-sound-controls-row">
                  <MacGlassSlider
                    variant="thin"
                    value={effectiveVolPct}
                    ariaLabel={t("popover.cc.masterVolume")}
                    leftIcon={
                      status.volumeMuted || effectiveVolPct === 0 ? (
                        <VolumeX size={14} />
                      ) : (
                        <Volume1 size={14} />
                      )
                    }
                    leftIconLabel={
                      status.volumeMuted ? t("popover.cc.unmuteAudio") : t("popover.cc.muteAudio")
                    }
                    onLeftIconClick={() => onVolumeChange(status.volumeLevel, !status.volumeMuted)}
                    rightIcon={<Volume2 size={16} />}
                    onChange={(pct) => {
                      const nextLevel = pct / 100;
                      onVolumeChange(nextLevel, nextLevel === 0);
                    }}
                  />
                  <button
                    type="button"
                    className={`gg-cc-output-btn ${ccSoundExpanded ? "is-active" : ""}`.trim()}
                    aria-label={t("popover.cc.audioOutputDevices")}
                    aria-expanded={ccSoundExpanded}
                    onClick={() => setCcSoundExpanded((v) => !v)}
                  >
                    <AudioOutputIcon size={16} />
                  </button>
                </div>
              </div>
            </ControlCenterGlassTile>
          </div>

          {ccSoundExpanded && (
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={22}
              slotClassName="gg-cc-output-drawer-slot"
            >
              <div className="gg-cc-output-drawer">
                <div className="gg-cc-slider-title" style={{ padding: "2px 4px 4px" }}>
                  {t("popover.cc.output")}
                </div>
                {status.audioDevices.length > 0 ? (
                  <div className="gg-cc-device-list">
                    {status.audioDevices.map((dev) => (
                      <button
                        key={dev.id}
                        type="button"
                        className={`gg-popover-device-btn ${dev.isDefault ? "is-selected" : ""}`.trim()}
                        onClick={() => onSelectAudioDevice?.(dev.id)}
                      >
                        <span className={`gg-cc-dev-badge ${dev.isDefault ? "is-active" : ""}`.trim()}>
                          <Volume2 size={11} />
                        </span>
                        <span className="gg-popover-device-name">{dev.name}</span>
                        {dev.isDefault && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="gg-status-sub" style={{ padding: "2px 4px" }}>
                    {t("popover.cc.defaultAudioOutput")}
                  </div>
                )}
                <div className="gg-popover-divider" style={{ margin: "6px 0" }} />
                <button
                  type="button"
                  className="gg-status-action-btn"
                  onClick={() => onOpenSystemAction("sound-settings")}
                >
                  <span>{t("popover.cc.soundSettings")}</span>
                </button>
              </div>
            </ControlCenterGlassTile>
          )}

          {/* Row 7: Centered Floating Edit Controls Pill */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={16}
            slotClassName="gg-cc-edit-slot"
          >
            <button type="button" className="gg-cc-edit-btn" onClick={onOpenMenuBarSettings}>
              {t("popover.cc.editControls")}
            </button>
          </ControlCenterGlassTile>
        </div>
      </motion.div>
    );
  }

  if (kind === "calendar") {
    const weekdays = getCalendarWeekdays(lang);
    const timeParts = new Intl.DateTimeFormat(intlLocale, {
      hour: settings.clockUse24h ? "2-digit" : "numeric",
      minute: "2-digit",
      second: "2-digit",
      hour12: !settings.clockUse24h,
    }).formatToParts(now);
    const partValue = (tName: Intl.DateTimeFormatPartTypes) =>
      timeParts.find((p) => p.type === tName)?.value ?? "";
    const clockMain = `${partValue("hour")}:${partValue("minute")}`;
    const clockSec = partValue("second");
    const clockPeriod = !settings.clockUse24h ? partValue("dayPeriod") : "";

    return (
      <motion.div className="gg-popover-shell gg-popover-shell--cc" {...floatingMotionProps}>
        <div ref={ccRootRef} className="gg-cc-floating-root gg-cal-floating-root">
          {/* Tile 1: Live Clock & Date Capsule */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={34}
            slotClassName="gg-cal-clock-slot"
          >
            <div className="gg-cal-clock-inner">
              <span className="gg-cc-disc is-active" aria-hidden="true">
                <Clock size={18} strokeWidth={2.1} />
              </span>
              <div className="gg-cal-clock-copy">
                <div className="gg-cal-clock-time">
                  <span className="gg-cal-clock-main">{clockMain}</span>
                  <span className="gg-cal-clock-sec">:{clockSec}</span>
                  {clockPeriod && <span className="gg-cal-clock-period">{clockPeriod}</span>}
                </div>
                <div className="gg-cal-clock-date">
                  {now.toLocaleDateString(intlLocale, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  })}
                </div>
              </div>
            </div>
          </ControlCenterGlassTile>

          {/* Tile 2: Floating Month Calendar Card */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={28}
            slotClassName="gg-cal-card-slot"
          >
            <div className="gg-cal-card-inner">
              <div className="gg-cal-header">
                <div className="gg-cal-month-title">
                  {viewDate.toLocaleDateString(intlLocale, { month: "long", year: "numeric" })}
                </div>
                <div className="gg-cal-nav">
                  <button
                    type="button"
                    className="gg-cal-nav-btn"
                    aria-label={t("popover.cal.previousMonth")}
                    onClick={() => setCalMonthOffset((o) => o - 1)}
                  >
                    <ChevronLeft size={14} strokeWidth={2.2} />
                  </button>
                  {calMonthOffset !== 0 && (
                    <button
                      type="button"
                      className="gg-cal-nav-btn gg-cal-nav-btn--today"
                      onClick={() => setCalMonthOffset(0)}
                    >
                      {t("popover.cal.today")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="gg-cal-nav-btn"
                    aria-label={t("popover.cal.nextMonth")}
                    onClick={() => setCalMonthOffset((o) => o + 1)}
                  >
                    <ChevronRight size={14} strokeWidth={2.2} />
                  </button>
                </div>
              </div>

              <div className="gg-cal-grid" role="grid" aria-label={t("popover.cal.gridAria")}>
                {weekdays.map((d) => (
                  <div key={d} className="gg-cal-dow">
                    {d}
                  </div>
                ))}
                {calCells.map((c) => (
                  <div
                    key={c.key}
                    className={`gg-cal-cell ${c.inMonth ? "" : "is-outside"} ${
                      c.isToday ? "is-today" : ""
                    }`.trim()}
                  >
                    {c.day}
                  </div>
                ))}
              </div>
            </div>
          </ControlCenterGlassTile>
        </div>
      </motion.div>
    );
  }

  if (kind === "spotlight") {
    return (
      <motion.div className="gg-popover-shell gg-popover-shell--cc" {...floatingMotionProps}>
        <div ref={ccRootRef} className="gg-cc-floating-root gg-spot-floating-root">
          {/* Tile 1: Floating Search Capsule */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={30}
            slotClassName="gg-spot-search-slot"
          >
            <div className="gg-spot-input-row">
              <span className="gg-cc-disc is-active" aria-hidden="true">
                <Search size={17} strokeWidth={2.3} />
              </span>
              {bridge.isNative ? (
                <div className="gg-spot-native-display" aria-label={t("popover.spot.aria")}>
                  {spotQuery ? (
                    <span>{spotQuery}</span>
                  ) : (
                    <span className="gg-spot-placeholder">{t("popover.spot.placeholder")}</span>
                  )}
                  <span className="gg-spot-caret" aria-hidden="true" />
                </div>
              ) : (
                <input
                  ref={spotInputRef}
                  type="text"
                  className="gg-spot-input"
                  placeholder={t("popover.spot.placeholderLong")}
                  aria-label={t("popover.spot.aria")}
                  value={spotQuery}
                  onChange={(e) => {
                    setSpotQuery(e.target.value);
                    setSpotCursor(0);
                    setCopiedCalcText(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      onDismiss?.();
                    } else if (e.key === "ArrowDown" && spotResults.length > 0) {
                      e.preventDefault();
                      setSpotCursor((c) => (c + 1) % spotResults.length);
                    } else if (e.key === "ArrowUp" && spotResults.length > 0) {
                      e.preventDefault();
                      setSpotCursor((c) => (c - 1 + spotResults.length) % spotResults.length);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const hit = spotResults[spotCursor] ?? spotResults[0];
                      if (hit) executeSpotlightItem(hit);
                    }
                  }}
                />
              )}
            </div>
          </ControlCenterGlassTile>

          {/* Tile 2: Floating Results Card (shown only while searching) */}
          {hasSpotQuery && (
            <ControlCenterGlassTile
              slider={slider}
              theme={theme}
              reduceTransparency={reduceTransparency}
              glassBackdropMode={glassBackdropMode}
              borderRadius={26}
              slotClassName="gg-spot-results-slot"
            >
              <div className="gg-spot-list" role="listbox" aria-label={t("popover.spot.resultsAria")}>
                {spotResults.length === 0 ? (
                  <div className="gg-spot-empty">{t("popover.spot.empty", { query: spotQuery })}</div>
                ) : (
                  spotResults.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={spotCursor === idx}
                      className={`gg-spot-row ${spotCursor === idx ? "is-active" : ""}`.trim()}
                      onMouseEnter={() => setSpotCursor(idx)}
                      onClick={() => executeSpotlightItem(item)}
                    >
                      <div className="gg-spot-copy">
                        <span className="gg-spot-title">{item.title}</span>
                        <span className="gg-spot-sub">
                          {item.category === "Calculator" && copiedCalcText === item.title.replace(/^=\s*/, "")
                            ? t("popover.spot.copied")
                            : item.subtitle}
                        </span>
                      </div>
                      <span className="gg-spot-cat">
                        {t(`popover.spot.cat.${item.category}` as MessageKey)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </ControlCenterGlassTile>
          )}
        </div>
      </motion.div>
    );
  }

  if (kind === "network") {
    const netTitle =
      status.networkKind === "ethernet"
        ? t("popover.cc.ethernet")
        : status.networkKind === "wifi"
          ? t("popover.cc.wifi")
          : t("popover.net.title");
    const netConnected = status.networkKind !== "offline";
    const netName =
      status.networkName ||
      (status.networkKind === "ethernet"
        ? t("popover.net.wiredFallback")
        : t("popover.net.noneFallback"));
    const netDetail =
      status.networkKind === "wifi"
        ? t("popover.net.signal", { signal: status.wifiSignal })
        : status.networkKind === "ethernet"
          ? t("popover.net.wiredDetail")
          : t("popover.net.offlineDetail");

    return (
      <motion.div className="gg-popover-shell gg-popover-shell--cc" {...floatingMotionProps}>
        <div ref={ccRootRef} className="gg-cc-floating-root gg-net-floating-root">
          {/* Tile 1: Floating Network Status Card */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={28}
            slotClassName="gg-net-card-slot"
          >
            <div className="gg-net-card-inner">
              <div className="gg-net-header">
                <span className="gg-net-title">{netTitle}</span>
                <span className={`gg-net-status-pill ${netConnected ? "" : "is-offline"}`.trim()}>
                  {netConnected ? t("popover.cc.connected") : t("popover.cc.offline")}
                </span>
              </div>

              <div className="gg-net-connection-row">
                <span className={`gg-cc-disc ${netConnected ? "is-active" : ""}`.trim()} aria-hidden="true">
                  <WifiStatusIcon
                    size={17}
                    signal={status.networkKind === "ethernet" ? 100 : status.wifiSignal}
                    offline={!netConnected}
                  />
                </span>
                <div className="gg-net-copy">
                  <span className="gg-net-name">{netName}</span>
                  <span className="gg-net-sub">{netDetail}</span>
                </div>
              </div>
            </div>
          </ControlCenterGlassTile>
        </div>
      </motion.div>
    );
  }

  if (kind === "sound") {
    return (
      <motion.div className="gg-popover-shell gg-popover-shell--cc" {...floatingMotionProps}>
        <div ref={ccRootRef} className="gg-cc-floating-root gg-sound-floating-root">
          {/* Tile 1: Floating Sound Slider Capsule */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={34}
            slotClassName="gg-sound-slider-slot"
          >
            <div className="gg-cc-slider-capsule">
              <div className="gg-cc-slider-head">
                <span className="gg-cc-slider-title">{t("popover.cc.sound")}</span>
                <span className="gg-sound-pct">
                  {status.volumeMuted || effectiveVolPct === 0
                    ? t("popover.sound.muted")
                    : `${effectiveVolPct}%`}
                </span>
              </div>
              <MacGlassSlider
                variant="thin"
                value={effectiveVolPct}
                ariaLabel={t("popover.cc.masterVolume")}
                leftIcon={
                  status.volumeMuted || effectiveVolPct === 0 ? (
                    <VolumeX size={14} />
                  ) : (
                    <Volume1 size={14} />
                  )
                }
                leftIconLabel={
                  status.volumeMuted ? t("popover.cc.unmuteAudio") : t("popover.cc.muteAudio")
                }
                onLeftIconClick={() => onVolumeChange(status.volumeLevel, !status.volumeMuted)}
                rightIcon={<Volume2 size={16} />}
                onChange={(pct) => {
                  const nextLevel = pct / 100;
                  onVolumeChange(nextLevel, nextLevel === 0);
                }}
              />
            </div>
          </ControlCenterGlassTile>

          {/* Tile 2: Floating Output Devices Card */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={28}
            slotClassName="gg-sound-devices-slot"
          >
            <div className="gg-sound-devices-inner">
              <div className="gg-sound-section-title">{t("popover.cc.output")}</div>
              {status.audioDevices.length > 0 ? (
                <div className="gg-sound-device-list">
                  {status.audioDevices.map((dev) => (
                    <button
                      key={dev.id}
                      type="button"
                      className={`gg-popover-device-btn ${dev.isDefault ? "is-selected" : ""}`.trim()}
                      onClick={() => onSelectAudioDevice?.(dev.id)}
                    >
                      <span className={`gg-cc-dev-badge ${dev.isDefault ? "is-active" : ""}`.trim()}>
                        <Volume2 size={12} />
                      </span>
                      <span className="gg-popover-device-name">{dev.name}</span>
                      {dev.isDefault && <Check size={13} />}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="gg-status-sub" style={{ padding: "2px 4px" }}>
                  {t("popover.cc.defaultAudioOutput")}
                </div>
              )}
            </div>
          </ControlCenterGlassTile>
        </div>
      </motion.div>
    );
  }

  if (kind === "input-source") {
    const activeCode =
      (
        status.inputSourceCode ||
        inputSources.find((s) => s.isActive)?.code ||
        "EN"
      )
        .trim()
        .toUpperCase()
        .slice(0, 3) || "EN";

    return (
      <motion.div className="gg-popover-shell gg-popover-shell--cc" {...floatingMotionProps}>
        <div ref={ccRootRef} className="gg-cc-floating-root gg-input-floating-root">
          {/* Tile 1: Floating Input Sources Card */}
          <ControlCenterGlassTile
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            glassBackdropMode={glassBackdropMode}
            borderRadius={28}
            slotClassName="gg-input-card-slot"
          >
            <div className="gg-input-card-inner">
              <div className="gg-input-header">
                <span className="gg-input-title">{t("popover.input.title")}</span>
                <span className="gg-input-active-pill">{activeCode}</span>
              </div>

              <div className="gg-input-list">
                {inputSources.map((src) => {
                  const cleanCode =
                    (src.code || "EN").trim().toUpperCase().slice(0, 3) || "EN";
                  return (
                    <button
                      key={src.hkl}
                      type="button"
                      className={`gg-popover-device-btn ${src.isActive ? "is-selected" : ""}`.trim()}
                      onClick={() => onSelectInputSource?.(src.hkl)}
                    >
                      <span
                        className={`gg-input-code-badge ${src.isActive ? "is-active" : ""}`.trim()}
                        aria-hidden="true"
                      >
                        {cleanCode}
                      </span>
                      <span className="gg-popover-device-name">{src.name}</span>
                      {src.isActive && <Check size={13} />}
                    </button>
                  );
                })}
              </div>
            </div>
          </ControlCenterGlassTile>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      className="gg-popover-shell"
      {...floatingMotionProps}
    >
      <div ref={ccRootRef}>
        <div
          data-cc-glass-tile="true"
          data-cc-radius={MENUBAR_METRICS.popoverRadius}
          style={{ borderRadius: `${MENUBAR_METRICS.popoverRadius}px` }}
        >
          <GlassBackdropCard
            slider={slider}
            theme={theme}
            reduceTransparency={reduceTransparency}
            kind="popover"
            width={width}
            borderRadius={MENUBAR_METRICS.popoverRadius}
            padding={padding}
            backdrop={backdrop}
            backdropMode={glassBackdropMode}
          >
        <div className="gg-status-popover-wrap">
          {kind === "battery" && (
            <>
              <div className="gg-popover-header">
                <span className="gg-popover-title">{t("popover.battery.title")}</span>
                <span className="gg-popover-meta" style={{ fontWeight: 600 }}>
                  {status.hasBattery ? `${status.batteryPercent}%` : t("popover.battery.acPower")}
                </span>
              </div>

              <div className="gg-status-row">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {status.isCharging ? (
                    <BatteryCharging size={18} style={{ color: "var(--gg-accent)" }} />
                  ) : (
                    <BatteryStatusIcon
                      size={22}
                      percent={status.hasBattery ? status.batteryPercent : 100}
                      charging={status.isCharging}
                      onAcPower={status.onAcPower}
                    />
                  )}
                  <div>
                    <div style={{ fontSize: "12.5px", fontWeight: 550 }}>
                      {status.onAcPower
                        ? t("popover.battery.sourceAdapter")
                        : t("popover.battery.sourceBattery")}
                    </div>
                    <div className="gg-status-sub">
                      {status.isCharging
                        ? t("popover.battery.charging")
                        : status.onAcPower && status.batteryPercent >= 99
                          ? t("popover.battery.fullyCharged")
                          : remainingText ?? t("popover.battery.runningCleanly")}
                    </div>
                  </div>
                </div>
              </div>

              {status.hasBattery && (
                <div className="gg-battery-meter" aria-hidden="true">
                  <div
                    className={`gg-battery-meter-fill ${
                      status.isCharging ? "is-charging" : status.batteryPercent <= 20 ? "is-low" : ""
                    }`.trim()}
                    style={{ width: `${Math.max(4, Math.min(100, status.batteryPercent))}%` }}
                  />
                </div>
              )}

              <div className="gg-popover-divider" />
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() =>
                  onUpdateShellSettings({ showBatteryPercent: !settings.showBatteryPercent })
                }
              >
                <span>{t("popover.battery.showPercent")}</span>
                <span className="gg-status-pill">
                  {settings.showBatteryPercent ? t("popover.cc.on") : t("popover.cc.off")}
                </span>
              </button>
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() => onOpenSystemAction("power-settings")}
              >
                <span>{t("popover.battery.settings")}</span>
              </button>
            </>
          )}

          {kind === "display" && (
            <>
              <div className="gg-popover-header">
                <span className="gg-popover-title">{t("popover.cc.display")}</span>
                <span className="gg-popover-meta">
                  {status.brightnessSupported ? `${brightnessPct}%` : t("popover.display.external")}
                </span>
              </div>

              {status.brightnessSupported ? (
                <MacGlassSlider
                  segmented
                  value={brightnessPct}
                  ariaLabel={t("popover.cc.displayBrightness")}
                  leftIcon={<Sun size={16} />}
                  onChange={(pct) => onBrightnessChange?.(pct)}
                />
              ) : (
                <div className="gg-status-sub">
                  {t("popover.display.unavailable")}
                </div>
              )}

              <div className="gg-popover-divider" />
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() =>
                  onUpdateShellSettings({
                    themePreference: theme === "dark" ? "light" : "dark",
                  })
                }
              >
                <span>{t("popover.cc.darkMode")}</span>
                <span className={`gg-status-pill ${theme === "dark" ? "" : "is-muted"}`.trim()}>
                  {theme === "dark" ? t("popover.cc.on") : t("popover.cc.off")}
                </span>
              </button>
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() => onOpenSystemAction("display-settings")}
              >
                <span>{t("popover.display.settings")}</span>
              </button>
            </>
          )}

          {kind === "bluetooth" && (
            <>
              <div className="gg-popover-header">
                <span className="gg-popover-title">{t("popover.cc.bluetooth")}</span>
                <span
                  className={`gg-status-pill ${
                    status.bluetoothAvailable && status.bluetoothEnabled ? "" : "is-muted"
                  }`.trim()}
                >
                  {!status.bluetoothAvailable
                    ? t("popover.bt.noRadio")
                    : status.bluetoothEnabled
                      ? t("popover.cc.on")
                      : t("popover.cc.off")}
                </span>
              </div>

              {status.bluetoothDevices && status.bluetoothDevices.length > 0 ? (
                <div className="gg-cc-device-list">
                  {status.bluetoothDevices.map((dev) => (
                    <div
                      key={`${dev.address}-${dev.name}`}
                      className={`gg-popover-device ${dev.connected ? "is-selected" : ""}`.trim()}
                    >
                      <span className={`gg-cc-dev-badge ${dev.connected ? "is-active" : ""}`.trim()}>
                        <Bluetooth size={12} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="gg-popover-device-name">{dev.name}</div>
                        <div className="gg-status-sub">
                          {dev.connected ? t("popover.cc.connected") : t("popover.bt.paired")}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="gg-status-sub">
                  {status.bluetoothAvailable
                    ? t("popover.bt.nonePaired")
                    : t("popover.bt.noAdapter")}
                </div>
              )}

              <div className="gg-popover-divider" />
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() => onOpenSystemAction("bluetooth-settings")}
              >
                <span>{t("popover.bt.settings")}</span>
              </button>
            </>
          )}

          {kind === "tray-drawer" && (
            <>
              <div className="gg-tray-drawer-head">
                <div className="gg-popover-title">{t("popover.tray.title")}</div>
                <button
                  type="button"
                  className="gg-tray-drawer-refresh"
                  aria-label={t("popover.tray.refresh")}
                  title={t("popover.tray.refresh")}
                  onClick={() => onRefreshTrayIcons?.()}
                >
                  <RefreshCw size={13} />
                </button>
              </div>
              {visibleDrawerTrayIcons.length === 0 ? (
                <div className="gg-status-sub">{t("popover.tray.empty")}</div>
              ) : (
                <>
                  <div className="gg-tray-drawer-grid" role="toolbar" aria-label={t("popover.tray.title")}>
                    {visibleDrawerTrayIcons.map((icon) => {
                      const titleText = icon.tooltip || icon.appName || t("menubar.aria.trayIcon");
                      const fallbackLetter =
                        (icon.appName || icon.tooltip || "?").trim().charAt(0).toUpperCase() || "?";
                      return (
                        <button
                          key={icon.id}
                          type="button"
                          data-tray-icon-id={icon.id}
                          className="gg-tray-drawer-tile"
                          title={titleText}
                          aria-label={titleText}
                          onMouseEnter={() => setHoveredTrayLabel(titleText)}
                          onMouseLeave={() => setHoveredTrayLabel(null)}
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
                            <img
                              className="gg-tray-drawer-img"
                              src={icon.iconDataUrl}
                              alt=""
                              draggable={false}
                              onLoad={(e) => {
                                const img = e.currentTarget;
                                img.classList.toggle(
                                  "is-hires",
                                  img.naturalWidth >= 24 && img.naturalHeight >= 24
                                );
                              }}
                            />
                          ) : (
                            <span className="gg-mb-tray-fallback">{fallbackLetter}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="gg-tray-drawer-caption">
                    {hoveredTrayLabel ||
                      t("popover.tray.countHint", { count: visibleDrawerTrayIcons.length })}
                  </div>
                </>
              )}
            </>
          )}

          {kind === "overflow" && (
            <div className="gg-overflow-bar" role="toolbar" aria-label={t("popover.overflow.aria")}>
              {overflowItems.length === 0 && visibleOverflowTrayIcons.length === 0 ? (
                <div className="gg-status-sub">{t("popover.overflow.empty")}</div>
              ) : (
                <>
                  {visibleOverflowTrayIcons.map((icon) => {
                    const titleText = icon.tooltip || icon.appName || t("menubar.aria.trayIcon");
                    const fallbackLetter =
                      (icon.appName || icon.tooltip || "?").trim().charAt(0).toUpperCase() || "?";
                    return (
                      <button
                        key={icon.id}
                        type="button"
                        data-tray-icon-id={icon.id}
                        className="gg-overflow-item-btn"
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
                  {overflowItems.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="gg-overflow-item-btn"
                      aria-label={id}
                      onClick={() => onOpenOverflowItem?.(id)}
                    >
                      {renderOverflowIcon(id)}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
          </GlassBackdropCard>
        </div>
      </div>
    </motion.div>
  );
}
