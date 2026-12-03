import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useAppearanceStore } from "../design/appearanceStore";
import {
  formatHiddenTrayKeyLabel,
  getTrayIconFilterKey,
  isTrayIconHidden,
  normalizeHiddenTrayIcons,
} from "../menubar/trayFilter";
import { useI18n } from "../shared/i18n";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { TrayIconEntry } from "../shared/ipc/types";
import { PillSwitch } from "./AppearancePane";

export function TrayPane() {
  const store = useAppearanceStore();
  const { t } = useI18n();
  const bridge = useMemo(() => getNativeBridge(), []);
  const [trayIcons, setTrayIcons] = useState<TrayIconEntry[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadTrayIcons = useCallback(async () => {
    try {
      const icons = await bridge.enumerateTrayIcons();
      setTrayIcons(icons);
    } catch {
      // Preserve last list on transient IPC error.
    }
  }, [bridge]);

  useEffect(() => {
    let alive = true;
    let unlistenTray: (() => void) | null = null;

    void bridge
      .enumerateTrayIcons()
      .then((icons) => {
        if (alive) setTrayIcons(icons);
      })
      .catch(() => {});

    void bridge
      .onTrayIconsChanged(() => {
        if (!alive) return;
        void bridge
          .enumerateTrayIcons()
          .then((icons) => {
            if (alive) setTrayIcons(icons);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenTray = fn;
      });

    return () => {
      alive = false;
      if (unlistenTray) unlistenTray();
    };
  }, [bridge]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await bridge.refreshTrayIcons().catch(() => {});
      await loadTrayIcons();
    } finally {
      setRefreshing(false);
    }
  };

  const toggleIconVisibility = (icon: TrayIconEntry, shouldShow: boolean) => {
    const stableKey = getTrayIconFilterKey(icon);
    const idKey = icon.id.trim().toLowerCase();
    const current = normalizeHiddenTrayIcons(store.hiddenTrayIcons);

    if (shouldShow) {
      const next = current.filter((k) => k !== stableKey && k !== idKey);
      void store.persistShellPatch({ hiddenTrayIcons: next });
      return;
    }

    const next = normalizeHiddenTrayIcons([...current, stableKey]);
    void store.persistShellPatch({ hiddenTrayIcons: next });
  };

  const restoreOfflineKey = (key: string) => {
    const target = key.trim().toLowerCase();
    const next = normalizeHiddenTrayIcons(store.hiddenTrayIcons).filter((k) => k !== target);
    void store.persistShellPatch({ hiddenTrayIcons: next });
  };

  const activeKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const icon of trayIcons) {
      set.add(getTrayIconFilterKey(icon));
      const idKey = icon.id.trim().toLowerCase();
      if (idKey) set.add(idKey);
    }
    return set;
  }, [trayIcons]);

  const offlineHiddenKeys = useMemo(
    () => normalizeHiddenTrayIcons(store.hiddenTrayIcons).filter((k) => !activeKeySet.has(k)),
    [activeKeySet, store.hiddenTrayIcons]
  );

  const visibleCount = useMemo(
    () => trayIcons.filter((ic) => !isTrayIconHidden(ic, store.hiddenTrayIcons)).length,
    [store.hiddenTrayIcons, trayIcons]
  );

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">{t("settings.tray.section.general")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.trayIcons.title")}</span>
            <span className="gg-set-row-desc">{t("settings.menubar.trayIcons.desc")}</span>
          </div>
          <PillSwitch
            label={t("settings.menubar.trayIcons.aria")}
            testId="tray-master-switch"
            checked={store.showTrayIcons}
            onChange={(next) => void store.persistShellPatch({ showTrayIcons: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.tray.overview.title")}</span>
            <span className="gg-set-row-desc">
              {trayIcons.length > 0
                ? t("settings.tray.summary.visible", {
                    visible: visibleCount,
                    total: trayIcons.length,
                  })
                : t("settings.tray.summary.none")}
            </span>
          </div>
          <div className="gg-tray-set-actions">
            <button
              type="button"
              className="gg-mac-btn"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              <RefreshCw size={12} strokeWidth={2} />
              <span>{t("settings.tray.actions.refresh")}</span>
            </button>
            <button
              type="button"
              className="gg-mac-btn"
              disabled={store.hiddenTrayIcons.length === 0}
              onClick={() => void store.persistShellPatch({ hiddenTrayIcons: [] })}
            >
              {t("settings.tray.actions.showAll")}
            </button>
          </div>
        </div>
      </div>

      <div className="gg-set-section-label">{t("settings.tray.section.icons")}</div>
      {!store.showTrayIcons && (
        <div className="gg-tray-set-notice" role="status">
          {t("settings.tray.disabledHint")}
        </div>
      )}
      <div className="gg-set-group">
        {trayIcons.length === 0 ? (
          <div className="gg-set-row">
            <span className="gg-set-row-desc">{t("settings.tray.empty")}</span>
          </div>
        ) : (
          trayIcons.map((icon, idx) => {
            const hidden = isTrayIconHidden(icon, store.hiddenTrayIcons);
            const displayName = icon.appName || icon.tooltip || t("menubar.aria.trayIcon");
            const fallbackLetter = displayName.trim().charAt(0).toUpperCase() || "?";
            const tooltipDetail =
              icon.tooltip && icon.tooltip.trim() !== displayName.trim() ? icon.tooltip.trim() : "";
            const stateText = hidden
              ? t("settings.tray.status.hidden")
              : t("settings.tray.status.visible");
            const subtitle = tooltipDetail ? `${tooltipDetail} · ${stateText}` : stateText;

            return (
              <div
                key={icon.id}
                data-tray-key={getTrayIconFilterKey(icon)}
                className={`gg-set-row gg-tray-set-row ${hidden ? "is-hidden" : ""}`.trim()}
              >
                <div className="gg-tray-set-left">
                  <div className="gg-tray-set-icon-box" aria-hidden="true">
                    {icon.iconDataUrl ? (
                      <img
                        className="gg-tray-set-img"
                        src={icon.iconDataUrl}
                        alt=""
                        draggable={false}
                      />
                    ) : (
                      <span className="gg-tray-set-fallback">{fallbackLetter}</span>
                    )}
                  </div>
                  <div className="gg-set-row-copy">
                    <span className="gg-set-row-title">{displayName}</span>
                    <span className="gg-set-row-desc">{subtitle}</span>
                  </div>
                </div>
                <PillSwitch
                  label={t("settings.tray.toggleAria", { name: displayName })}
                  testId={`tray-visibility-switch-${idx}`}
                  checked={!hidden}
                  onChange={(next) => toggleIconVisibility(icon, next)}
                />
              </div>
            );
          })
        )}
      </div>

      {offlineHiddenKeys.length > 0 && (
        <>
          <div className="gg-set-section-label">{t("settings.tray.section.offlineHidden")}</div>
          <div className="gg-set-group">
            {offlineHiddenKeys.map((key, idx) => {
              const info = formatHiddenTrayKeyLabel(key);
              const fallbackLetter = info.title.trim().charAt(0).toUpperCase() || "?";
              const desc = info.subtitle
                ? `${info.subtitle} · ${t("settings.tray.offlineDesc")}`
                : t("settings.tray.offlineDesc");
              return (
                <div key={key} className="gg-set-row gg-tray-set-row is-hidden">
                  <div className="gg-tray-set-left">
                    <div className="gg-tray-set-icon-box" aria-hidden="true">
                      <span className="gg-tray-set-fallback">{fallbackLetter}</span>
                    </div>
                    <div className="gg-set-row-copy">
                      <span className="gg-set-row-title">{info.title}</span>
                      <span className="gg-set-row-desc">{desc}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="gg-mac-btn"
                    data-testid={`tray-offline-show-${idx}`}
                    onClick={() => restoreOfflineKey(key)}
                  >
                    {t("settings.tray.actions.show")}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
