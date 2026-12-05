import { AppleLogoSlot, CustomMenuBarLogo, GgshellAppLogoIcon } from "../assets/slots/icons";
import { useAppearanceStore } from "../design/appearanceStore";
import { useI18n } from "../shared/i18n";
import { PillSwitch } from "./AppearancePane";

export function CustomizationPane() {
  const store = useAppearanceStore();
  const { t } = useI18n();

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">{t("settings.customization.section.topBar")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.customization.menubarBg.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.customization.menubarBg.desc")}
            </span>
          </div>

          <div className="gg-branded-switch-wrap">
            <span
              className={`gg-branded-switch-side ${!store.showMenuBarBackground ? "is-active" : ""}`.trim()}
              data-testid="menubar-bg-apple-logo"
              title={t("settings.customization.menubarBg.appleTitle")}
              aria-hidden="true"
            >
              <AppleLogoSlot size={16} />
            </span>

            <PillSwitch
              label={t("settings.customization.menubarBg.title")}
              testId="customization-menubar-bg-switch"
              checked={store.showMenuBarBackground}
              onChange={(next) => void store.persistShellPatch({ showMenuBarBackground: next })}
            />

            <span
              className={`gg-branded-switch-side ${store.showMenuBarBackground ? "is-active" : ""}`.trim()}
              data-testid="menubar-bg-app-logo"
              title={t("settings.customization.menubarBg.ggshellTitle")}
              aria-hidden="true"
            >
              <GgshellAppLogoIcon size={18} />
            </span>
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.customization.menubarLogo.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.customization.menubarLogo.desc")}
            </span>
          </div>

          <div className="gg-branded-switch-wrap">
            <span
              className={`gg-branded-switch-side ${!store.useCustomMenuBarLogo ? "is-active" : ""}`.trim()}
              data-testid="menubar-logo-apple"
              title={t("settings.customization.menubarLogo.appleTitle")}
              aria-hidden="true"
            >
              <AppleLogoSlot size={16} />
            </span>

            <PillSwitch
              label={t("settings.customization.menubarLogo.title")}
              testId="customization-menubar-logo-switch"
              checked={store.useCustomMenuBarLogo}
              onChange={(next) => void store.persistShellPatch({ useCustomMenuBarLogo: next })}
            />

            <span
              className={`gg-branded-switch-side ${store.useCustomMenuBarLogo ? "is-active" : ""}`.trim()}
              data-testid="menubar-logo-custom"
              title={t("settings.customization.menubarLogo.customTitle")}
              aria-hidden="true"
            >
              <CustomMenuBarLogo size={16} />
            </span>
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.customization.menubarHoverPill.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.customization.menubarHoverPill.desc")}
            </span>
          </div>

          <div className="gg-branded-switch-wrap">
            <span
              className={`gg-branded-switch-side ${!store.showMenuBarHoverPill ? "is-active" : ""}`.trim()}
              data-testid="menubar-hover-pill-apple-logo"
              title={t("settings.customization.menubarHoverPill.appleTitle")}
              aria-hidden="true"
            >
              <AppleLogoSlot size={16} />
            </span>

            <PillSwitch
              label={t("settings.customization.menubarHoverPill.title")}
              testId="customization-menubar-hover-pill-switch"
              checked={store.showMenuBarHoverPill}
              onChange={(next) => void store.persistShellPatch({ showMenuBarHoverPill: next })}
            />

            <span
              className={`gg-branded-switch-side ${store.showMenuBarHoverPill ? "is-active" : ""}`.trim()}
              data-testid="menubar-hover-pill-app-logo"
              title={t("settings.customization.menubarHoverPill.ggshellTitle")}
              aria-hidden="true"
            >
              <GgshellAppLogoIcon size={18} />
            </span>
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.customization.menubarTrayDrawer.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.customization.menubarTrayDrawer.desc")}
            </span>
          </div>

          <div className="gg-branded-switch-wrap">
            <span
              className={`gg-branded-switch-side ${!store.collapseTrayIcons ? "is-active" : ""}`.trim()}
              data-testid="menubar-tray-drawer-apple-logo"
              title={t("settings.customization.menubarTrayDrawer.appleTitle")}
              aria-hidden="true"
            >
              <AppleLogoSlot size={16} />
            </span>

            <PillSwitch
              label={t("settings.customization.menubarTrayDrawer.title")}
              testId="customization-menubar-tray-drawer-switch"
              checked={store.collapseTrayIcons}
              onChange={(next) => void store.persistShellPatch({ collapseTrayIcons: next })}
            />

            <span
              className={`gg-branded-switch-side ${store.collapseTrayIcons ? "is-active" : ""}`.trim()}
              data-testid="menubar-tray-drawer-app-logo"
              title={t("settings.customization.menubarTrayDrawer.ggshellTitle")}
              aria-hidden="true"
            >
              <GgshellAppLogoIcon size={18} />
            </span>
          </div>
        </div>
      </div>

      <div className="gg-set-section-label">{t("settings.customization.section.settingsWindow")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">{t("settings.customization.settingsTheme.title")}</span>
            <span className="gg-set-row-desc">
              {t("settings.customization.settingsTheme.desc")}
            </span>
          </div>

          <div className="gg-branded-switch-wrap">
            <span
              className={`gg-branded-switch-side ${!store.useRedBlackSettingsTheme ? "is-active" : ""}`.trim()}
              data-testid="settings-theme-apple-logo"
              title={t("settings.customization.settingsTheme.appleTitle")}
              aria-hidden="true"
            >
              <AppleLogoSlot size={16} />
            </span>

            <PillSwitch
              label={t("settings.customization.settingsTheme.title")}
              testId="customization-settings-theme-switch"
              checked={store.useRedBlackSettingsTheme}
              onChange={(next) => void store.persistShellPatch({ useRedBlackSettingsTheme: next })}
            />

            <span
              className={`gg-branded-switch-side ${store.useRedBlackSettingsTheme ? "is-active" : ""}`.trim()}
              data-testid="settings-theme-app-logo"
              title={t("settings.customization.settingsTheme.ggshellTitle")}
              aria-hidden="true"
            >
              <GgshellAppLogoIcon size={18} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
