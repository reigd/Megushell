import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import {
  GLASS_NOTCH_VALUES,
  resolveGlassMaterial,
  resolveGlassSliderNotch,
  type ThemePreference,
} from "../design/glass.tokens";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { generateSquirclePath } from "../design/squircle";
import { getWallpaperPreset, WALLPAPER_PRESETS } from "../assets/slots/wallpapers";
import {
  AppleLogoSlot,
  BatteryStatusIcon,
  ControlCenterStatusIcon,
  CustomMenuBarLogo,
  EthernetStatusIcon,
  SpotlightStatusIcon,
  VolumeStatusIcon,
  WifiStatusIcon,
} from "../assets/slots/icons";
import { FONT_SLOT_META } from "../assets/slots/fonts";
import { getNativeBridge } from "../shared/ipc/bridge";
import { GlassDockCapsule, type DockSampleEntry } from "../shared/ui/GlassDockCapsule";
import { GlassMenuBarPreview, type OpenBarSurface } from "../shared/ui/GlassMenuBarPreview";
import { GlassMenuDropdown, type MenuEntry } from "../shared/ui/GlassMenuDropdown";
import { GlassPopoverPreview } from "../shared/ui/GlassPopoverPreview";

const MATRIX_ROWS: readonly {
  id: string;
  label: string;
  slider: number;
  reduceTransparency: boolean;
}[] = [
  { id: "min", label: "Slider Min · Clear (0%)", slider: 0, reduceTransparency: false },
  { id: "mid", label: "Slider Mid · Medium (50%)", slider: 0.5, reduceTransparency: false },
  { id: "max", label: "Slider Max · Opaque (100%)", slider: 1, reduceTransparency: false },
  { id: "rt", label: "Reduce Transparency · Solid", slider: 0.5, reduceTransparency: true },
];

const COMPACT_DOCK_ITEMS: readonly DockSampleEntry[] = [
  { id: "finder", label: "Finder", icon: "finder", fullBleed: true, indicator: "running" },
  { id: "browser", label: "Safari", icon: "browser", fullBleed: true, indicator: "running" },
  { id: "notes", label: "Notes", icon: "notes", fullBleed: true, indicator: "background" },
  { id: "legacy", label: "Mixer", icon: "legacy-win", fullBleed: false, indicator: "none", dividerAfter: true },
  { id: "trash", label: "Trash", icon: "trash", fullBleed: false, indicator: "none" },
];

const COMPACT_MENU_ITEMS: readonly MenuEntry[] = [
  { type: "item", id: "settings", label: "Appearance Settings...", shortcut: { ctrl: true, key: "," } },
  { type: "item", id: "recent", label: "Recent Items", hasSubmenu: true },
  { type: "separator", id: "m-sep-1" },
  { type: "item", id: "redo", label: "Redo", shortcut: { ctrl: true, shift: true, key: "Z" }, disabled: true },
  { type: "item", id: "keep", label: "Keep in Dock", checked: true },
  { type: "separator", id: "m-sep-2" },
  { type: "item", id: "quit", label: "Quit App", shortcut: { alt: true, key: "F4" } },
];

export interface DesignSystemSandboxAppProps {
  onSwitchToM0?: () => void;
  onSwitchToM2?: () => void;
  onSwitchToM3?: () => void;
}

