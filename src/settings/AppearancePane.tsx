import { WALLPAPER_PRESETS } from "../assets/slots/wallpapers";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { resolveGlassSliderNotch, type ThemePreference } from "../design/glass.tokens";
import { formatShortcutGlyphs, resolveMenuBarAppearance } from "../design/menubar.tokens";
import { getWallpaperLabel, useI18n, type MessageKey } from "../shared/i18n";
import {
  ControlCenterStatusIcon,
  DockSampleIcon,
  MenuBarLogo,
  SpotlightStatusIcon,
  WifiStatusIcon,
} from "../assets/slots/icons";
import { LiquidGlassSurface } from "../shared/ui/LiquidGlassSurface";

export function PillSwitch({
  checked,
  label,
  disabled = false,
  testId,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  testId?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      className={`gg-pill-switch ${checked ? "is-on" : ""}`.trim()}
      onClick={() => onChange(!checked)}
    >
      <span className="gg-pill-switch-thumb" />
    </button>
  );
}

const THEME_MODES: Array<{ id: ThemePreference; labelKey: MessageKey }> = [
  { id: "auto", labelKey: "settings.appearance.mode.auto" },
  { id: "light", labelKey: "settings.appearance.mode.light" },
  { id: "dark", labelKey: "settings.appearance.mode.dark" },
];

