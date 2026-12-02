import { useMemo } from "react";
import { Check } from "lucide-react";
import { useAppearanceStore } from "../design/appearanceStore";
import { formatMenuBarClock } from "../menubar/menuGeometry";
import { LANGUAGE_OPTIONS, useI18n } from "../shared/i18n";

export function LanguagePane() {
  const store = useAppearanceStore();
  const { language, intlLocale, t } = useI18n();

  const sampleNow = useMemo(() => new Date(), [language]);
  const sampleClock = formatMenuBarClock(sampleNow, {
    showDayOfWeek: store.showDayOfWeek,
    showClockDate: store.showClockDate,
    clockUse24h: store.clockUse24h,
    showClockSeconds: store.showClockSeconds,
    showClockAmPm: store.showClockAmPm,
    language,
  });
  const sampleFullDate = sampleNow.toLocaleDateString(intlLocale, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">{t("settings.language.section.interface")}</div>
      <div className="gg-set-group" role="radiogroup" aria-label={t("settings.language.group.aria")}>
        {LANGUAGE_OPTIONS.map((opt) => {
          const selected = language === opt.code;
          const descKey = `settings.language.option.${opt.code}.desc` as const;
          return (
            <button
              key={opt.code}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`language-option-${opt.code}`}
              className={`gg-set-row gg-lang-row ${selected ? "is-selected" : ""}`.trim()}
              onClick={() => void store.persistShellPatch({ language: opt.code })}
            >
              <div className="gg-lang-row-left">
                <span className="gg-lang-code-badge" aria-hidden="true">
                  {opt.badge}
                </span>
                <div className="gg-set-row-copy">
                  <span className="gg-lang-title-line">
                    <span className="gg-set-row-title">{opt.nativeName}</span>
                    {opt.isDefault && (
                      <span className="gg-lang-default-pill">
                        {t("settings.language.defaultBadge")}
                      </span>
                    )}
                  </span>
                  <span className="gg-set-row-desc">{t(descKey)}</span>
                </div>
              </div>
              <span className={`gg-lang-check ${selected ? "is-visible" : ""}`.trim()} aria-hidden="true">
                {selected ? <Check size={16} strokeWidth={2.5} /> : null}
              </span>
            </button>
          );
        })}
      </div>

      <div className="gg-set-section-label">{t("settings.language.section.format")}</div>
      <div className="gg-set-group">
        <div className="gg-set-row-col">
          <div className="gg-lang-preview-grid">
            <div className="gg-lang-preview-item">
              <span className="gg-set-row-desc">{t("settings.language.preview.menubarClock")}</span>
              <span className="gg-lang-preview-value" data-testid="language-preview-clock">
                {sampleClock}
              </span>
            </div>
            <div className="gg-lang-preview-item">
              <span className="gg-set-row-desc">{t("settings.language.preview.calendarDate")}</span>
              <span className="gg-lang-preview-value" data-testid="language-preview-date">
                {sampleFullDate}
              </span>
            </div>
          </div>
          <span className="gg-set-row-desc">{t("settings.language.preview.syncHint")}</span>
        </div>
      </div>
    </div>
  );
}
