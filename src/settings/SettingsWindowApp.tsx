import { useCallback, useEffect, useMemo, useState } from "react";
import { AppWindow, Globe, Layers, LayoutPanelTop, SlidersHorizontal, Sparkles } from "lucide-react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { useI18n, type MessageKey } from "../shared/i18n";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { DockPersistedConfig, SettingsPaneId } from "../shared/ipc/types";
import AnimatedContent from "../shared/ui/AnimatedContent";
import FadeContent from "../shared/ui/FadeContent";
import { MacTrafficLights } from "../shared/ui/MacTrafficLights";
import { AppearancePane } from "./AppearancePane";
import { CustomizationPane } from "./CustomizationPane";
import { DesktopDockPane } from "./DesktopDockPane";
import { LanguagePane } from "./LanguagePane";
import { MenuBarPane } from "./MenuBarPane";
import { TrayPane } from "./TrayPane";

const NAV_ITEMS: Array<{ id: SettingsPaneId; labelKey: MessageKey }> = [
  { id: "appearance", labelKey: "settings.nav.appearance" },
  { id: "dock", labelKey: "settings.nav.dock" },
  { id: "menubar", labelKey: "settings.nav.menubar" },
  { id: "tray", labelKey: "settings.nav.tray" },
  { id: "customization", labelKey: "settings.nav.customization" },
  { id: "language", labelKey: "settings.nav.language" },
];

export interface SettingsShellViewProps {
  pane: SettingsPaneId;
  onPaneChange: (pane: SettingsPaneId) => void;
  showTrafficLights?: boolean;
  externalDockConfig?: DockPersistedConfig;
  onSaveExternalDockConfig?: (next: DockPersistedConfig) => void;
  onClose?: () => void;
  onMinimize?: () => void;
  onDragHeader?: () => void;
}

function SidebarSquircleIcon({ id }: { id: SettingsPaneId }) {
  if (id === "appearance") {
    return (
      <span className="gg-set-squircle is-appearance" aria-hidden="true">
        <Sparkles size={14} strokeWidth={2.1} />
      </span>
    );
  }
  if (id === "dock") {
    return (
      <span className="gg-set-squircle is-dock" aria-hidden="true">
        <AppWindow size={14} strokeWidth={2.1} />
      </span>
    );
  }
  if (id === "menubar") {
    return (
      <span className="gg-set-squircle is-menubar" aria-hidden="true">
        <LayoutPanelTop size={14} strokeWidth={2.1} />
      </span>
    );
  }
  if (id === "tray") {
    return (
      <span className="gg-set-squircle is-tray" aria-hidden="true">
        <Layers size={14} strokeWidth={2.1} />
      </span>
    );
  }
  if (id === "language") {
    return (
      <span className="gg-set-squircle is-language" aria-hidden="true">
        <Globe size={14} strokeWidth={2.1} />
      </span>
    );
  }
  return (
    <span className="gg-set-squircle is-customization" aria-hidden="true">
      <SlidersHorizontal size={14} strokeWidth={2.1} />
    </span>
  );
}

