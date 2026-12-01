import { useTranslation } from "react-i18next";
import i18n from "../i18n/index.js";
import { useApp } from "../state/app.js";
import { formatMoney } from "../lib/format.js";
import { Icon } from "../components/Icon.js";

const COLORS = ["--c-bg", "--c-surface", "--c-surface-2", "--c-border", "--c-text", "--c-text-muted", "--c-primary", "--c-warn", "--c-ok", "--c-danger"];

/** Living style guide (SPEC 6.1). Shows each component in the current theme and direction, plus the opposite direction side by side. */
export function DesignPage() {
  const { t } = useTranslation();
  const { prefs, me, updatePrefs } = useApp();

  // Each sample renders in its own language, so the RTL card shows real Arabic text.
  const sample = (dir: "ltr" | "rtl") => {
    const t = i18n.getFixedT(dir === "rtl" ? "ar" : "en");
    return (
    <div dir={dir} lang={dir === "rtl" ? "ar" : "en"} className="card stack" data-testid={`design-${dir}`}>
      <span className="badge badge-muted">
        {t("design.direction")}: {dir.toUpperCase()}
      </span>
      <h3>{t("design.buttons")}</h3>
      <div className="row">
        <button className="btn btn-primary">{t("common.save")}</button>
        <button className="btn">{t("common.cancel")}</button>
        <button className="btn btn-danger">{t("common.delete")}</button>
        <button className="btn btn-ghost">
          <Icon name="plus" /> {t("common.add")}
        </button>
        <button className="btn" disabled>
          {t("common.loading")}
        </button>
      </div>
      <h3>{t("design.badges")}</h3>
      <div className="row">
        <span className="badge badge-ok">{t("provenance.SOURCED")}</span>
        <span className="badge badge-info">{t("provenance.QUOTED")}</span>
        <span className="badge badge-warn">{t("provenance.ASSUMPTION")}</span>
        <span className="badge badge-muted">{t("provenance.ILLUSTRATIVE")}</span>
        <span className="badge badge-warn">{t("common.stale")}</span>
        <span className="badge badge-danger">{t("common.missing")}</span>
        <span className="badge badge-info">{t("common.demo")}</span>
      </div>
      <h3>{t("design.forms")}</h3>
      <div className="field">
        <label htmlFor={`f-${dir}`}>{t("tasks.titleLabel")}</label>
        <input id={`f-${dir}`} className="input" placeholder={t("tasks.titlePlaceholder")} />
        <span className="hint">{t("auth.passwordHint")}</span>
      </div>
      <h3>{t("design.states")}</h3>
      <div className="alert alert-warn">
        <Icon name="alert" />
        <p>{t("errors.offline")}</p>
      </div>
      <div className="alert alert-danger">
        <Icon name="alert" />
        <p>{t("home.agreementMissing")}</p>
      </div>
      <div className="skeleton" style={{ height: 16, width: "60%" }} />
      <p className="empty" style={{ padding: "var(--sp-3)" }}>
        {t("tasks.empty")}
      </p>
    </div>
    );
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("design.title")}</h1>
        <div className="row">
          <button className="btn btn-sm" onClick={() => void updatePrefs({ theme: (me?.theme ?? "dark") === "dark" ? "light" : "dark" })}>
            {t("palette.toggleTheme")}
          </button>
          <button className="btn btn-sm" onClick={() => void updatePrefs({ language: prefs.language === "ar" ? "en" : "ar" })}>
            {t("palette.switchLanguage")}
          </button>
        </div>
      </div>
      <p className="muted">{t("design.intro")}</p>

      <section className="card stack" aria-labelledby="col-h">
        <h2 id="col-h">{t("design.colors")}</h2>
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))" }}>
          {COLORS.map((c) => (
            <div key={c}>
              <div className="swatch" style={{ background: `var(${c})` }} />
              <code className="mono" style={{ fontSize: "var(--fs-xs)" }}>
                {c}
              </code>
            </div>
          ))}
        </div>
      </section>

      <section className="card stack" aria-labelledby="type-h">
        <h2 id="type-h">{t("design.type")}</h2>
        <p style={{ fontFamily: "var(--font-display)", fontSize: "var(--fs-2xl)", margin: 0 }}>SS Trading OS</p>
        <p lang="ar" style={{ fontFamily: "IBM Plex Sans Arabic", fontSize: "var(--fs-xl)", margin: 0 }}>
          نظام إس إس للتجارة
        </p>
        <p>{t("design.sampleNumber")}</p>
        <div className="num" style={{ fontSize: "var(--fs-lg)" }}>
          <div>{formatMoney(1234567, "USD", 2, prefs)}</div>
          <div>{formatMoney(13650000, "SYP", 0, prefs)}</div>
          <div>{formatMoney(895000000, "LBP", 0, prefs)}</div>
        </div>
        <p className="muted" style={{ fontSize: "var(--fs-xs)" }}>
          ILLUSTRATIVE
        </p>
      </section>

      <div className="grid">
        {sample("ltr")}
        {sample("rtl")}
      </div>
    </div>
  );
}
