import { useEffect, useMemo, useState } from "react";
import { useI18n, type MessageKey } from "../shared/i18n";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { DockPersistedConfig, DockPosition, DockSettingsState } from "../shared/ipc/types";
import { PillSwitch } from "./AppearancePane";

const POSITIONS: Array<{ id: DockPosition; labelKey: MessageKey }> = [
  { id: "left", labelKey: "settings.dock.position.left" },
  { id: "bottom", labelKey: "settings.dock.position.bottom" },
  { id: "right", labelKey: "settings.dock.position.right" },
];

export function DesktopDockPane({
  externalConfig,
  onSaveExternalConfig,
}: {
  externalConfig?: DockPersistedConfig;
  onSaveExternalConfig?: (next: DockPersistedConfig) => void;
}) {
  const bridge = useMemo(() => getNativeBridge(), []);
  const { t } = useI18n();
  const [localConfig, setLocalConfig] = useState<DockPersistedConfig | null>(null);
  const [autostart, setAutostart] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [autostartError, setAutostartError] = useState<string | null>(null);

  const activeConfig = externalConfig ?? localConfig;

  useEffect(() => {
    let alive = true;
    void bridge
      .getShellAutostart()
      .then((enabled) => {
        if (alive) setAutostart(enabled);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (externalConfig) return;
    let alive = true;
    let unlisten: (() => void) | null = null;
    void bridge
      .loadDockConfig()
      .then((cfg) => {
        if (alive) setLocalConfig(cfg);
      })
      .catch(() => {});

    void bridge
      .onDockConfigChanged((cfg) => {
        if (alive) setLocalConfig(cfg);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });

    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [bridge, externalConfig]);

  if (!activeConfig) {
    return (
      <div className="gg-set-pane-stack">
        <div className="gg-set-group">
          <div className="gg-set-row">
            <span className="gg-set-row-desc">{t("settings.dock.loading")}</span>
          </div>
        </div>
      </div>
    );
  }

  const s = activeConfig.settings;
  const updateDockSettings = (patch: Partial<DockSettingsState>) => {
    const nextCfg: DockPersistedConfig = {
      ...activeConfig,
      settings: {
        ...activeConfig.settings,
        ...patch,
      },
    };
    if (onSaveExternalConfig) {
      onSaveExternalConfig(nextCfg);
    } else {
      setLocalConfig(nextCfg);
      void bridge.saveDockConfig(nextCfg);
    }
  };

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">{t("settings.dock.section.startup")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.autostart.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.autostart.desc")}
            </span>
            {autostartError && (
              <span
                className="gg-set-row-desc"
                role="alert"
                style={{ color: "#d93829", marginTop: 2 }}
              >
                {autostartError}
              </span>
            )}
          </div>
          <PillSwitch
            label={t("settings.dock.autostart.title")}
            testId="shell-autostart-switch"
            checked={autostart}
            disabled={autostartBusy}
            onChange={(next) => {
              setAutostartBusy(true);
              setAutostartError(null);
              void bridge
                .setShellAutostart(next)
                .then((saved) => setAutostart(saved))
                .catch((err: unknown) => {
                  const msg =
                    typeof err === "object" && err !== null && "message" in err
                      ? String((err as { message: unknown }).message)
                      : t("settings.dock.autostart.errorFallback");
                  setAutostartError(msg);
                })
                .finally(() => setAutostartBusy(false));
            }}
          />
        </div>
      </div>

      <div className="gg-set-section-label">{t("settings.dock.section.size")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row-col">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span className="gg-set-row-title">{t("settings.dock.size.title")}</span>
            <span className="gg-set-row-desc" style={{ fontWeight: 600 }}>
              {t("settings.dock.size.unit", { px: Math.round(s.iconSize) })}
            </span>
          </div>
          <input
            type="range"
            min={32}
            max={128}
            value={Math.round(s.iconSize)}
            aria-label={t("settings.dock.size.aria")}
            className="gg-apple-range"
            onChange={(e) => updateDockSettings({ iconSize: Number(e.target.value) })}
          />
          <div className="gg-slider-notches">
            <span>{t("settings.dock.size.smaller")}</span>
            <span>{t("settings.dock.size.default")}</span>
            <span>{t("settings.dock.size.larger")}</span>
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.magnification.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.magnification.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.dock.magnification.aria")}
            checked={s.magnificationEnabled}
            onChange={(next) => updateDockSettings({ magnificationEnabled: next })}
          />
        </div>

        <div className="gg-set-row-col" style={{ opacity: s.magnificationEnabled ? 1 : 0.48 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span className="gg-set-row-title">{t("settings.dock.magnifiedSize.title")}</span>
            <span className="gg-set-row-desc" style={{ fontWeight: 600 }}>
              {t("settings.dock.size.unit", { px: Math.round(s.magnifiedSize) })}
            </span>
          </div>
          <input
            type="range"
            min={48}
            max={128}
            disabled={!s.magnificationEnabled}
            value={Math.round(s.magnifiedSize)}
            aria-label={t("settings.dock.magnifiedSize.aria")}
            className="gg-apple-range"
            onChange={(e) => updateDockSettings({ magnifiedSize: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="gg-set-section-label">{t("settings.dock.section.behavior")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.position.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.position.desc")}
            </span>
          </div>
          <div className="gg-segmented" role="radiogroup" aria-label={t("settings.dock.position.aria")}>
            {POSITIONS.map((pos) => (
              <button
                key={pos.id}
                type="button"
                role="radio"
                aria-checked={s.position === pos.id}
                className={`gg-seg-btn ${s.position === pos.id ? "is-active" : ""}`.trim()}
                onClick={() => updateDockSettings({ position: pos.id })}
              >
                {t(pos.labelKey)}
              </button>
            ))}
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.minimize.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.minimize.desc")}
            </span>
          </div>
          <span className="gg-status-pill is-muted">{t("settings.dock.minimize.pill")}</span>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.animateOpening.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.animateOpening.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.dock.animateOpening.title")}
            checked={s.animateOpeningApplications}
            onChange={(next) => updateDockSettings({ animateOpeningApplications: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.autoHide.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.autoHide.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.dock.autoHide.title")}
            checked={s.autoHide}
            onChange={(next) => updateDockSettings({ autoHide: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.indicators.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.indicators.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.dock.indicators.title")}
            checked={s.showIndicators}
            onChange={(next) => updateDockSettings({ showIndicators: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.dock.recent.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.dock.recent.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.dock.recent.title")}
            checked={s.showSuggestedAndRecentApps}
            onChange={(next) => updateDockSettings({ showSuggestedAndRecentApps: next })}
          />
        </div>
      </div>
    </div>
  );
}