export function SettingsShellView({
  pane,
  onPaneChange,
  showTrafficLights = true,
  externalDockConfig,
  onSaveExternalDockConfig,
  onClose,
  onMinimize,
  onDragHeader,
}: SettingsShellViewProps) {
  const store = useAppearanceStore();
  const { t } = useI18n();
  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);
  const currentTitleKey = NAV_ITEMS.find((i) => i.id === pane)?.labelKey ?? "settings.nav.appearance";
  const currentTitle = t(currentTitleKey);

  const paneContent =
    pane === "appearance" ? (
      <AppearancePane />
    ) : pane === "dock" ? (
      <DesktopDockPane
        externalConfig={externalDockConfig}
        onSaveExternalConfig={onSaveExternalDockConfig}
      />
    ) : pane === "menubar" ? (
      <MenuBarPane />
    ) : pane === "tray" ? (
      <TrayPane />
    ) : pane === "language" ? (
      <LanguagePane />
    ) : (
      <CustomizationPane />
    );

  return (
    <div
      className={`gg-settings-window ${effectiveTheme === "dark" ? "gg-theme-dark" : "gg-theme-light"} ${
        store.useRedBlackSettingsTheme ? "gg-settings-red-black" : ""
      }`.trim()}
      data-settings-theme={store.useRedBlackSettingsTheme ? "red-black" : "classic"}
    >
      <aside className="gg-set-sidebar" aria-label={t("settings.aria.navigation")}>
        {showTrafficLights && (
          <div
            className="gg-set-sidebar-top"
            onMouseDown={(e) => {
              if (e.button === 0 && !(e.target instanceof Element && e.target.closest("button"))) {
                onDragHeader?.();
              }
            }}
          >
            <MacTrafficLights
              closeLabel={t("settings.aria.close")}
              onClose={onClose}
              minimizeLabel={t("settings.aria.minimize")}
              onMinimize={onMinimize}
            />
          </div>
        )}

        <div className="gg-set-brand-card">
          <div className="gg-set-brand-avatar" aria-hidden="true">
            GG
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.2 }}>GGShell</div>
            <div
              style={{
                fontSize: 11,
                color: "var(--gg-text-secondary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {t("settings.brand.subtitle")}
            </div>
          </div>
        </div>

        <nav className="gg-set-nav">
          {NAV_ITEMS.map((item) => {
            const active = pane === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                className={`gg-set-nav-item ${active ? "is-active" : ""}`.trim()}
                onClick={() => onPaneChange(item.id)}
              >
                <SidebarSquircleIcon id={item.id} />
                <span>{t(item.labelKey)}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      <main className="gg-set-main">
        <header
          className="gg-set-header"
          onMouseDown={(e) => {
            if (e.button === 0) onDragHeader?.();
          }}
        >
          <h1>{currentTitle}</h1>
        </header>

        <div className="gg-set-scroll">
          {store.reduceMotion ? (
            <div key={pane}>{paneContent}</div>
          ) : (
            <FadeContent key={`fade-${pane}`} trigger="mount" duration={0.18} effect="fade">
              <AnimatedContent
                key={`anim-${pane}`}
                trigger="mount"
                distance={10}
                duration={0.2}
                ease="power2.out"
              >
                {paneContent}
              </AnimatedContent>
            </FadeContent>
          )}
        </div>
      </main>
    </div>
  );
}

function parseInitialPane(): SettingsPaneId {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("pane");
  if (
    raw === "dock" ||
    raw === "menubar" ||
    raw === "tray" ||
    raw === "customization" ||
    raw === "language" ||
    raw === "appearance"
  ) {
    return raw;
  }
  return "appearance";
}

export function SettingsWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const store = useAppearanceStore();
  const [pane, setPane] = useState<SettingsPaneId>(() => parseInitialPane());

  useEffect(() => {
    document.body.className = "mode-overlay";
    void store.syncFromSystem();

    let alive = true;
    let unlistenSettings: (() => void) | null = null;
    let unlistenPane: (() => void) | null = null;

    void bridge
      .onShellSettingsChanged((next) => {
        if (alive) useAppearanceStore.getState().applyShellSettings(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenSettings = fn;
      });

    void bridge
      .onSettingsPaneChange((nextPane) => {
        if (alive) setPane(nextPane);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenPane = fn;
      });

    return () => {
      alive = false;
      if (unlistenSettings) unlistenSettings();
      if (unlistenPane) unlistenPane();
    };
  }, [bridge]);

  const handleDrag = useCallback(() => {
    if (!bridge.isNative) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().startDragging())
      .catch(() => {});
  }, [bridge.isNative]);

  return (
    <div className="gg-settings-stage" style={{ padding: 6 }}>
      <SettingsShellView
        pane={pane}
        onPaneChange={setPane}
        onClose={() => void bridge.closeAuxWindow("settings")}
        onMinimize={() => void bridge.minimizeAuxWindow("settings")}
        onDragHeader={handleDrag}
      />
    </div>
  );
}
