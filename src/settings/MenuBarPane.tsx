import { useAppearanceStore } from "../design/appearanceStore";
import type { MenuBarAutohideMode } from "../design/menubar.tokens";
import { useI18n, type MessageKey } from "../shared/i18n";
import { DEFAULT_STATUS_ITEM_ORDER } from "../shared/ipc/types";
import { PillSwitch } from "./AppearancePane";

const AUTOHIDE_OPTIONS: Array<{ value: MenuBarAutohideMode; labelKey: MessageKey }> = [
  { value: "fullscreen", labelKey: "settings.menubar.autohide.fullscreen" },
  { value: "never", labelKey: "settings.menubar.autohide.never" },
  { value: "desktop", labelKey: "settings.menubar.autohide.desktop" },
  { value: "always", labelKey: "settings.menubar.autohide.always" },
];

export function MenuBarPane() {
  const store = useAppearanceStore();
  const { t } = useI18n();
  const isDefaultOrder =
    store.statusItemOrder.length === DEFAULT_STATUS_ITEM_ORDER.length &&
    store.statusItemOrder.every((id, idx) => id === DEFAULT_STATUS_ITEM_ORDER[idx]);

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">{t("settings.menubar.section.appearance")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.background.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.background.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.background.title")}
            checked={store.showMenuBarBackground}
            onChange={(next) => void store.persistShellPatch({ showMenuBarBackground: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.autohide.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.autohide.desc")}
            </span>
          </div>
          <select
            className="gg-set-select"
            aria-label={t("settings.menubar.autohide.title")}
            value={store.menuBarAutohide}
            onChange={(e) =>
              void store.persistShellPatch({
                menuBarAutohide: e.target.value as MenuBarAutohideMode,
              })
            }
          >
            {AUTOHIDE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="gg-set-section-label">{t("settings.menubar.section.controls")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.wifi.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.wifi.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.wifi.aria")}
            checked={store.showWifi}
            onChange={(next) => void store.persistShellPatch({ showWifi: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.bluetooth.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.bluetooth.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.bluetooth.aria")}
            checked={store.showBluetooth}
            onChange={(next) => void store.persistShellPatch({ showBluetooth: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.battery.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.battery.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.battery.aria")}
            checked={store.showBattery}
            onChange={(next) => void store.persistShellPatch({ showBattery: next })}
          />
        </div>

        <div className="gg-set-row" style={{ opacity: store.showBattery ? 1 : 0.48 }}>
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.batteryPercent.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.batteryPercent.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.batteryPercent.title")}
            disabled={!store.showBattery}
            checked={store.showBatteryPercent}
            onChange={(next) => void store.persistShellPatch({ showBatteryPercent: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.sound.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.sound.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.sound.aria")}
            checked={store.showSound}
            onChange={(next) => void store.persistShellPatch({ showSound: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.display.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.display.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.display.aria")}
            checked={store.showDisplay}
            onChange={(next) => void store.persistShellPatch({ showDisplay: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.inputSource.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.inputSource.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.inputSource.aria")}
            checked={store.showInputSource}
            onChange={(next) => void store.persistShellPatch({ showInputSource: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.trayIcons.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.trayIcons.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.trayIcons.aria")}
            checked={store.showTrayIcons}
            onChange={(next) => void store.persistShellPatch({ showTrayIcons: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.spotlight.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.spotlight.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.spotlight.aria")}
            checked={store.showSpotlight}
            onChange={(next) => void store.persistShellPatch({ showSpotlight: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.controlCenter.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.controlCenter.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.controlCenter.aria")}
            checked={store.showControlCenter}
            onChange={(next) => void store.persistShellPatch({ showControlCenter: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.order.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.order.desc")}
            </span>
          </div>
          <button
            type="button"
            className="gg-mac-btn"
            disabled={isDefaultOrder}
            onClick={() =>
              void store.persistShellPatch({ statusItemOrder: [...DEFAULT_STATUS_ITEM_ORDER] })
            }
          >
            {t("settings.menubar.order.reset")}
          </button>
        </div>
      </div>

      <div className="gg-set-section-label">{t("settings.menubar.section.clock")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.clockDate.title")}</span>
            <span className="gg-set-row-desc">{t("settings.menubar.clockDate.desc")}</span>
          </div>
          <PillSwitch
            label={t("settings.menubar.clockDate.title")}
            checked={store.showClockDate}
            onChange={(next) => void store.persistShellPatch({ showClockDate: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.clockWeekday.title")}</span>
            <span className="gg-set-row-desc">{t("settings.menubar.clockWeekday.desc")}</span>
          </div>
          <PillSwitch
            label={t("settings.menubar.clockWeekday.title")}
            checked={store.showDayOfWeek}
            onChange={(next) => void store.persistShellPatch({ showDayOfWeek: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.clock24h.title")}</span>
            <span className="gg-set-row-desc">{t("settings.menubar.clock24h.desc")}</span>
          </div>
          <PillSwitch
            label={t("settings.menubar.clock24h.title")}
            checked={store.clockUse24h}
            onChange={(next) => void store.persistShellPatch({ clockUse24h: next })}
          />
        </div>

        <div className="gg-set-row" style={{ opacity: store.clockUse24h ? 0.48 : 1 }}>
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.clockAmPm.title")}</span>
            <span className="gg-set-row-desc">{t("settings.menubar.clockAmPm.desc")}</span>
          </div>
          <PillSwitch
            label={t("settings.menubar.clockAmPm.title")}
            disabled={store.clockUse24h}
            checked={store.showClockAmPm}
            onChange={(next) => void store.persistShellPatch({ showClockAmPm: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.clockSeconds.title")}</span>
            <span className="gg-set-row-desc">{t("settings.menubar.clockSeconds.desc")}</span>
          </div>
          <PillSwitch
            label={t("settings.menubar.clockSeconds.title")}
            checked={store.showClockSeconds}
            onChange={(next) => void store.persistShellPatch({ showClockSeconds: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.menubar.clockFlash.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.menubar.clockFlash.desc")}
            </span>
          </div>
          <PillSwitch
            label={t("settings.menubar.clockFlash.title")}
            checked={store.flashClockSeparators}
            onChange={(next) => void store.persistShellPatch({ flashClockSeparators: next })}
          />
        </div>
      </div>
    </div>
  );
}
