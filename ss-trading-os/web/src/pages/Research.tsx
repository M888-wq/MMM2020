import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp } from "../state/app.js";
import { api, ApiError, OfflineError } from "../lib/api.js";

interface PreviewLead {
  index: number;
  name: string;
  leadType: string | null;
  area: string | null;
  contact: string | null;
  evidenceUrl: string | null;
  confidence: string | null;
  suggested: "supplier" | "prospect";
  duplicates: { kind: "party" | "lead"; id: string; name: string; reason: string }[];
}

type Action = "convert" | "keep" | "reject";

/** Research Inbox (brief 8.20): paste or upload the daily lead table, check duplicates, convert accepted rows. */
export function ResearchPage() {
  const { t } = useTranslation();
  const { toast, sync } = useApp();
  const [md, setMd] = useState("");
  const [leads, setLeads] = useState<PreviewLead[] | null>(null);
  const [actions, setActions] = useState<Record<number, Action>>({});
  const [types, setTypes] = useState<Record<number, "supplier" | "prospect">>({});
  const [result, setResult] = useState<{ created: { partyId: string; name: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const preview = async () => {
    setError(null);
    setResult(null);
    try {
      const r = await api<{ leads: PreviewLead[] }>("/api/research/preview", { method: "POST", body: { markdown: md } });
      setLeads(r.leads);
      setActions(Object.fromEntries(r.leads.map((l) => [l.index, l.duplicates.length ? "reject" : "convert"])));
      setTypes(Object.fromEntries(r.leads.map((l) => [l.index, l.suggested])));
    } catch (e) {
      setError(e instanceof OfflineError ? t("research.needsConnection") : e instanceof ApiError ? e.message : t("errors.generic"));
    }
  };

  const importAll = async () => {
    if (!leads) return;
    try {
      const r = await api<{ created: { partyId: string; name: string }[] }>("/api/research/import", {
        method: "POST",
        body: { markdown: md, decisions: leads.map((l) => ({ index: l.index, action: actions[l.index] ?? "keep", type: types[l.index] })) },
      });
      setResult(r);
      setLeads(null);
      setMd("");
      await sync.sync();
      toast(t("research.imported", { count: r.created.length }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errors.generic"));
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("research.title")}</h1>
      </div>
      <section className="card stack">
        <p className="muted">{t("research.help")}</p>
        <textarea className="input mono" rows={8} value={md} onChange={(e) => setMd(e.target.value)} placeholder="| Name | Type | Area | ..." aria-label={t("research.paste")} style={{ paddingBlock: "var(--sp-2)", direction: "ltr" }} />
        <div className="row">
          <label className="btn btn-sm">
            {t("research.uploadFile")}
            <input type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" className="visually-hidden" onChange={async (e) => setMd(await (e.target.files?.[0]?.text() ?? Promise.resolve("")))} />
          </label>
          <button className="btn btn-primary" disabled={!md.trim()} onClick={() => void preview()}>
            {t("research.preview")}
          </button>
        </div>
        {error && <p className="alert alert-danger">{error}</p>}
      </section>

      {leads && (
        <section className="card stack" data-testid="research-preview">
          <h2>{t("research.rows", { count: leads.length })}</h2>
          {leads.length === 0 && <p className="muted">{t("research.noTable")}</p>}
          <ul className="list">
            {leads.map((l) => (
              <li key={l.index} style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
                <div className="grow" style={{ minWidth: 220 }}>
                  <div style={{ fontWeight: 500 }}>{l.name}</div>
                  <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                    {[l.leadType, l.area, l.contact, l.confidence].filter(Boolean).join(" · ")}
                  </div>
                  {l.duplicates.map((d) => (
                    <div key={d.id} className="badge badge-warn" style={{ marginTop: 4 }}>
                      {t(`research.dup.${d.reason}`)}: {d.kind === "party" ? <Link href={`/parties/${d.id}`}>{d.name}</Link> : d.name}
                    </div>
                  ))}
                </div>
                <select className="select" style={{ width: "auto" }} value={types[l.index]} onChange={(e) => setTypes({ ...types, [l.index]: e.target.value as "supplier" | "prospect" })} aria-label={`${t("crm.type")}: ${l.name}`}>
                  <option value="prospect">{t("crm.types.prospect")}</option>
                  <option value="supplier">{t("crm.types.supplier")}</option>
                </select>
                <select className="select" style={{ width: "auto" }} value={actions[l.index]} onChange={(e) => setActions({ ...actions, [l.index]: e.target.value as Action })} aria-label={`${t("research.action")}: ${l.name}`}>
                  <option value="convert">{t("research.actions.convert")}</option>
                  <option value="keep">{t("research.actions.keep")}</option>
                  <option value="reject">{t("research.actions.reject")}</option>
                </select>
              </li>
            ))}
          </ul>
          <button className="btn btn-primary" disabled={!leads.length} onClick={() => void importAll()}>
            {t("research.import")}
          </button>
        </section>
      )}

      {result && (
        <section className="card">
          <h2>{t("research.created")}</h2>
          <ul className="list">
            {result.created.map((c) => (
              <li key={c.partyId}>
                <Link href={`/parties/${c.partyId}`}>{c.name}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
