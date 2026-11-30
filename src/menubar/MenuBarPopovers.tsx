import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  BatteryCharging,
  Bluetooth,
  ChevronLeft,
  ChevronRight,
  Monitor,
  Moon,
  Search,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import { resolveGlassSliderNotch, type ResolvedTheme } from "../design/glass.tokens";
import { MENUBAR_METRICS } from "../design/menubar.tokens";
import { MOTION_SPRINGS, MOTION_TIMINGS, resolveTransition } from "../design/motion.tokens";
import {
  BatteryStatusIcon,
  EthernetStatusIcon,
  VolumeStatusIcon,
  WifiStatusIcon,
} from "../assets/slots/icons";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  DockLaunchTarget,
  DockPinRecord,
  RecentItemEntry,
  ScreenBackdropSnapshot,
  SettingsPaneId,
  ShellSettings,
  SystemActionKind,
  SystemStatusSnapshot,
  TrackedWindow,
} from "../shared/ipc/types";
import { GlassBackdropCard } from "../shared/ui/GlassBackdropCard";
import type { MenuActionDescriptor, TopMenuDefinition } from "./menuTypes";
import { buildSpotlightResults, type SpotlightResultItem } from "./spotlightSearch";

export type StatusPopoverKind =
  | "calendar"
  | "network"
  | "battery"
  | "sound"
  | "control-center"
  | "spotlight";

