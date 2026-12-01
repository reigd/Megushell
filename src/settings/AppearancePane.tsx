import { WALLPAPER_PRESETS } from "../assets/slots/wallpapers";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { resolveGlassSliderNotch, type ThemePreference } from "../design/glass.tokens";
import { formatShortcutGlyphs, resolveMenuBarAppearance } from "../design/menubar.tokens";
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

const THEME_MODES: Array<{ id: ThemePreference; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

export function AppearancePane() {
  const store = useAppearanceStore();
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

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">Live Desktop Preview</div>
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
            textShadow: barTone.textShadow,
            backgroundColor: barAppearance.backgroundColor,
            backgroundImage: barAppearance.backgroundImage,
            borderBottom: barAppearance.borderBottom,
            boxShadow: barAppearance.boxShadow,
            backdropFilter: barAppearance.backdropFilter,
            WebkitBackdropFilter: barAppearance.backdropFilter,
            transition: "background-color 0.18s ease, color 0.18s ease, border-color 0.18s ease",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <MenuBarLogo
              useCustomLogo={store.useCustomMenuBarLogo}
              size={13}
              style={{ filter: barTone.iconDropShadow }}
            />
            <strong>Finder</strong>
            <span>File</span>
            <span>Edit</span>
            <span>View</span>
            <span>Go</span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <WifiStatusIcon size={12} style={{ filter: barTone.iconDropShadow }} />
            <SpotlightStatusIcon size={11} style={{ filter: barTone.iconDropShadow }} />
            <ControlCenterStatusIcon size={12} style={{ filter: barTone.iconDropShadow }} />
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
                <span className="gg-menu-label">Liquid Glass Preview</span>
              </div>
              <div className="gg-menu-row" style={{ height: 20, fontSize: 11 }}>
                <span className="gg-menu-label">Copy Selection</span>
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
                  className="gg-squircle-icon"
                  style={{ width: 28, height: 28, borderRadius: 7 }}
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
          <div className="gg-set-row-title">Appearance Mode</div>
          <div className="gg-theme-cards" role="radiogroup" aria-label="Appearance mode">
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
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="gg-set-row-col">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span className="gg-set-row-title">Liquid Glass Transparency</span>
            <span className="gg-set-row-desc" style={{ fontWeight: 600 }}>
              {Math.round(store.liquidGlass * 100)}% (
              {(() => {
                const n = resolveGlassSliderNotch(store.liquidGlass);
                return n.charAt(0).toUpperCase() + n.slice(1);
              })()}
              )
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(store.liquidGlass * 100)}
            aria-label="Liquid Glass transparency slider"
            className="gg-apple-range"
            onChange={(e) =>
              void store.persistShellPatch({ liquidGlass: Number(e.target.value) / 100 })
            }
          />
          <div className="gg-slider-notches">
            <span>Clear</span>
            <span>Medium</span>
            <span>Opaque</span>
          </div>
        </div>
      </div>

      <div className="gg-set-section-label">Accessibility &amp; Wallpaper Calibration</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Reduce Transparency</span>
            <span className="gg-set-row-desc">
              Replace translucent Liquid Glass with high-contrast solid surfaces.
            </span>
          </div>
          <PillSwitch
            label="Reduce Transparency"
            checked={store.reduceTransparency}
            onChange={(next) => void store.persistShellPatch({ reduceTransparency: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Reduce Motion</span>
            <span className="gg-set-row-desc">
              Replace spring animations with fast, calm cross-dissolves.
            </span>
          </div>
          <PillSwitch
            label="Reduce Motion"
            checked={store.reduceMotion}
            onChange={(next) => void store.persistShellPatch({ reduceMotion: next })}
          />
        </div>

        <div className="gg-set-row-col">
          <div className="gg-set-row-title">Preview Wallpaper</div>
          <div className="gg-wallpaper-chips">
            {WALLPAPER_PRESETS.map((w) => (
              <button
                key={w.id}
                type="button"
                className={`gg-wall-chip ${store.wallpaperId === w.id ? "is-active" : ""}`.trim()}
                onClick={() => void store.persistShellPatch({ wallpaperId: w.id })}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