export function DesignSystemSandboxApp({
  onSwitchToM0,
  onSwitchToM2,
  onSwitchToM3,
}: DesignSystemSandboxAppProps) {
  const {
    liquidGlass,
    themePreference,
    systemDarkMode,
    reduceTransparency,
    reduceMotion,
    showMenuBarBackground,
    wallpaperId,
    dockMagnification,
    setLiquidGlass,
    setThemePreference,
    setReduceTransparency,
    setReduceMotion,
    setShowMenuBarBackground,
    setWallpaperId,
    setDockMagnification,
    syncFromSystem,
  } = useAppearanceStore();

  const [openSurface, setOpenSurface] = useState<OpenBarSurface>("app");
  const [showLivePopover, setShowLivePopover] = useState(true);
  const [useEthernetIcon, setUseEthernetIcon] = useState(false);
  const [selectedAction, setSelectedAction] = useState("Ready (hover/click items to verify states)");
  const [nativeWallpaperUrl, setNativeWallpaperUrl] = useState<string | null>(null);

  useEffect(() => {
    document.body.className = "";
    const params = new URLSearchParams(window.location.search);
    const qTheme = params.get("theme");
    const qSlider = params.get("slider");
    const qRt = params.get("rt");

    void syncFromSystem().then(() => {
      if (qTheme === "light" || qTheme === "dark" || qTheme === "auto") {
        setThemePreference(qTheme);
      }
      if (qSlider !== null && !Number.isNaN(Number(qSlider))) {
        setLiquidGlass(Number(qSlider));
      }
      if (qRt === "1" || qRt === "true") {
        setReduceTransparency(true);
      }
    });
  }, [setLiquidGlass, setReduceTransparency, setThemePreference, syncFromSystem]);

  useEffect(() => {
    const win = window as unknown as { __ready?: boolean };
    win.__ready = true;
  }, []);

  const resolvedTheme = resolveEffectiveTheme(themePreference, systemDarkMode);
  const preset = getWallpaperPreset(wallpaperId);
  const activeWallpaperUrl = nativeWallpaperUrl ?? preset.dataUrl;
  const activeNotch = resolveGlassSliderNotch(liquidGlass);
  const stageGlassSummary = resolveGlassMaterial({
    slider: liquidGlass,
    theme: resolvedTheme,
    reduceTransparency,
    kind: "dock",
    wallpaperLuminance: preset.bottomLuminance,
  });

  const bridge = getNativeBridge();

  const handleLoadNativeWallpaper = async () => {
    const res = await bridge.captureBlurredWallpaper(0, 12);
    setNativeWallpaperUrl(res.dataUrl);
  };

  const squircle56Path = generateSquirclePath(56, 56, 13.5);

  return (
    <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>
      <main className={`gg-sandbox-page gg-theme-${resolvedTheme}`}>
        <header className="gg-inspector-bar">
          <div className="gg-inspector-top">
            <div className="gg-brand-group">
              <div className="gg-segmented" role="tablist" aria-label="Sandbox Workspace Mode">
                {onSwitchToM3 && (
                  <button
                    type="button"
                    className="gg-seg-btn"
                    role="tab"
                    aria-selected="false"
                    onClick={onSwitchToM3}
                  >
                    M3 Menu Bar & Settings
                  </button>
                )}
                {onSwitchToM2 && (
                  <button
                    type="button"
                    className="gg-seg-btn"
                    role="tab"
                    aria-selected="false"
                    onClick={onSwitchToM2}
                  >
                    M2 Dock (P0)
                  </button>
                )}
                <button type="button" className="gg-seg-btn is-selected" aria-selected="true" role="tab">
                  M1 Design System
                </button>
                {onSwitchToM0 && (
                  <button
                    type="button"
                    className="gg-seg-btn"
                    role="tab"
                    aria-selected="false"
                    onClick={onSwitchToM0}
                  >
                    M0 Native Spikes
                  </button>
                )}
              </div>
              <div>
                <h1 className="gg-page-title">GGShell M1 · Liquid Glass Calibration</h1>
                <p className="gg-page-subtitle">
                  Status: <strong>BASELINE</strong> (awaiting <code>/reference</code>) · Font:{" "}
                  <code>{FONT_SLOT_META.familyName}</code> · Bridge: {bridge.isNative ? "Native Win32" : "Browser Mock"}
                </p>
              </div>
            </div>

            <div className="gg-inspector-status-pills">
              <span className="gg-meta-chip">
                {reduceTransparency ? "Solid (RT)" : `${Math.round(liquidGlass * 100)}% (${activeNotch})`} · Blur{" "}
                {stageGlassSummary.surfaceProps.blur}px
              </span>
              <span className="gg-meta-chip">{selectedAction}</span>
            </div>
          </div>

          <div className="gg-controls-grid">
            <div className="gg-control-card">
              <div className="gg-control-header">
                <span className="gg-control-label">Global Liquid Glass Slider</span>
                <div className="gg-notch-pills">
                  {(["clear", "medium", "opaque"] as const).map((notch) => (
                    <button
                      key={notch}
                      type="button"
                      className={`gg-notch-btn ${activeNotch === notch && !reduceTransparency ? "is-selected" : ""}`}
                      onClick={() => {
                        setReduceTransparency(false);
                        setLiquidGlass(GLASS_NOTCH_VALUES[notch]);
                      }}
                    >
                      {notch === "clear" ? "Clear" : notch === "medium" ? "Medium" : "Opaque"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="gg-slider-row">
                <span className="gg-slider-cap">Clear</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(liquidGlass * 100)}
                  aria-label="Global Liquid Glass Slider"
                  className="gg-apple-range"
                  onChange={(e) => setLiquidGlass(Number(e.target.value) / 100)}
                />
                <span className="gg-slider-cap">Opaque</span>
              </div>
            </div>

            <div className="gg-control-card">
              <div className="gg-control-header">
                <span className="gg-control-label">Appearance & Accessibility</span>
              </div>
              <div className="gg-control-row-wrap">
                <div className="gg-segmented">
                  {(["auto", "light", "dark"] as const satisfies readonly ThemePreference[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`gg-seg-btn ${themePreference === mode ? "is-selected" : ""}`}
                      onClick={() => setThemePreference(mode)}
                    >
                      {mode === "auto" ? `Auto (${systemDarkMode ? "Dark" : "Light"})` : mode === "light" ? "Light" : "Dark"}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={reduceTransparency}
                  className={`gg-toggle-btn ${reduceTransparency ? "is-selected" : ""}`}
                  onClick={() => setReduceTransparency(!reduceTransparency)}
                >
                  Reduce Transparency: {reduceTransparency ? "ON" : "OFF"}
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={reduceMotion}
                  className={`gg-toggle-btn ${reduceMotion ? "is-selected" : ""}`}
                  onClick={() => setReduceMotion(!reduceMotion)}
                >
                  Reduce Motion: {reduceMotion ? "ON" : "OFF"}
                </button>
              </div>
            </div>

            <div className="gg-control-card">
              <div className="gg-control-header">
                <span className="gg-control-label">Wallpaper & Shell Preview Flags</span>
              </div>
              <div className="gg-control-row-wrap">
                <div className="gg-notch-pills">
                  {WALLPAPER_PRESETS.map((wp) => (
                    <button
                      key={wp.id}
                      type="button"
                      className={`gg-notch-btn ${wallpaperId === wp.id && !nativeWallpaperUrl ? "is-selected" : ""}`}
                      onClick={() => {
                        setNativeWallpaperUrl(null);
                        setWallpaperId(wp.id);
                      }}
                    >
                      {wp.label.replace("Golden Gate ", "")}
                    </button>
                  ))}
                  {bridge.isNative && (
                    <button
                      type="button"
                      className={`gg-notch-btn ${nativeWallpaperUrl ? "is-selected" : ""}`}
                      onClick={handleLoadNativeWallpaper}
                    >
                      Desktop Wallpaper
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={showMenuBarBackground}
                  className={`gg-toggle-btn ${showMenuBarBackground ? "is-selected" : ""}`}
                  onClick={() => setShowMenuBarBackground(!showMenuBarBackground)}
                >
                  Menu Bar Bg
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={dockMagnification}
                  className={`gg-toggle-btn ${dockMagnification ? "is-selected" : ""}`}
                  onClick={() => setDockMagnification(!dockMagnification)}
                >
                  Magnify
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={useEthernetIcon}
                  className={`gg-toggle-btn ${useEthernetIcon ? "is-selected" : ""}`}
                  onClick={() => setUseEthernetIcon(!useEthernetIcon)}
                >
                  Ethernet Icon
                </button>
              </div>
            </div>
          </div>
        </header>

        <section className="gg-section-block" aria-label="Interactive Liquid Glass Desktop Stage">
          <div className="gg-section-head">
            <h2>Live Interactive Stage</h2>
            <div className="gg-stage-quick-toggles">
              <button
                type="button"
                className="gg-small-btn"
                onClick={() => setOpenSurface((cur) => (cur === "app" ? null : "app"))}
              >
                {openSurface === "app" ? "Close Menu" : "Open App Menu"}
              </button>
              <button
                type="button"
                className="gg-small-btn"
                onClick={() => setShowLivePopover((v) => !v)}
              >
                {showLivePopover ? "Hide Popover" : "Show Popover"}
              </button>
            </div>
          </div>

          <div
            className={`gg-stage-canvas gg-theme-${resolvedTheme}`}
            style={{ backgroundImage: `url("${activeWallpaperUrl}")` }}
          >
            <GlassMenuBarPreview
              slider={liquidGlass}
              theme={resolvedTheme}
              reduceTransparency={reduceTransparency}
              showBackground={showMenuBarBackground}
              wallpaperTopLuminance={preset.topLuminance}
              openSurface={openSurface}
              useEthernetIcon={useEthernetIcon}
              onToggleSurface={(surf) => {
                if (surf === "volume") {
                  setShowLivePopover((v) => !v);
                  setOpenSurface(null);
                } else {
                  setOpenSurface(surf);
                }
              }}
            />

            <div className="gg-stage-overlays">
              <div className="gg-stage-menu-anchor">
                <AnimatePresence>
                  {(openSurface === "app" || openSurface === "apple") && (
                    <GlassMenuDropdown
                      key="live-menu"
                      slider={liquidGlass}
                      theme={resolvedTheme}
                      reduceTransparency={reduceTransparency}
                      reduceMotion={reduceMotion}
                      wallpaperLuminance={preset.topLuminance}
                      onSelect={(id) => {
                        setSelectedAction(`Menu item: ${id}`);
                        setOpenSurface(null);
                      }}
                    />
                  )}
                </AnimatePresence>
              </div>

              <div className="gg-stage-popover-anchor">
                <AnimatePresence>
                  {showLivePopover && (
                    <GlassPopoverPreview
                      key="live-popover"
                      slider={liquidGlass}
                      theme={resolvedTheme}
                      reduceTransparency={reduceTransparency}
                      reduceMotion={reduceMotion}
                      wallpaperLuminance={preset.topLuminance}
                    />
                  )}
                </AnimatePresence>
              </div>
            </div>

            <div className="gg-stage-dock-floor">
              <GlassDockCapsule
                slider={liquidGlass}
                theme={resolvedTheme}
                reduceTransparency={reduceTransparency}
                reduceMotion={reduceMotion}
                wallpaperLuminance={preset.bottomLuminance}
                iconSize={52}
                magnification={dockMagnification}
                onActivateItem={(item) => setSelectedAction(`Dock clicked: ${item.label}`)}
              />
            </div>
          </div>
        </section>

        <section className="gg-section-block" aria-label="Slider Min Mid Max Light and Dark Comparison Matrix">
          <div className="gg-section-head">
            <h2>M1 Gate Matrix — Dock Capsule, Menu & Popover across Slider Min / Mid / Max × Light / Dark</h2>
            <span className="gg-section-caption">
              Left column rendered on Light backdrop ({WALLPAPER_PRESETS[0]!.label}); right column on Dark backdrop (
              {WALLPAPER_PRESETS[1]!.label})
            </span>
          </div>

          <div className="gg-matrix-grid">
            {MATRIX_ROWS.map((row) =>
              (["light", "dark"] as const).map((theme) => {
                const bg = theme === "light" ? WALLPAPER_PRESETS[0]! : WALLPAPER_PRESETS[1]!;
                return (
                  <article
                    key={`${row.id}-${theme}`}
                    className={`gg-matrix-cell gg-theme-${theme}`}
                    style={{ backgroundImage: `url("${bg.dataUrl}")` }}
                  >
                    <header className="gg-matrix-cell-head">
                      <span className="gg-matrix-badge">
                        {theme === "light" ? "Light" : "Dark"} · {row.label}
                      </span>
                      <span className="gg-matrix-spec">
                        {row.reduceTransparency
                          ? "RT=ON · Solid"
                          : `slider=${row.slider.toFixed(1)} · blur=${
                              resolveGlassMaterial({
                                slider: row.slider,
                                theme,
                                reduceTransparency: false,
                                kind: "dock",
                              }).surfaceProps.blur
                            }px`}
                      </span>
                    </header>

                    <div className="gg-matrix-surfaces">
                      <div className="gg-matrix-top-row">
                        <GlassMenuDropdown
                          slider={row.slider}
                          theme={theme}
                          reduceTransparency={row.reduceTransparency}
                          reduceMotion={true}
                          wallpaperLuminance={bg.topLuminance}
                          items={COMPACT_MENU_ITEMS}
                          width={228}
                          highlightedId="settings"
                        />
                        <GlassPopoverPreview
                          slider={row.slider}
                          theme={theme}
                          reduceTransparency={row.reduceTransparency}
                          reduceMotion={true}
                          wallpaperLuminance={bg.topLuminance}
                          width={220}
                        />
                      </div>

                      <div className="gg-matrix-dock-row">
                        <GlassDockCapsule
                          slider={row.slider}
                          theme={theme}
                          reduceTransparency={row.reduceTransparency}
                          reduceMotion={true}
                          wallpaperLuminance={bg.bottomLuminance}
                          iconSize={42}
                          entries={COMPACT_DOCK_ITEMS}
                          interactive={false}
                        />
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>

        <section className="gg-section-block gg-audit-strip" aria-label="Typography Squircles Assets and Reference Comparison">
          <div className="gg-audit-grid">
            <div className="gg-audit-card">
              <h3>Typography & Metrics ({FONT_SLOT_META.familyName})</h3>
              <p className="gg-type-sample-display">macOS 27 Golden Gate</p>
              <p className="gg-type-sample-ui">
                Safari · File · Edit · View · Window · Help · Sun Nov 15 2:32 PM
              </p>
              <p className="gg-type-sample-meta">
                Font slot: <code>{FONT_SLOT_META.id}</code> ({FONT_SLOT_META.license}, offline bundled). Tracking{" "}
                <code>-0.014em</code>, tabular numerals.
              </p>
            </div>

            <div className="gg-audit-card">
              <h3>Continuous-Corner Squircle & Normalization Plate</h3>
              <div className="gg-squircle-demo-row">
                <div className="gg-squircle-sample">
                  <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
                    <path d={squircle56Path} fill="var(--gg-accent)" fillOpacity="0.88" />
                  </svg>
                  <span>Superellipse n=4.5</span>
                </div>
                <div className="gg-squircle-sample">
                  <div className="gg-plain-radius-box" />
                  <span>Plain CSS radius</span>
                </div>
              </div>
            </div>

            <div className="gg-audit-card">
              <h3>Replaceable Asset Slots (src/assets/slots/)</h3>
              <div className="gg-icon-slot-row">
                <span className="gg-icon-slot-pill" title="Apple logo slot (default)">
                  <AppleLogoSlot size={16} />
                </span>
                <span className="gg-icon-slot-pill" title="Golden Gate custom emblem slot">
                  <CustomMenuBarLogo size={16} />
                </span>
                <span className="gg-icon-slot-pill" title="Wi-Fi status">
                  <WifiStatusIcon size={16} />
                </span>
                <span className="gg-icon-slot-pill" title="Ethernet status">
                  <EthernetStatusIcon size={16} />
                </span>
                <span className="gg-icon-slot-pill" title="Volume status">
                  <VolumeStatusIcon size={16} level={0.75} />
                </span>
                <span className="gg-icon-slot-pill" title="Battery status">
                  <BatteryStatusIcon size={22} percent={84} />
                </span>
                <span className="gg-icon-slot-pill" title="Control Center">
                  <ControlCenterStatusIcon size={16} />
                </span>
                <span className="gg-icon-slot-pill" title="Spotlight">
                  <SpotlightStatusIcon size={15} />
                </span>
              </div>
              <p className="gg-type-sample-meta">
                No Apple files included. Drop custom emblem SVG or fonts into <code>src/assets/slots/</code> anytime.
              </p>
            </div>

            <div className="gg-audit-card">
              <h3>/reference Fidelity Status</h3>
              <p className="gg-type-sample-meta">
                <code>/reference</code> contains only <code>README.md</code> (0 captures provided). Measured token values
                are logged as <strong>BASELINE</strong> in <code>docs/fidelity.md</code> and calibrated via{" "}
                <code>src/design/*.tokens.ts</code> once screenshots arrive.
              </p>
            </div>
          </div>
        </section>
      </main>
    </MotionConfig>
  );
}