export interface MenuBarStatusPopoverProps {
  kind: StatusPopoverKind;
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency: boolean;
  reduceMotion: boolean;
  backdrop?: ScreenBackdropSnapshot | null;
  status: SystemStatusSnapshot;
  settings: ShellSettings;
  trackedWindows?: TrackedWindow[];
  recentItems?: RecentItemEntry[];
  menus?: TopMenuDefinition[];
  onVolumeChange: (level: number, muted: boolean) => void;
  onUpdateShellSettings: (patch: Partial<ShellSettings>) => void;
  onOpenSystemAction: (action: SystemActionKind) => void;
  onOpenMenuBarSettings: () => void;
  onOpenSettingsPane?: (pane: SettingsPaneId) => void;
  onExecuteMenuAction?: (action: MenuActionDescriptor) => void;
  onLaunchDockTarget?: (target: DockLaunchTarget) => void;
  onDismiss?: () => void;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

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

function formatRemainingDuration(seconds: number | null): string | null {
  if (seconds === null || seconds <= 0) return null;
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m remaining`;
  return `${mins}m remaining`;
}

export function MenuBarStatusPopover({
  kind,
  slider,
  theme,
  reduceTransparency,
  reduceMotion,
  backdrop = null,
  status,
  settings,
  trackedWindows = [],
  recentItems = [],
  menus = [],
  onVolumeChange,
  onUpdateShellSettings,
  onOpenSystemAction,
  onOpenMenuBarSettings,
  onOpenSettingsPane,
  onExecuteMenuAction,
  onLaunchDockTarget,
  onDismiss,
}: MenuBarStatusPopoverProps) {
  const bridge = useMemo(() => getNativeBridge(), []);
  const now = useMemo(() => new Date(), []);
  const [calMonthOffset, setCalMonthOffset] = useState(0);
  const [spotQuery, setSpotQuery] = useState("");
  const [spotCursor, setSpotCursor] = useState(0);
  const [pinnedApps, setPinnedApps] = useState<DockPinRecord[]>([]);
  const spotInputRef = useRef<HTMLInputElement | null>(null);

  const viewDate = useMemo(
    () => new Date(now.getFullYear(), now.getMonth() + calMonthOffset, 1),
    [calMonthOffset, now]
  );
  const calCells = useMemo(
    () => buildCalendarCells(viewDate.getFullYear(), viewDate.getMonth(), now),
    [now, viewDate]
  );

  // Reset Spotlight query & load pinned Dock apps whenever Spotlight opens
  useEffect(() => {
    if (kind !== "spotlight") return;
    setSpotQuery("");
    setSpotCursor(0);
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

  const spotResults = useMemo(() => {
    if (kind !== "spotlight") return [];
    return buildSpotlightResults({
      query: spotQuery,
      windows: trackedWindows,
      pinnedApps,
      recentItems,
      menus,
      limit: spotQuery.trim() ? 8 : 6,
    });
  }, [kind, menus, pinnedApps, recentItems, spotQuery, trackedWindows]);

  const executeSpotlightItem = (item: SpotlightResultItem) => {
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

  // Native WH_KEYBOARD_LL zero-focus keyboard feed for Spotlight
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
          return;
        }
        if (!ev.ctrl && !ev.alt && !ev.win && ev.charText && ev.charText.length === 1 && ev.charText >= " ") {
          setSpotQuery((q) => q + ev.charText);
          setSpotCursor(0);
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
        ? 316
        : kind === "calendar"
          ? 304
          : kind === "network"
            ? 296
            : kind === "battery"
              ? 284
              : 292;
  const transition = resolveTransition(MOTION_SPRINGS.popoverAppear, reduceMotion);

  const effectiveVolPct = status.volumeMuted ? 0 : Math.round(status.volumeLevel * 100);
  const remainingText = formatRemainingDuration(status.batterySecondsRemaining);
  const glassNotch = resolveGlassSliderNotch(settings.liquidGlass);

  return (
    <motion.div
      className="gg-popover-shell"
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: MOTION_TIMINGS.popover.initialScale, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: MOTION_TIMINGS.popover.exitDurationSec } }}
      transition={transition}
    >
      <GlassBackdropCard
        slider={slider}
        theme={theme}
        reduceTransparency={reduceTransparency}
        kind="popover"
        width={width}
        borderRadius={MENUBAR_METRICS.popoverRadius}
        padding={MENUBAR_METRICS.popoverPadding}
        backdrop={backdrop}
      >
        <div className="gg-status-popover-wrap">
          {kind === "spotlight" && (
            <>
              <div className="gg-spot-input-row">
                <Search size={18} strokeWidth={2} style={{ opacity: 0.72, flexShrink: 0 }} />
                {bridge.isNative ? (
                  <div className="gg-spot-native-display" aria-label="Spotlight Search">
                    {spotQuery ? (
                      <span>{spotQuery}</span>
                    ) : (
                      <span className="gg-spot-placeholder">Spotlight Search</span>
                    )}
                    <span className="gg-spot-caret" aria-hidden="true" />
                  </div>
                ) : (
                  <input
                    ref={spotInputRef}
                    type="text"
                    className="gg-spot-input"
                    placeholder="Spotlight Search"
                    aria-label="Spotlight Search"
                    value={spotQuery}
                    onChange={(e) => {
                      setSpotQuery(e.target.value);
                      setSpotCursor(0);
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

              <div className="gg-popover-divider" />

              <div className="gg-spot-list" role="listbox" aria-label="Spotlight search results">
                {spotResults.length === 0 ? (
                  <div className="gg-spot-empty">No results for “{spotQuery}”</div>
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
                        <span className="gg-spot-sub">{item.subtitle}</span>
                      </div>
                      <span className="gg-spot-cat">{item.category}</span>
                    </button>
                  ))
                )}
              </div>
            </>
          )}

          {kind === "control-center" && (
            <>
              <div className="gg-cc-grid">
                <div className="gg-cc-card">
                  <button
                    type="button"
                    className={`gg-cc-tile ${status.networkKind !== "offline" ? "is-active" : ""}`.trim()}
                    onClick={() => onOpenSystemAction("network-settings")}
                  >
                    <span className="gg-cc-tile-icon">
                      {status.networkKind === "ethernet" ? (
                        <EthernetStatusIcon size={14} />
                      ) : status.networkKind === "wifi" ? (
                        <WifiStatusIcon size={14} />
                      ) : (
                        <WifiOff size={14} />
                      )}
                    </span>
                    <span className="gg-cc-tile-copy">
                      <span className="gg-cc-tile-title">
                        {status.networkKind === "ethernet" ? "Ethernet" : "Wi-Fi"}
                      </span>
                      <span className="gg-cc-tile-sub">
                        {status.networkKind === "offline"
                          ? "Offline"
                          : status.networkName || "Connected"}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gg-cc-tile"
                    onClick={() => onOpenSystemAction("bluetooth-settings")}
                  >
                    <span className="gg-cc-tile-icon">
                      <Bluetooth size={14} />
                    </span>
                    <span className="gg-cc-tile-copy">
                      <span className="gg-cc-tile-title">Bluetooth</span>
                      <span className="gg-cc-tile-sub">Settings</span>
                    </span>
                  </button>
                </div>

                <div className="gg-cc-stack">
                  <button
                    type="button"
                    className={`gg-cc-tile ${theme === "dark" ? "is-active" : ""}`.trim()}
                    onClick={() =>
                      onUpdateShellSettings({
                        themePreference: theme === "dark" ? "light" : "dark",
                      })
                    }
                  >
                    <span className="gg-cc-tile-icon">
                      {theme === "dark" ? <Moon size={14} /> : <Sun size={14} />}
                    </span>
                    <span className="gg-cc-tile-copy">
                      <span className="gg-cc-tile-title">Dark Mode</span>
                      <span className="gg-cc-tile-sub">{theme === "dark" ? "On" : "Off"}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    className="gg-cc-tile"
                    onClick={() => onOpenSystemAction("display-settings")}
                  >
                    <span className="gg-cc-tile-icon">
                      <Monitor size={14} />
                    </span>
                    <span className="gg-cc-tile-copy">
                      <span className="gg-cc-tile-title">Display</span>
                      <span className="gg-cc-tile-sub">Settings</span>
                    </span>
                  </button>
                </div>
              </div>

              <div className="gg-cc-slider-card">
                <div className="gg-popover-header">
                  <span className="gg-cc-tile-title">Sound</span>
                  <span className="gg-popover-meta">{effectiveVolPct}%</span>
                </div>
                <div className="gg-popover-slider-row">
                  <button
                    type="button"
                    aria-label={status.volumeMuted ? "Unmute audio" : "Mute audio"}
                    onClick={() => onVolumeChange(status.volumeLevel, !status.volumeMuted)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "inherit",
                      minWidth: 24,
                      minHeight: 24,
                      padding: 2,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    {status.volumeMuted || effectiveVolPct === 0 ? (
                      <VolumeX size={15} />
                    ) : (
                      <VolumeStatusIcon size={15} level={status.volumeLevel} />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={effectiveVolPct}
                    aria-label="Master output volume"
                    className="gg-apple-range"
                    onChange={(e) => {
                      const nextLevel = Number(e.target.value) / 100;
                      onVolumeChange(nextLevel, nextLevel === 0);
                    }}
                  />
                </div>
              </div>

              <div className="gg-cc-slider-card">
                <div className="gg-popover-header">
                  <span className="gg-cc-tile-title" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <Sparkles size={13} /> Liquid Glass
                  </span>
                  <span className="gg-popover-meta">
                    {glassNotch.charAt(0).toUpperCase() + glassNotch.slice(1)}
                  </span>
                </div>
                <div className="gg-popover-slider-row">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(settings.liquidGlass * 100)}
                    aria-label="Liquid Glass transparency"
                    className="gg-apple-range"
                    onChange={(e) =>
                      onUpdateShellSettings({ liquidGlass: Number(e.target.value) / 100 })
                    }
                  />
                </div>
              </div>

              <div className="gg-popover-divider" />
              <div className="gg-cc-footer">
                <button
                  type="button"
                  className="gg-status-action-btn"
                  onClick={onOpenMenuBarSettings}
                >
                  <span>Menu Bar Settings</span>
                </button>
                <button
                  type="button"
                  className="gg-status-action-btn"
                  onClick={() =>
                    onOpenSettingsPane
                      ? onOpenSettingsPane("appearance")
                      : onOpenSystemAction("system-settings")
                  }
                >
                  <span>System Settings</span>
                </button>
              </div>
            </>
          )}

          {kind === "calendar" && (
            <>
              <div className="gg-cal-header">
                <div>
                  <div className="gg-popover-title">
                    {viewDate.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                  </div>
                  <div className="gg-status-sub">
                    {now.toLocaleDateString("en-US", {
                      weekday: "long",
                      month: "short",
                      day: "numeric",
                    })}
                  </div>
                </div>
                <div className="gg-cal-nav">
                  <button
                    type="button"
                    className="gg-cal-nav-btn"
                    aria-label="Previous month"
                    onClick={() => setCalMonthOffset((o) => o - 1)}
                  >
                    <ChevronLeft size={13} />
                  </button>
                  {calMonthOffset !== 0 && (
                    <button
                      type="button"
                      className="gg-cal-nav-btn"
                      onClick={() => setCalMonthOffset(0)}
                    >
                      Today
                    </button>
                  )}
                  <button
                    type="button"
                    className="gg-cal-nav-btn"
                    aria-label="Next month"
                    onClick={() => setCalMonthOffset((o) => o + 1)}
                  >
                    <ChevronRight size={13} />
                  </button>
                </div>
              </div>

              <div className="gg-cal-grid" role="grid" aria-label="Calendar month view">
                {WEEKDAYS.map((d) => (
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

              <div className="gg-popover-divider" />
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={onOpenMenuBarSettings}
              >
                <span>Clock &amp; Menu Bar Settings...</span>
              </button>
            </>
          )}

          {kind === "network" && (
            <>
              <div className="gg-popover-header">
                <span className="gg-popover-title">
                  {status.networkKind === "ethernet"
                    ? "Ethernet"
                    : status.networkKind === "wifi"
                      ? "Wi-Fi"
                      : "Network"}
                </span>
                <span
                  className={`gg-status-pill ${status.networkKind === "offline" ? "is-muted" : ""}`.trim()}
                >
                  {status.networkKind === "offline" ? "Offline" : "Connected"}
                </span>
              </div>

              <div className="gg-popover-device is-selected">
                {status.networkKind === "ethernet" ? (
                  <EthernetStatusIcon size={16} />
                ) : status.networkKind === "wifi" ? (
                  <WifiStatusIcon size={16} />
                ) : (
                  <WifiOff size={15} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: "12.5px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {status.networkName || (status.networkKind === "ethernet" ? "Wired Ethernet" : "No Active Network")}
                  </div>
                  <div className="gg-status-sub">
                    {status.networkKind === "wifi"
                      ? `Signal ${status.wifiSignal}%`
                      : status.networkKind === "ethernet"
                        ? "Full-duplex wired link"
                        : "Check network cable or Wi-Fi radio"}
                    {status.ipv4 ? ` • ${status.ipv4}` : ""}
                  </div>
                </div>
              </div>

              <div className="gg-popover-divider" />
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() => onOpenSystemAction("network-settings")}
              >
                <span>Network Settings...</span>
              </button>
            </>
          )}

          {kind === "battery" && (
            <>
              <div className="gg-popover-header">
                <span className="gg-popover-title">Battery</span>
                <span className="gg-popover-meta" style={{ fontWeight: 600 }}>
                  {status.hasBattery ? `${status.batteryPercent}%` : "AC Power"}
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
                    />
                  )}
                  <div>
                    <div style={{ fontSize: "12.5px", fontWeight: 550 }}>
                      {status.onAcPower ? "Power Source: Power Adapter" : "Power Source: Battery"}
                    </div>
                    <div className="gg-status-sub">
                      {status.isCharging
                        ? "Charging"
                        : status.onAcPower && status.batteryPercent >= 99
                          ? "Fully Charged"
                          : remainingText ?? "Running cleanly"}
                    </div>
                  </div>
                </div>
              </div>

              <div className="gg-popover-divider" />
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() =>
                  onUpdateShellSettings({ showBatteryPercent: !settings.showBatteryPercent })
                }
              >
                <span>Show Percentage</span>
                <span className="gg-status-pill">
                  {settings.showBatteryPercent ? "On" : "Off"}
                </span>
              </button>
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() => onOpenSystemAction("power-settings")}
              >
                <span>Battery &amp; Power Settings...</span>
              </button>
            </>
          )}

          {kind === "sound" && (
            <>
              <div className="gg-popover-header">
                <span className="gg-popover-title">Sound</span>
                <span className="gg-popover-meta">{effectiveVolPct}%</span>
              </div>

              <div className="gg-popover-slider-row">
                <button
                  type="button"
                  aria-label={status.volumeMuted ? "Unmute audio" : "Mute audio"}
                  onClick={() => onVolumeChange(status.volumeLevel, !status.volumeMuted)}
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "inherit",
                    minWidth: 24,
                    minHeight: 24,
                    padding: 2,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  {status.volumeMuted || effectiveVolPct === 0 ? (
                    <VolumeX size={16} />
                  ) : (
                    <VolumeStatusIcon size={16} level={status.volumeLevel} />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={effectiveVolPct}
                  aria-label="Master output volume"
                  className="gg-apple-range"
                  onChange={(e) => {
                    const nextLevel = Number(e.target.value) / 100;
                    onVolumeChange(nextLevel, nextLevel === 0);
                  }}
                />
              </div>

              <div className="gg-popover-divider" />
              <div className="gg-popover-section-label">Output</div>
              {status.audioDevices.length > 0 ? (
                status.audioDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className={`gg-popover-device ${dev.isDefault ? "is-selected" : ""}`.trim()}
                  >
                    <span
                      className={`gg-popover-device-dot ${dev.isDefault ? "" : "is-off"}`.trim()}
                      aria-hidden="true"
                    />
                    <Volume2 size={13} style={{ opacity: 0.72, flexShrink: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {dev.name}
                    </span>
                  </div>
                ))
              ) : (
                <div className="gg-status-sub">Default System Audio Output</div>
              )}

              <div className="gg-popover-divider" />
              <button
                type="button"
                className="gg-status-action-btn"
                onClick={() => onOpenSystemAction("sound-settings")}
              >
                <span>Sound Settings...</span>
              </button>
            </>
          )}
        </div>
      </GlassBackdropCard>
    </motion.div>
  );
}
