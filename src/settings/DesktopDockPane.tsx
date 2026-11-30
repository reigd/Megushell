import { useEffect, useMemo, useState } from "react";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { DockPersistedConfig, DockPosition, DockSettingsState } from "../shared/ipc/types";
import { PillSwitch } from "./AppearancePane";

const POSITIONS: Array<{ id: DockPosition; label: string }> = [
  { id: "left", label: "Left" },
  { id: "bottom", label: "Bottom" },
  { id: "right", label: "Right" },
];

export function DesktopDockPane({
  externalConfig,
  onSaveExternalConfig,
}: {
  externalConfig?: DockPersistedConfig;
  onSaveExternalConfig?: (next: DockPersistedConfig) => void;
}) {
  const bridge = useMemo(() => getNativeBridge(), []);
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
            <span className="gg-set-row-desc">Loading Dock configuration...</span>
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
      <div className="gg-set-section-label">System Startup</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Запуск вместе с виндовс</span>
            <span className="gg-set-row-desc">
              Автоматически запускать GGShell при входе в Windows.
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
            label="Запуск вместе с виндовс"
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
                      : "Не удалось обновить автозапуск Windows.";
                  setAutostartError(msg);
                })
                .finally(() => setAutostartBusy(false));
            }}
          />
        </div>
      </div>

      <div className="gg-set-section-label">Dock Size &amp; Magnification</div>
      <div className="gg-set-group">
        <div className="gg-set-row-col">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span className="gg-set-row-title">Size</span>
            <span className="gg-set-row-desc" style={{ fontWeight: 600 }}>
              {Math.round(s.iconSize)} px
            </span>
          </div>
          <input
            type="range"
            min={32}
            max={128}
            value={Math.round(s.iconSize)}
            aria-label="Dock icon size"
            className="gg-apple-range"
            onChange={(e) => updateDockSettings({ iconSize: Number(e.target.value) })}
          />
          <div className="gg-slider-notches">
            <span>Smaller (32px)</span>
            <span>Default (64px)</span>
            <span>Larger (128px)</span>
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Magnification</span>
            <span className="gg-set-row-desc">
              Smoothly enlarge Dock icons as the pointer sweeps across them.
            </span>
          </div>
          <PillSwitch
            label="Dock magnification"
            checked={s.magnificationEnabled}
            onChange={(next) => updateDockSettings({ magnificationEnabled: next })}
          />
        </div>

        <div className="gg-set-row-col" style={{ opacity: s.magnificationEnabled ? 1 : 0.48 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span className="gg-set-row-title">Magnified Size</span>
            <span className="gg-set-row-desc" style={{ fontWeight: 600 }}>
              {Math.round(s.magnifiedSize)} px
            </span>
          </div>
          <input
            type="range"
            min={48}
            max={128}
            disabled={!s.magnificationEnabled}
            value={Math.round(s.magnifiedSize)}
            aria-label="Dock magnified icon size"
            className="gg-apple-range"
            onChange={(e) => updateDockSettings({ magnifiedSize: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="gg-set-section-label">Behavior &amp; Placement</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Position on screen</span>
            <span className="gg-set-row-desc">
              Reserve screen edge and anchor the Dock capsule.
            </span>
          </div>
          <div className="gg-segmented" role="radiogroup" aria-label="Dock position on screen">
            {POSITIONS.map((pos) => (
              <button
                key={pos.id}
                type="button"
                role="radio"
                aria-checked={s.position === pos.id}
                className={`gg-seg-btn ${s.position === pos.id ? "is-active" : ""}`.trim()}
                onClick={() => updateDockSettings({ position: pos.id })}
              >
                {pos.label}
              </button>
            ))}
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Minimize windows using</span>
            <span className="gg-set-row-desc">
              Direct hardware scale animation without window distortion.
            </span>
          </div>
          <span className="gg-status-pill is-muted">Scale effect</span>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Animate opening applications</span>
            <span className="gg-set-row-desc">
              Play spring bounce until a newly launched application window opens.
            </span>
          </div>
          <PillSwitch
            label="Animate opening applications"
            checked={s.animateOpeningApplications}
            onChange={(next) => updateDockSettings({ animateOpeningApplications: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Automatically hide and show the Dock</span>
            <span className="gg-set-row-desc">
              Free maximized window work area and slide in when reaching the screen edge.
            </span>
          </div>
          <PillSwitch
            label="Automatically hide and show the Dock"
            checked={s.autoHide}
            onChange={(next) => updateDockSettings({ autoHide: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Show indicators for open applications</span>
            <span className="gg-set-row-desc">
              Display luminous running dots below active or minimized apps.
            </span>
          </div>
          <PillSwitch
            label="Show indicators for open applications"
            checked={s.showIndicators}
            onChange={(next) => updateDockSettings({ showIndicators: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Show suggested and recent apps in Dock</span>
            <span className="gg-set-row-desc">
              Keep recently closed unpinned apps between the two Dock dividers.
            </span>
          </div>
          <PillSwitch
            label="Show suggested and recent apps in Dock"
            checked={s.showSuggestedAndRecentApps}
            onChange={(next) => updateDockSettings({ showSuggestedAndRecentApps: next })}
          />
        </div>
      </div>
    </div>
  );
}
