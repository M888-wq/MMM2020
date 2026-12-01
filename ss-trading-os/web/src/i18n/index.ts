import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import ar from "./ar.json";

export const LANGUAGES = ["ar", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export function dirFor(lang: Language): "rtl" | "ltr" {
  return lang === "ar" ? "rtl" : "ltr";
}

/** Sets lang and dir on <html> so CSS logical properties mirror the whole layout. */
export function applyLanguage(lang: Language): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = dirFor(lang);
  void i18n.changeLanguage(lang);
}

export function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem("sstos.lang");
    if (saved === "ar" || saved === "en") return saved;
  } catch {
    /* storage blocked */
  }
  return navigator.language?.startsWith("ar") ? "ar" : "en";
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: "en",
  fallbackLng: false,
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
