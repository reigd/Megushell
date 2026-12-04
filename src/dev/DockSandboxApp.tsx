import { useEffect, useState } from "react";
import { FileText, Sparkles, Monitor, BellRing, Maximize2 } from "lucide-react";
import { WALLPAPER_PRESETS, getWallpaperPreset } from "../assets/slots/wallpapers";
import { GLASS_NOTCH_VALUES, type ThemePreference } from "../design/glass.tokens";
import { computeDockMagnificationArchLift } from "../design/dock.tokens";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { DockBar } from "../dock/DockBar";
import { useDockController } from "../dock/useDockController";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { DockPosition } from "../shared/ipc/types";
import { GlassMenuBarPreview } from "../shared/ui/GlassMenuBarPreview";
import { LiquidGlassSurface } from "../shared/ui/LiquidGlassSurface";

export interface DockSandboxAppProps {
  onSwitchTab: (tab: "m3" | "m2" | "m1" | "m0") => void;
}

export function DockSandboxApp({ onSwitchTab }: DockSandboxAppProps) {
  const bridge = getNativeBridge();
  const dock = useDockController({ monitorIndex: 0 });
  const {
    liquidGlass,
    themePreference,
    systemDarkMode,
    reduceTransparency,
    reduceMotion,
    wallpaperId,
    setLiquidGlass,
    setThemePreference,
    setReduceTransparency,
    setReduceMotion,
    setWallpaperId,
    syncFromSystem,
  } = useAppearanceStore();

  const [nativeOverlayOpen, setNativeOverlayOpen] = useState(false);
  const [nativeAppBarEnabled, setNativeAppBarEnabled] = useState(false);
  const [statusNote, setStatusNote] = useState(
    "Right-click icons for Options / Hold Alt for Force Quit / Drag pinned icons clear to Poof"
  );

  useEffect(() => {
    document.body.className = "";
    void syncFromSystem();
  }, [syncFromSystem]);

  const theme = resolveEffectiveTheme(themePreference, systemDarkMode);
  const wallpaper = getWallpaperPreset(wallpaperId);
  const s = dock.config.settings;

  const toggleNativeDockOverlay = async () => {
    if (!bridge.isNative) {
      setStatusNote("Native Dock overlay runs inside Tauri (`pnpm tauri dev` or `ggshell.exe`).");
      return;
    }
    const next = !nativeOverlayOpen;
    if (next) {
      const mons = await bridge.getMonitors();
      const m = mons.find((x) => x.isPrimary) ?? mons[0];
      if (!m) return;
      const scale = Math.max(1, (m.dpiX || 96) / 96);
      const thick = Math.round((s.iconSize + 24) * scale);
      const peak = s.magnificationEnabled ? Math.max(s.iconSize, s.magnifiedSize) : s.iconSize;
      const archLift = s.magnificationEnabled ? computeDockMagnificationArchLift(peak, s.iconSize) : 0;
      const headroom = Math.round((peak + archLift + 74) * scale);
      const bounds =
        s.position === "bottom"
          ? {
              left: m.left,
              top: m.bottom - (thick + headroom),
              width: m.right - m.left,
              height: thick + headroom,
            }
          : s.position === "left"
            ? {
                left: m.left,
                top: m.top,
                width: thick + headroom,
                height: m.bottom - m.top,
              }
            : {
                left: m.right - (thick + headroom),
                top: m.top,
                width: thick + headroom,
                height: m.bottom - m.top,
              };
      await bridge.ensureDockOverlayWindow(true, bounds);
      setNativeOverlayOpen(true);
      setStatusNote("Live non-activating Win32 Dock overlay opened on primary monitor.");
    } else {
      await bridge.ensureDockOverlayWindow(false, { left: 0, top: 0, width: 0, height: 0 });
      setNativeOverlayOpen(false);
      setStatusNote("Live Win32 Dock overlay hidden.");
    }
  };

  const toggleNativeAppBar = async () => {
    const next = !nativeAppBarEnabled;
    const mons = await bridge.getMonitors();
    const primary = mons.find((x) => x.isPrimary) ?? mons[0];
    const scale = Math.max(1, ((primary?.dpiX ?? 96) || 96) / 96);
    const thickness = Math.round((s.iconSize + 20) * scale);
    await bridge.setDockAppBar(s.position, thickness, primary?.index ?? 0, next);
    setNativeAppBarEnabled(next);
    setStatusNote(
      next
        ? `Reserved ${thickness}px work area along ${s.position} edge via SHAppBarMessage.`
        : "Released Dock AppBar work area."
    );
  };

  return (
    <div className={`gg-sandbox-page ${theme === "dark" ? "gg-theme-dark" : ""}`}>
      <header className="gg-inspector-bar">
        <div className="gg-inspector-top">
          <div className="gg-brand-group">
            <div className="gg-segmented" role="tablist" aria-label="Sandbox Workspace Mode">
              <button
                type="button"
                className="gg-seg-btn"
                aria-selected="false"
                role="tab"
                onClick={() => onSwitchTab("m3")}
              >
                M3 Menu Bar & Settings
              </button>
              <button type="button" className="gg-seg-btn is-selected" aria-selected="true" role="tab">
                M2 Dock (P0)
              </button>
              <button
                type="button"
                className="gg-seg-btn"
                role="tab"
                aria-selected="false"
                onClick={() => onSwitchTab("m1")}
              >
                M1 Design System
              </button>
              <button
                type="button"
                className="gg-seg-btn"
                role="tab"
                aria-selected="false"
                onClick={() => onSwitchTab("m0")}
              >
                M0 Native Spikes
              </button>
            </div>
            <div>
              <h1 className="gg-page-title">GGShell M2 · Dock (P0 Interactive Verification)</h1>
              <p className="gg-page-subtitle">
                Bridge: <strong>{bridge.isNative ? "Tauri Win32 + shellcore" : "Browser Sandbox Mock"}</strong> ·{" "}
                {statusNote}
              </p>
            </div>
          </div>

          <div className="gg-inspector-status-pills">
            {bridge.isNative && (
              <>
                <button
                  type="button"
                  className={`gg-toggle-btn ${nativeOverlayOpen ? "is-selected" : ""}`}
                  onClick={() => void toggleNativeDockOverlay()}
                >
                  <Monitor size={13} /> {nativeOverlayOpen ? "Hide Native Dock" : "Open Native Dock Overlay"}
                </button>
                <button
                  type="button"
                  className={`gg-toggle-btn ${nativeAppBarEnabled ? "is-selected" : ""}`}
                  onClick={() => void toggleNativeAppBar()}
                >
                  AppBar: {nativeAppBarEnabled ? "Reserved" : "Off"}
                </button>
              </>
            )}
            <span className="gg-meta-chip">
              Pinned: {dock.config.pinnedApps.length} · Windows: {dock.windows.length} · Bg:{" "}
              {dock.backgroundProcesses.length}
            </span>
          </div>
        </div>

        <div className="gg-controls-grid">
          <div className="gg-control-card">
            <div className="gg-control-header">
              <span className="gg-control-label">Dock Size & Magnification</span>
              <span className="gg-meta-chip">
                {s.iconSize}px {s.magnificationEnabled ? `-> ${s.magnifiedSize}px` : "(Mag Off)"}
              </span>
            </div>
            <div className="gg-slider-row">
              <span className="gg-slider-cap">16</span>
              <input
                type="range"
                min={16}
                max={128}
                value={s.iconSize}
                aria-label="Dock Size"
                className="gg-apple-range"
                onChange={(e) => {
                  const val = Number(e.target.value);
                  void dock.updateSettings({
                    iconSize: val,
                    magnifiedSize: Math.max(val, s.magnifiedSize),
                  });
                }}
              />
              <span className="gg-slider-cap">128</span>
            </div>
            <div className="gg-control-row-wrap" style={{ marginTop: 8 }}>
              <button
                type="button"
                role="switch"
                aria-checked={s.magnificationEnabled}
                className={`gg-toggle-btn ${s.magnificationEnabled ? "is-selected" : ""}`}
                onClick={() => void dock.updateSettings({ magnificationEnabled: !s.magnificationEnabled })}
              >
                Magnification: {s.magnificationEnabled ? "ON" : "OFF"}
              </button>
              {s.magnificationEnabled && (
                <div className="gg-slider-row" style={{ flex: 1, minWidth: 160 }}>
                  <span className="gg-slider-cap">Mag</span>
                  <input
                    type="range"
                    min={s.iconSize}
                    max={128}
                    value={Math.max(s.iconSize, s.magnifiedSize)}
                    aria-label="Magnified Icon Size"
                    className="gg-apple-range"
                    onChange={(e) => void dock.updateSettings({ magnifiedSize: Number(e.target.value) })}
                  />
                  <span className="gg-slider-cap">{s.magnifiedSize}px</span>
                </div>
              )}
            </div>
          </div>

          <div className="gg-control-card">
            <div className="gg-control-header">
              <span className="gg-control-label">Position & Dock Behavior</span>
            </div>
            <div className="gg-control-row-wrap">
              <div className="gg-segmented" role="group" aria-label="Dock Position">
                {(["bottom", "left", "right"] as const satisfies readonly DockPosition[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    className={`gg-seg-btn ${s.position === pos ? "is-selected" : ""}`}
                    onClick={() => void dock.updateSettings({ position: pos })}
                  >
                    {pos.charAt(0).toUpperCase() + pos.slice(1)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={s.autoHide}
                className={`gg-toggle-btn ${s.autoHide ? "is-selected" : ""}`}
                onClick={() => void dock.updateSettings({ autoHide: !s.autoHide })}
              >
                Auto-hide: {s.autoHide ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={s.animateOpeningApplications}
                className={`gg-toggle-btn ${s.animateOpeningApplications ? "is-selected" : ""}`}
                onClick={() =>
                  void dock.updateSettings({
                    animateOpeningApplications: !s.animateOpeningApplications,
                  })
                }
              >
                Animate launch: {s.animateOpeningApplications ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={s.showIndicators}
                className={`gg-toggle-btn ${s.showIndicators ? "is-selected" : ""}`}
                onClick={() => void dock.updateSettings({ showIndicators: !s.showIndicators })}
              >
                Indicators: {s.showIndicators ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={s.showSuggestedAndRecentApps}
                className={`gg-toggle-btn ${s.showSuggestedAndRecentApps ? "is-selected" : ""}`}
                onClick={() =>
                  void dock.updateSettings({
                    showSuggestedAndRecentApps: !s.showSuggestedAndRecentApps,
                  })
                }
              >
                Recents: {s.showSuggestedAndRecentApps ? "ON" : "OFF"}
              </button>
            </div>
          </div>

          <div className="gg-control-card">
            <div className="gg-control-header">
              <span className="gg-control-label">Glass & Simulation Tools</span>
              <div className="gg-notch-pills">
                {(["clear", "medium", "opaque"] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`gg-notch-btn ${!reduceTransparency && Math.abs(liquidGlass - GLASS_NOTCH_VALUES[n]) < 0.08 ? "is-selected" : ""}`}
                    onClick={() => {
                      setReduceTransparency(false);
                      setLiquidGlass(GLASS_NOTCH_VALUES[n]);
                    }}
                  >
                    {n.charAt(0).toUpperCase() + n.slice(1)}
                  </button>
                ))}
              </div>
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
                className={`gg-toggle-btn ${reduceTransparency ? "is-selected" : ""}`}
                onClick={() => setReduceTransparency(!reduceTransparency)}
              >
                RT: {reduceTransparency ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                className={`gg-toggle-btn ${reduceMotion ? "is-selected" : ""}`}
                onClick={() => setReduceMotion(!reduceMotion)}
              >
                RM: {reduceMotion ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                className={`gg-toggle-btn ${dock.isFullscreenHidden ? "is-selected" : ""}`}
                onClick={() => dock.setSimulatedFullscreen(!dock.isFullscreenHidden, false)}
              >
                <Maximize2 size={12} /> Fullscreen: {dock.isFullscreenHidden ? "Active" : "Off"}
              </button>
              {!bridge.isNative && (
                <button
                  type="button"
                  className={`gg-toggle-btn ${dock.trashHasItems ? "is-selected" : ""}`}
                  onClick={() => dock.setSimulatedTrashFull(!dock.trashHasItems)}
                >
                  Trash: {dock.trashHasItems ? "Full" : "Empty"}
                </button>
              )}
              <select
                aria-label="Wallpaper preset"
                className="gg-select"
                value={wallpaperId}
                onChange={(e) => setWallpaperId(e.target.value)}
              >
                {WALLPAPER_PRESETS.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </header>

      <section className="gg-section-block">
        <div
          className="gg-desktop-stage gg-dock-desktop-stage"
          style={{
            backgroundImage: `url("${wallpaper.dataUrl}")`,
          }}
        >
          <GlassMenuBarPreview
            slider={liquidGlass}
            theme={theme}
            reduceTransparency={reduceTransparency}
            wallpaperTopLuminance={wallpaper.topLuminance}
            showBackground={false}
            openSurface={null}
            onToggleSurface={() => {}}
          />

          <div
            className={`gg-dock-sandbox-cards ${
              s.position === "left"
                ? "gg-dock-sandbox-cards--left"
                : s.position === "right"
                  ? "gg-dock-sandbox-cards--right"
                  : ""
            }`}
          >
            <LiquidGlassSurface
              slider={liquidGlass}
              theme={theme}
              reduceTransparency={reduceTransparency}
              kind="popover"
              width={290}
              borderRadius={16}
              padding="12px 14px"
            >
              <div className="gg-dock-sandbox-widget">
                <div className="gg-dock-sandbox-widget__title">
                  <Sparkles size={14} /> Drag-and-Drop: Pin Apps &amp; Open Files
                </div>
                <p className="gg-dock-sandbox-widget__desc">
                  Drag an app shortcut onto the Dock to pin it without launching, or drop a file on an icon to open.
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <div
                    draggable
                    data-testid="sandbox-drag-app-vscode"
                    className="gg-dock-sample-file"
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData("text/ggshell-app-path", "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\VS Code.lnk");
                      ev.dataTransfer.effectAllowed = "copy";
                    }}
                  >
                    <Sparkles size={14} /> VS Code.lnk
                  </div>
                  <div
                    draggable
                    data-testid="sandbox-drag-app-discord"
                    className="gg-dock-sample-file"
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData("text/ggshell-app-path", "C:\\Program Files\\Discord\\Discord.exe");
                      ev.dataTransfer.effectAllowed = "copy";
                    }}
                  >
                    <Sparkles size={14} /> Discord.exe
                  </div>
                  <div
                    draggable
                    data-testid="sandbox-drag-file-pdf"
                    className="gg-dock-sample-file"
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData("text/ggshell-file", "C:\\Users\\Demo\\Documents\\report-q4.pdf");
                      ev.dataTransfer.effectAllowed = "copy";
                    }}
                  >
                    <FileText size={15} /> report-q4.pdf
                  </div>
                </div>
              </div>
            </LiquidGlassSurface>

            <LiquidGlassSurface
              slider={liquidGlass}
              theme={theme}
              reduceTransparency={reduceTransparency}
              kind="popover"
              width={320}
              borderRadius={16}
              padding="12px 14px"
            >
              <div className="gg-dock-sandbox-widget">
                <div className="gg-dock-sandbox-widget__title">
                  <BellRing size={14} /> Active Windows & Attention Test
                </div>
                <div className="gg-dock-win-pills">
                  {dock.windows.map((w) => (
                    <div key={w.hwnd} className="gg-dock-win-row">
                      <span className="gg-dock-win-row__name">
                        {w.isForeground ? "* " : ""}
                        {w.title}
                        {w.isMinimized ? " (Min)" : ""}
                      </span>
                      <div className="gg-dock-win-row__actions">
                        {!bridge.isNative && (
                          <button
                            type="button"
                            className={`gg-mini-pill-btn ${w.isFlashing ? "is-hot" : ""}`}
                            onClick={() => dock.toggleMockFlash(w.hwnd)}
                          >
                            {w.isFlashing ? "Stop Flash" : "Flash"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="gg-mini-pill-btn"
                          onClick={() => void bridge.closeWindow(w.hwnd).then(() => dock.refreshRuntime())}
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </LiquidGlassSurface>
          </div>

          <DockBar
            embedded
            entries={dock.entries}
            settings={dock.config.settings}
            slider={liquidGlass}
            theme={theme}
            reduceTransparency={reduceTransparency}
            reduceMotion={reduceMotion}
            wallpaperLuminance={wallpaper.bottomLuminance}
            launchingSlotIds={dock.launchingSlotIds}
            flashingSlotIds={dock.flashingSlotIds}
            poofs={dock.poofs}
            isFullscreenHidden={dock.isFullscreenHidden}
            isD3dExclusive={dock.isD3dExclusive}
            activeMenu={dock.activeMenu}
            onDismissMenu={dock.dismissMenu}
            onClickSlot={(item) => void dock.clickSlot(item)}
            onOpenContextMenu={(item, ax, ay) => void dock.openContextMenu(item, ax, ay)}
            onMenuAction={(act) => void dock.handleMenuAction(act)}
            onDropFiles={(item, paths) => void dock.dropFilesOnSlot(item, paths)}
            onReorderPinned={(src, idx) => void dock.reorderPinnedSlot(src, idx)}
            onPinExternalApps={(apps, idx) => void dock.pinExternalApps(apps, idx)}
            onRemovePinned={(item, x, y) => void dock.removePinnedSlot(item, x, y)}
          />
        </div>
      </section>
    </div>
  );
}