export function AppearancePane() {
  const store = useAppearanceStore();
  const { language, t } = useI18n();
  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);
  const activeWallpaper =
    WALLPAPER_PRESETS.find((w) => w.id === store.wallpaperId) ?? WALLPAPER_PRESETS[0]!;
  const barAppearance = resolveMenuBarAppearance({
    wallpaperTopLuminance: activeWallpaper.topLuminance,
    showBackground: store.showMenuBarBackground,
    theme: effectiveTheme,
    liquidGlass: store.liquidGlass,
    reduceTransparency: store.reduceTransparency,
  });
  const barTone = barAppearance.tone;
  const notch = resolveGlassSliderNotch(store.liquidGlass);
  const notchLabel =
    notch === "clear"
      ? t("settings.appearance.glass.notch.clear")
      : notch === "opaque"
        ? t("settings.appearance.glass.notch.opaque")
        : t("settings.appearance.glass.notch.medium");

  const previewBarTransition =
    "background-color var(--gg-theme-duration) var(--gg-theme-ease), color var(--gg-theme-duration) var(--gg-theme-ease), text-shadow var(--gg-theme-duration) var(--gg-theme-ease), border-bottom-color var(--gg-theme-duration) var(--gg-theme-ease), box-shadow var(--gg-theme-duration) var(--gg-theme-ease), backdrop-filter var(--gg-theme-duration) var(--gg-theme-ease)";
  const previewIconFilter =
    barTone.iconDropShadow === "none"
      ? "drop-shadow(0 0 0 rgba(0, 0, 0, 0))"
      : barTone.iconDropShadow;
  const previewIconStyle = {
    filter: previewIconFilter,
    transition: "filter var(--gg-theme-duration) var(--gg-theme-ease)",
  };

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">{t("settings.appearance.section.preview")}</div>
      <div
        className="gg-live-preview-stage"
        style={{
          backgroundImage: `url("${activeWallpaper.dataUrl}")`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        <div
          style={{
            height: 22,
            padding: "0 10px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 11.5,
            fontWeight: 550,
            color: barTone.textColor,
            textShadow: barTone.textShadow === "none" ? "0 0 0 rgba(0, 0, 0, 0)" : barTone.textShadow,
            backgroundColor: barAppearance.backgroundColor,
            backgroundImage: barAppearance.backgroundImage,
            borderBottom:
              barAppearance.borderBottom === "none"
                ? "1px solid transparent"
                : barAppearance.borderBottom,
            boxShadow: barAppearance.boxShadow,
            backdropFilter: barAppearance.backdropFilter,
            WebkitBackdropFilter: barAppearance.backdropFilter,
            transition: previewBarTransition,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <MenuBarLogo
              useCustomLogo={store.useCustomMenuBarLogo}
              size={13}
              style={previewIconStyle}
            />
            <strong>Finder</strong>
            <span>{t("menubar.file.title")}</span>
            <span>{t("menubar.edit.title")}</span>
            <span>{t("menubar.view.title")}</span>
            <span>{t("menubar.go.title")}</span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <WifiStatusIcon size={12} style={previewIconStyle} />
            <SpotlightStatusIcon size={11} style={previewIconStyle} />
            <ControlCenterStatusIcon size={12} style={previewIconStyle} />
            <span>9:41 AM</span>
          </span>
        </div>

        <div className="gg-live-preview-middle">
          <LiquidGlassSurface
            slider={store.liquidGlass}
            theme={effectiveTheme}
            reduceTransparency={store.reduceTransparency}
            kind="menu"
            width={188}
            borderRadius={10}
            padding={5}
          >
            <div className="gg-menu-list" style={{ gap: 1 }}>
              <div className="gg-menu-row is-active" style={{ height: 20, fontSize: 11 }}>
                <span className="gg-menu-label">{t("settings.appearance.preview.menuTitle")}</span>
              </div>
              <div className="gg-menu-row" style={{ height: 20, fontSize: 11 }}>
                <span className="gg-menu-label">{t("settings.appearance.preview.menuCopy")}</span>
                <span className="gg-menu-shortcut" style={{ fontSize: 11 }}>
                  {formatShortcutGlyphs({ win: true, key: "C" })}
                </span>
              </div>
            </div>
          </LiquidGlassSurface>

          <LiquidGlassSurface
            slider={store.liquidGlass}
            theme={effectiveTheme}
            reduceTransparency={store.reduceTransparency}
            kind="dock"
            borderRadius={16}
            padding={5}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {(["finder", "browser", "terminal", "music"] as const).map((k) => (
                <div
                  key={k}
                  className={k === "finder" ? "gg-squircle-icon gg-dock-finder-frame" : "gg-squircle-icon"}
                  style={{ width: 28, height: 28, borderRadius: k === "finder" ? 0 : 7 }}
                >
                  <DockSampleIcon kind={k} size={28} />
                </div>
              ))}
            </div>
          </LiquidGlassSurface>
        </div>

        <div style={{ height: 6 }} />
      </div>

      <div className="gg-set-group">
        <div className="gg-set-row-col">
          <div className="gg-set-row-title">{t("settings.appearance.mode.title")}</div>
          <div
            className="gg-theme-cards"
            role="radiogroup"
            aria-label={t("settings.appearance.mode.aria")}
          >
            {THEME_MODES.map((m) => {
              const selected = store.themePreference === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`gg-theme-card ${selected ? "is-selected" : ""}`.trim()}
                  onClick={() => void store.persistShellPatch({ themePreference: m.id })}
                >
                  <span className={`gg-theme-thumb is-${m.id}`}>
                    <span className="gg-theme-mini-win" />
                  </span>
                  <span>{t(m.labelKey)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="gg-set-row-col">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span className="gg-set-row-title">{t("settings.appearance.glass.title")}</span>
            <span className="gg-set-row-desc" style={{ fontWeight: 600 }}>
              {Math.round(store.liquidGlass * 100)}% ({notchLabel})
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(store.liquidGlass * 100)}
            aria-label={t("settings.appearance.glass.aria")}
            className="gg-apple-range"
            onChange={(e) =>
              void store.persistShellPatch({ liquidGlass: Number(e.target.value) / 100 })
            }
          />
          <div className="gg-slider-notches">
            <span>{t("settings.appearance.glass.notch.clear")}</span>
            <span>{t("settings.appearance.glass.notch.medium")}</span>
            <span>{t("settings.appearance.glass.notch.opaque")}</span>
          </div>
        </div>
      </div>

      <div className="gg-set-section-label">{t("settings.appearance.section.accessibility")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.appearance.reduceTransparency.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.appearance.reduceTransparency.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.appearance.reduceTransparency.title")}
            checked={store.reduceTransparency}
            onChange={(next) => void store.persistShellPatch({ reduceTransparency: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.appearance.reduceMotion.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.appearance.reduceMotion.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.appearance.reduceMotion.title")}
            checked={store.reduceMotion}
            onChange={(next) => void store.persistShellPatch({ reduceMotion: next })}
          />
        </div>

        <div className="gg-set-row-col">
          <div className="gg-set-row-title">{t("settings.appearance.wallpaper.title")}</div>
          <div className="gg-wallpaper-chips">
            {WALLPAPER_PRESETS.map((w) => (
              <button
                key={w.id}
                type="button"
                className={`gg-wall-chip ${store.wallpaperId === w.id ? "is-active" : ""}`.trim()}
                onClick={() => void store.persistShellPatch({ wallpaperId: w.id })}
              >
                {getWallpaperLabel(language, w.id, w.label)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
