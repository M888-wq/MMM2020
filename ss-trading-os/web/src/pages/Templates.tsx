import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { api, ApiError } from "../lib/api.js";
import { useTemplates } from "../lib/data.js";
import { can } from "../../../shared/permissions.js";
import type { TemplateRecord } from "../../../shared/sync.js";
import { RedFlagNotice } from "../components/crm.js";

export function TemplatesPage() {
  const { t } = useTranslation();
  const { me } = useApp();
  const templates = useTemplates();
  const keys = [...new Set(templates.map((x) => x.key))];
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("whatsapp.templates")}</h1>
      </div>
      <p className="muted">{t("whatsapp.templatesHelp", { name: "{{name}}", sender: "{{sender}}", company: "{{company}}" })}</p>
      {keys.map((k) => (
        <section key={k} className="card stack">
          <h2>{t(`whatsapp.keys.${k}`, { defaultValue: k })}</h2>
          <div className="grid">
            {(["ar", "en"] as const).map((lang) => {
              const tpl = templates.find((x) => x.key === k && x.language === lang);
              return tpl ? <TemplateEditor key={tpl.id} tpl={tpl} editable={can(me?.role, "templates", "update")} /> : null;
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function TemplateEditor({ tpl, editable }: { tpl: TemplateRecord; editable: boolean }) {
  const { t } = useTranslation();
  const { toast, sync } = useApp();
  const [body, setBody] = useState(tpl.body);
  const save = async () => {
    try {
      await api(`/api/templates/${tpl.id}`, { method: "PATCH", body: { body } });
      await sync.sync();
      toast(t("settings.saved"));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("screening.needsConnection"));
    }
  };
  return (
    <div className="field">
      <label htmlFor={`tpl-${tpl.id}`}>{tpl.language === "ar" ? "العربية" : "English"}</label>
      <textarea id={`tpl-${tpl.id}`} className="input" rows={5} dir={tpl.language === "ar" ? "rtl" : "ltr"} lang={tpl.language} value={body} readOnly={!editable} onChange={(e) => setBody(e.target.value)} style={{ paddingBlock: "var(--sp-2)" }} />
      <RedFlagNotice text={body} />
      {editable && body !== tpl.body && (
        <button className="btn btn-sm" onClick={() => void save()}>
          {t("common.save")}
        </button>
      )}
    </div>
  );
}
