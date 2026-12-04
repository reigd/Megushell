import type { ResolvedTheme } from "../../design/glass.tokens";
import { MENUBAR_METRICS, resolveMenuBarAppearance } from "../../design/menubar.tokens";
import {
  BatteryStatusIcon,
  ControlCenterStatusIcon,
  EthernetStatusIcon,
  MenuBarLogo,
  SpotlightStatusIcon,
  VolumeStatusIcon,
  WifiStatusIcon,
} from "../../assets/slots/icons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";

export type OpenBarSurface = "apple" | "app" | "volume" | null;

export interface GlassMenuBarPreviewProps {
  slider: number;
  theme: ResolvedTheme;
  reduceTransparency?: boolean;
  showBackground?: boolean;
  wallpaperTopLuminance?: number;
  openSurface: OpenBarSurface;
  useEthernetIcon?: boolean;
  useCustomLogo?: boolean;
  showHoverPill?: boolean;
  onToggleSurface: (surface: OpenBarSurface) => void;
}

const APP_MENUS = ["File", "Edit", "View", "Window", "Help"] as const;

export function GlassMenuBarPreview({
  slider,
  theme,
  reduceTransparency = false,
  showBackground = false,
  wallpaperTopLuminance = 0.72,
  openSurface,
  useEthernetIcon = false,
  useCustomLogo = false,
  showHoverPill = false,
  onToggleSurface,
}: GlassMenuBarPreviewProps) {
  const barAppearance = resolveMenuBarAppearance({
    wallpaperTopLuminance,
    showBackground,
    theme,
    liquidGlass: slider,
    reduceTransparency,
  });
  const tone = barAppearance.tone;
  const opaqueOrBg = showBackground || reduceTransparency;

  const barContent = (
    <div
      className={`gg-menubar-inner ${showHoverPill ? "has-hover-pill" : ""}`.trim()}
      style={{
        height: `${MENUBAR_METRICS.height}px`,
        paddingInline: `${MENUBAR_METRICS.paddingX}px`,
        color: tone.textColor,
        textShadow: tone.textShadow === "none" ? "0 0 0 rgba(0, 0, 0, 0)" : tone.textShadow,
        ["--gg-emblem-cutout" as string]: tone.emblemCutoutColor,
        ["--gg-bar-hover" as string]: tone.hoverPillBg,
        ["--gg-bar-active" as string]: tone.activePillBg,
        ["--gg-bar-hover-shadow" as string]: tone.hoverPillShadow,
        ["--gg-bar-active-shadow" as string]: tone.activePillShadow,
        ["--gg-bar-pill-backdrop" as string]: tone.pillBackdropFilter,
        ["--gg-mb-icon-shadow" as string]:
          tone.iconDropShadow === "none"
            ? "drop-shadow(0 0 0 rgba(0, 0, 0, 0))"
            : tone.iconDropShadow,
      }}
    >
      <div className="gg-menubar-left">
        <button
          type="button"
          className={`gg-menubar-item gg-menubar-emblem ${openSurface === "apple" ? "is-open" : ""}`}
          aria-label="GGShell System Menu"
          onClick={() => onToggleSurface(openSurface === "apple" ? null : "apple")}
          onMouseEnter={() => {
            if (openSurface === "app") onToggleSurface("apple");
          }}
        >
          <MenuBarLogo useCustomLogo={useCustomLogo} size={15} />
        </button>

        <button
          type="button"
          className={`gg-menubar-item is-app-title ${openSurface === "app" ? "is-open" : ""}`}
          onClick={() => onToggleSurface(openSurface === "app" ? null : "app")}
          onMouseEnter={() => {
            if (openSurface === "apple") onToggleSurface("app");
          }}
        >
          Safari
        </button>

        {APP_MENUS.map((title) => (
          <button
            key={title}
            type="button"
            className="gg-menubar-item"
            onClick={() => onToggleSurface(openSurface === "app" ? null : "app")}
          >
            {title}
          </button>
        ))}
      </div>

      <div className="gg-menubar-right">
        <button
          type="button"
          className={`gg-menubar-item gg-menubar-status-btn ${openSurface === "volume" ? "is-open" : ""}`}
          aria-label="Volume Control"
          onClick={() => onToggleSurface(openSurface === "volume" ? null : "volume")}
        >
          <VolumeStatusIcon size={15} level={0.72} />
        </button>

        <span className="gg-menubar-status-btn gg-menubar-battery" title="Battery 84%">
          <span className="gg-menubar-battery-pct">84%</span>
          <BatteryStatusIcon size={22} percent={84} />
        </span>

        <span className="gg-menubar-status-btn" title={useEthernetIcon ? "Ethernet Connected" : "Wi-Fi Connected"}>
          {useEthernetIcon ? <EthernetStatusIcon size={16} /> : <WifiStatusIcon size={16} signal={92} />}
        </span>

        <span className="gg-menubar-status-btn" title="Spotlight">
          <SpotlightStatusIcon size={15} />
        </span>

        <span className="gg-menubar-status-btn" title="Control Center">
          <ControlCenterStatusIcon size={16} />
        </span>

        <span className="gg-menubar-clock">
          <span>Sun Nov 15</span>
          <span>2:32 PM</span>
        </span>
      </div>
    </div>
  );

  if (opaqueOrBg) {
    return (
      <div className="gg-menubar-host">
        <LiquidGlassSurface
          slider={slider}
          theme={theme}
          reduceTransparency={reduceTransparency}
          kind="menubar"
          wallpaperLuminance={wallpaperTopLuminance}
          width="100%"
          height={MENUBAR_METRICS.height}
          borderRadius={0}
          padding={0}
          renderer="svg"
          className="gg-menubar-glass"
        >
          {barContent}
        </LiquidGlassSurface>
      </div>
    );
  }

  return (
    <div
      className="gg-menubar-host is-transparent"
      style={{
        backgroundColor: barAppearance.backgroundColor,
        backgroundImage: barAppearance.backgroundImage,
        borderBottom:
          barAppearance.borderBottom === "none"
            ? "1px solid transparent"
            : barAppearance.borderBottom,
        boxShadow: barAppearance.boxShadow,
        backdropFilter: barAppearance.backdropFilter,
        WebkitBackdropFilter: barAppearance.backdropFilter,
      }}
    >
      {barContent}
    </div>
  );
}
