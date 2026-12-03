import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import i18n from "./i18n/index.js";
import { App } from "./App.js";

// Self hosted fonts, only the Latin and Arabic subsets, so they are cached for offline use.
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-400.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-500.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/nunito/latin-700.css";
import "@fontsource/nunito/latin-800.css";
import "@fontsource/nunito/latin-900.css";
import "@fontsource/tajawal/arabic-700.css";
import "@fontsource/tajawal/arabic-800.css";
import "./styles/tokens.css";
import "./styles/base.css";

// Service worker: new versions wait until the user chooses to reload, so nobody loses a half filled form.
const updateSW = registerSW({
  onNeedRefresh() {
    if (window.confirm(i18n.t("update.available") + " " + i18n.t("update.reload") + "?")) void updateSW(true);
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
