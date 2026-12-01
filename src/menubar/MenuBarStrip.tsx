import { type CSSProperties } from "react";
import type { ResolvedTheme } from "../design/glass.tokens";
import { resolveMenuBarAppearance } from "../design/menubar.tokens";
import {
  BatteryStatusIcon,
  ControlCenterStatusIcon,
  EthernetStatusIcon,
  MenuBarLogo,
  SpotlightStatusIcon,
  VolumeStatusIcon,
  WifiStatusIcon,
} from "../assets/slots/icons";
import type { ShellSettings, SystemStatusSnapshot } from "../shared/ipc/types";
import { formatMenuBarClockParts } from "./menuGeometry";
import type { TopMenuDefinition, TopMenuKey } from "./menuTypes";

export type BarTriggerKey =
  | TopMenuKey
  | "calendar"
  | "network"
  | "battery"
  | "sound"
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
  onTriggerClick: (key: BarTriggerKey, buttonEl: HTMLButtonElement) => void;
  onTriggerHover: (key: BarTriggerKey, buttonEl: HTMLButtonElement) => void;
  onShowDesktop?: () => void;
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
}: MenuBarStripProps) {
  const appearance = resolveMenuBarAppearance({
    wallpaperTopLuminance,
    showBackground: settings.showMenuBarBackground,
    theme,
    liquidGlass: settings.liquidGlass,
    reduceTransparency: settings.reduceTransparency,
  });
  const { tone } = appearance;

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

  const showBattery = settings.showBattery && (status.hasBattery || forceShowBatteryInPreview);
  const effectiveVolume = status.volumeMuted ? 0 : status.volumeLevel;
  const clockParts = formatMenuBarClockParts(now, {
    showDayOfWeek: settings.showDayOfWeek,
    showClockDate: settings.showClockDate,
    clockUse24h: settings.clockUse24h,
    showClockSeconds: settings.showClockSeconds,
  });

  return (
    <div
      className={`gg-mb-strip ${themeClass} ${surfaceClass} ${hiddenByAutohide ? "is-autohidden" : ""}`.trim()}
      style={stripStyle}
      role="menubar"
      aria-label="GGShell menu bar"
    >
      <div className="gg-mb-left">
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
        {settings.showSound && (
          <button
            type="button"
            data-trigger-key="sound"
            className={`gg-mb-btn is-status ${activeTrigger === "sound" ? "is-open" : ""}`.trim()}
            aria-label="Sound"
            aria-expanded={activeTrigger === "sound"}
            onMouseDown={(e) => {
              e.preventDefault();
              onTriggerClick("sound", e.currentTarget);
            }}
            onMouseEnter={(e) => {
              if (activeTrigger !== null && activeTrigger !== "sound") {
                onTriggerHover("sound", e.currentTarget);
              }
            }}
          >
            <VolumeStatusIcon size={15} level={effectiveVolume} />
          </button>
        )}

        {settings.showWifi && (
          <button
            type="button"
            data-trigger-key="network"
            className={`gg-mb-btn is-status ${activeTrigger === "network" ? "is-open" : ""}`.trim()}
            aria-label={status.networkKind === "ethernet" ? "Ethernet" : "Wi-Fi"}
            aria-expanded={activeTrigger === "network"}
            onMouseDown={(e) => {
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
                style={{ opacity: status.networkKind === "offline" ? 0.42 : 1 }}
              />
            )}
          </button>
        )}

        {showBattery && (
          <button
            type="button"
            data-trigger-key="battery"
            className={`gg-mb-btn is-status ${activeTrigger === "battery" ? "is-open" : ""}`.trim()}
            aria-label="Battery"
            aria-expanded={activeTrigger === "battery"}
            onMouseDown={(e) => {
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
            />
          </button>
        )}

        {(settings.showSpotlight ?? true) && (
          <button
            type="button"
            data-trigger-key="spotlight"
            className={`gg-mb-btn is-status ${activeTrigger === "spotlight" ? "is-open" : ""}`.trim()}
            aria-label="Spotlight"
            aria-expanded={activeTrigger === "spotlight"}
            onMouseDown={(e) => {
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
        )}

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
            <span className="gg-mb-clock-time">{clockParts.timePart}</span>
          </span>
        </button>
      </div>
    </div>
  );
}
