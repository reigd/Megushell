import { AppleLogoSlot, CustomMenuBarLogo, GgshellAppLogoIcon } from "../assets/slots/icons";
import { useAppearanceStore } from "../design/appearanceStore";
import { PillSwitch } from "./AppearancePane";

export function CustomizationPane() {
  const store = useAppearanceStore();

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">Верхняя панель</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Фон верхней панели</span>
            <span className="gg-set-row-desc">
              Выкл. (Apple) — прозрачная панель как в macOS 27 Golden Gate; вкл. (GGShell) — фирменный фон Liquid Glass.
            </span>
          </div>

          <div className="gg-branded-switch-wrap">
            <span
              className={`gg-branded-switch-side ${!store.showMenuBarBackground ? "is-active" : ""}`.trim()}
              data-testid="menubar-bg-apple-logo"
              title="Стиль Apple (macOS 27 Golden Gate — без фона)"
              aria-hidden="true"
            >
              <AppleLogoSlot size={16} />
            </span>

            <PillSwitch
              label="Фон верхней панели"
              testId="customization-menubar-bg-switch"
              checked={store.showMenuBarBackground}
              onChange={(next) => void store.persistShellPatch({ showMenuBarBackground: next })}
            />

            <span
              className={`gg-branded-switch-side ${store.showMenuBarBackground ? "is-active" : ""}`.trim()}
              data-testid="menubar-bg-app-logo"
              title="Стиль GGShell (с фоном верхней панели)"
              aria-hidden="true"
            >
              <GgshellAppLogoIcon size={18} />
            </span>
          </div>
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Логотип верхней панели</span>
            <span className="gg-set-row-desc">
              Выкл. (Apple) — классический логотип Apple; вкл. — минималистичный фирменный значок Golden Gate.
            </span>
          </div>

          <div className="gg-branded-switch-wrap">
            <span
              className={`gg-branded-switch-side ${!store.useCustomMenuBarLogo ? "is-active" : ""}`.trim()}
              data-testid="menubar-logo-apple"
              title="Логотип Apple"
              aria-hidden="true"
            >
              <AppleLogoSlot size={16} />
            </span>

            <PillSwitch
              label="Логотип верхней панели"
              testId="customization-menubar-logo-switch"
              checked={store.useCustomMenuBarLogo}
              onChange={(next) => void store.persistShellPatch({ useCustomMenuBarLogo: next })}
            />

            <span
              className={`gg-branded-switch-side ${store.useCustomMenuBarLogo ? "is-active" : ""}`.trim()}
              data-testid="menubar-logo-custom"
              title="Минималистичный значок Golden Gate"
              aria-hidden="true"
            >
              <CustomMenuBarLogo size={16} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
