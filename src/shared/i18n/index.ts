import { useAppearanceStore } from "../../design/appearanceStore";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "../ipc/types";
import { EN_MESSAGES, type MessageKey } from "./en";
import { RU_MESSAGES } from "./ru";
import { UK_MESSAGES } from "./uk";

export type { MessageKey };

export interface LanguageOption {
  code: AppLanguage;
  badge: string;
  nativeName: string;
  intlLocale: string;
  isDefault: boolean;
}

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  {
    code: "en",
    badge: "EN",
    nativeName: "English",
    intlLocale: "en-US",
    isDefault: true,
  },
  {
    code: "uk",
    badge: "UK",
    nativeName: "Українська",
    intlLocale: "uk-UA",
    isDefault: false,
  },
  {
    code: "ru",
    badge: "RU",
    nativeName: "Русский",
    intlLocale: "ru-RU",
    isDefault: false,
  },
] as const;

const DICTIONARIES: Record<AppLanguage, Record<MessageKey, string>> = {
  en: EN_MESSAGES,
  uk: UK_MESSAGES,
  ru: RU_MESSAGES,
};

const INTL_LOCALES: Record<AppLanguage, string> = {
  en: "en-US",
  uk: "uk-UA",
  ru: "ru-RU",
};

const WEEKDAYS_BY_LANG: Record<
  AppLanguage,
  readonly [string, string, string, string, string, string, string]
> = {
  en: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
  uk: ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"],
  ru: ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"],
};

const WALLPAPER_KEY_MAP: Record<string, MessageKey> = {
  "golden-gate-sunlit": "settings.appearance.wallpaper.goldenGateSunlit",
  "golden-gate-twilight": "settings.appearance.wallpaper.goldenGateTwilight",
  "marin-midnight": "settings.appearance.wallpaper.marinMidnight",
  "coastal-mist-bright": "settings.appearance.wallpaper.coastalMistBright",
};

export function normalizeAppLanguage(value?: unknown): AppLanguage {
  if (value === "uk" || value === "ru" || value === "en") return value;
  return DEFAULT_APP_LANGUAGE;
}

export function getIntlLocale(lang: AppLanguage): string {
  return INTL_LOCALES[normalizeAppLanguage(lang)];
}

export function translate(
  lang: AppLanguage,
  key: MessageKey,
  params?: Record<string, string | number>
): string {
  const safeLang = normalizeAppLanguage(lang);
  const template = DICTIONARIES[safeLang][key] ?? EN_MESSAGES[key];
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    if (Object.prototype.hasOwnProperty.call(params, token)) {
      return String(params[token]);
    }
    return match;
  });
}

function resolveSlavicPluralCategory(count: number): "one" | "few" | "many" {
  const abs = Math.abs(Math.trunc(count));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod10 === 1 && mod100 !== 11) return "one";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
  return "many";
}

export function formatWindowCount(lang: AppLanguage, count: number): string {
  const safeLang = normalizeAppLanguage(lang);
  if (safeLang === "en") {
    return count === 1 ? "1 window" : `${count} windows`;
  }
  const cat = resolveSlavicPluralCategory(count);
  if (safeLang === "uk") {
    if (cat === "one") return `${count} вікно`;
    if (cat === "few") return `${count} вікна`;
    return `${count} вікон`;
  }
  if (cat === "one") return `${count} окно`;
  if (cat === "few") return `${count} окна`;
  return `${count} окон`;
}

export function formatSecondsUnit(lang: AppLanguage, seconds: number): string {
  const safeLang = normalizeAppLanguage(lang);
  if (safeLang === "en") {
    return seconds === 1 ? "second" : "seconds";
  }
  const cat = resolveSlavicPluralCategory(seconds);
  if (safeLang === "uk") {
    if (cat === "one") return "секунду";
    if (cat === "few") return "секунди";
    return "секунд";
  }
  if (cat === "one") return "секунду";
  if (cat === "few") return "секунды";
  return "секунд";
}

export function getCalendarWeekdays(
  lang: AppLanguage
): readonly [string, string, string, string, string, string, string] {
  return WEEKDAYS_BY_LANG[normalizeAppLanguage(lang)];
}

export function getWallpaperLabel(
  lang: AppLanguage,
  presetId: string,
  fallback: string
): string {
  const key = WALLPAPER_KEY_MAP[presetId];
  return key ? translate(lang, key) : fallback;
}

export function useI18n() {
  const rawLang = useAppearanceStore((s) => s.language);
  const language = normalizeAppLanguage(rawLang);
  return {
    language,
    intlLocale: getIntlLocale(language),
    t: (key: MessageKey, params?: Record<string, string | number>) =>
      translate(language, key, params),
  };
}
