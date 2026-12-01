import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp } from "../state/app.js";
import { api, ApiError, OfflineError } from "../lib/api.js";
import { partyName, today, useParties, useScreeningIndex } from "../lib/data.js";
import { formatDate, formatDateTime } from "../lib/format.js";
import { can } from "../../../shared/permissions.js";
import type { ScreeningRecord } from "../../../shared/sync.js";
import { ScreeningBadge } from "../components/crm.js";

interface SdnInfo {
  latest: { publish_date: string | null; imported_at: string; entries: number; source: string } | null;
  lastError: { at: string; message: string } | null;
  ofacSearchUrl: string;
  needingScreening: { id: string; legal_name: string; status: string }[];
}

interface Registration {
  id: string;
  kind: string;
  authority: string | null;
  number: string | null;
  status: string;
  expiry_date: string | null;
  advisor_must_confirm: number;
  notes: string | null;
}

interface Confirmation {
  id: string;
  advisor_name: string;
  advisor_kind: string | null;
  subject: string;
  statement: string;
  confirmed_on: string;
}

const REG_STATUSES = ["not_started", "in_progress", "submitted", "active", "expired", "rejected"] as const;

export function CompliancePage() {
  const { t } = useTranslation();
  const { me, prefs, toast, sync, offline } = useApp();
  const parties = useParties();
  const screens = useScreeningIndex();
  const [info, setInfo] = useState<SdnInfo | null>(null);
  const [regs, setRegs] = useState<Registration[]>([]);
  const [confs, setConfs] = useState<Confirmation[]>([]);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<ScreeningRecord | null>(null);

  const load = useCallback(() => {
    if (offline) return;
    void api<SdnInfo>("/api/compliance/sdn").then(setInfo).catch(() => setInfo(null));
    if (can(me?.role, "compliance", "read")) {
      void api<{ registrations: Registration[] }>("/api/registrations").then((r) => setRegs(r.registrations)).catch(() => setRegs([]));
      void api<{ confirmations: Confirmation[] }>("/api/advisor-confirmations").then((r) => setConfs(r.confirmations)).catch(() => setConfs([]));
    }
  }, [offline, me?.role]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      // Screening must see every name entered on this device, so pending changes go first.
      await sync.sync();
      if (sync.getStatus().pending > 0) throw new OfflineError();
      await fn();
      await sync.sync();
      toast(done);
    } catch (e) {
      toast(e instanceof OfflineError ? t("screening.needsConnection") : e instanceof ApiError ? e.message : t("errors.generic"));
    } finally {
      setBusy(false);
      load();
    }
  };

  const upload = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await run(async () => {
      const res = await fetch("/api/compliance/sdn/upload", { method: "POST", body: form, headers: { "x-sstos": "1" }, credentials: "same-origin" });
      if (!res.ok) throw new ApiError(res.status, "upload", ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "Upload failed");
    }, t("screening.listImported"));
  };

  const reviewQueue = [...screens.values()].filter((s) => s.status === "review").map((s) => s.latest);
  const canRun = can(me?.role, "screenings", "create");
  const name = (id: string) => partyName(parties.find((p) => p.id === id), prefs.language);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("compliance.title")}</h1>
      </div>
      <p className="muted">{t("compliance.disclaimer")}</p>

      <section className="card stack" aria-labelledby="sdn-h">
        <h2 id="sdn-h">{t("screening.list")}</h2>
        {info?.latest ? (
          <dl className="kv">
            <dt>{t("screening.published")}</dt>
            <dd>{info.latest.publish_date ? formatDate(info.latest.publish_date, prefs) : t("common.missing")}</dd>
            <dt>{t("screening.imported")}</dt>
            <dd>{formatDateTime(info.latest.imported_at, prefs)}</dd>
            <dt>{t("screening.entries")}</dt>
            <dd className="num">{info.latest.entries}</dd>
          </dl>
        ) : (
          <p className="alert alert-danger">{t("alerts.sdn_missing")}</p>
        )}
        {info?.lastError && <p className="alert alert-warn">{t("alerts.sdn_fetch_failed", { error: info.lastError.message })}</p>}
        {can(me?.role, "compliance", "create") && (
          <div className="row">
            <button className="btn btn-primary" disabled={busy || offline} onClick={() => void run(() => api("/api/compliance/sdn/fetch", { method: "POST", body: {} }), t("screening.listImported"))}>
              {t("screening.download")}
            </button>
            <details>
              <summary className="btn btn-ghost btn-sm">{t("screening.uploadFiles")}</summary>
              <form className="stack" onSubmit={upload} style={{ marginTop: "var(--sp-2)" }}>
                <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                  {t("screening.uploadHelp")}
                </p>
                <label className="field">
                  SDN.CSV <input type="file" name="sdn" accept=".csv,text/csv" required />
                </label>
                <label className="field">
                  ALT.CSV <input type="file" name="alt" accept=".csv,text/csv" required />
                </label>
                <label className="field">
                  {t("screening.published")} <input className="input" type="date" name="publishDate" />
                </label>
                <button className="btn">{t("screening.upload")}</button>
              </form>
            </details>
          </div>
        )}
        {info && (
          <a href={info.ofacSearchUrl} target="_blank" rel="noopener noreferrer">
            {t("screening.officialSearch")}
          </a>
        )}
      </section>

      <section className="card stack" aria-labelledby="q-h">
        <div className="page-head" style={{ marginBottom: 0 }}>
          <h2 id="q-h" style={{ margin: 0 }}>
            {t("screening.queue")}
          </h2>
          {canRun && (
            <button className="btn btn-primary btn-sm" disabled={busy || offline || !info?.latest || !info.needingScreening.length} onClick={() => void run(() => api("/api/compliance/screen-due", { method: "POST", body: {} }), t("screening.allDone"))} data-testid="screen-all">
              {t("screening.screenAll", { count: info?.needingScreening.length ?? 0 })}
            </button>
          )}
        </div>
        {reviewQueue.length > 0 && (
          <div className="stack" style={{ gap: "var(--sp-2)" }}>
            <h3>{t("screening.needsDecision")}</h3>
            <ul className="list">
              {reviewQueue.map((s) => (
                <li key={s.id}>
                  <Link href={`/parties/${s.party_id}`} className="grow">
                    {name(s.party_id)}
                  </Link>
                  <ScreeningBadge status="review" />
                  {can(me?.role, "screenings", "update") && (
                    <button className="btn btn-sm btn-primary" onClick={() => setReview(s)}>
                      {t("screening.review")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {info && info.needingScreening.length > 0 && (
          <ul className="list">
            {info.needingScreening.map((p) => (
              <li key={p.id}>
                <Link href={`/parties/${p.id}`} className="grow">
                  {name(p.id) || p.legal_name}
                </Link>
                <ScreeningBadge status={p.status === "due" ? "due" : "unscreened"} />
              </li>
            ))}
          </ul>
        )}
        {info && !info.needingScreening.length && !reviewQueue.length && <p className="muted">{t("screening.allCurrent")}</p>}
      </section>

      {review && <ReviewPanel s={review} prior={(screens.get(review.party_id)?.all ?? []).filter((x) => x.id !== review.id && x.decision)} ofacUrl={info?.ofacSearchUrl ?? ""} onClose={() => setReview(null)} onDone={() => void run(async () => setReview(null), t("screening.decisionSaved"))} />}

      {can(me?.role, "compliance", "read") && <Registrations regs={regs} reload={load} />}
      {can(me?.role, "compliance", "read") && <Confirmations confs={confs} reload={load} />}
    </div>
  );
}

function ReviewPanel({ s, prior, ofacUrl, onClose, onDone }: { s: ScreeningRecord; prior: ScreeningRecord[]; ofacUrl: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ents = new Set(s.candidates.map((c) => c.entNum));
  const same = prior.find((p) => p.decision === "cleared" && p.candidates.every((c) => ents.has(c.entNum)) && s.candidates.every((c) => p.candidates.some((x) => x.entNum === c.entNum)));
  const decide = async (decision: "cleared" | "confirmed") => {
    setError(null);
    try {
      await api(`/api/screenings/${s.id}/decision`, { method: "POST", body: { decision, reason, manualCheckDone: checked } });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("errors.generic"));
    }
  };
  return (
    <section className="card stack" aria-labelledby="rev-h" data-testid="review-panel">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <h2 id="rev-h" style={{ margin: 0 }}>
          {t("screening.reviewTitle")}
        </h2>
        <button className="btn btn-ghost btn-sm" onClick={onClose}>
          {t("common.close")}
        </button>
      </div>
      <p className="muted">{t("screening.checkedNames", { names: s.query_used.join(", ") })}</p>
      <ul className="list">
        {s.candidates.map((c) => (
          <li key={c.entNum} style={{ alignItems: "flex-start" }}>
            <div className="grow">
              <strong dir="ltr">{c.matchedName}</strong> <span className="badge badge-muted">{c.kind}</span>
              <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                {t("screening.candidateInfo", { programs: c.programs ?? "", entNum: c.entNum, score: Math.round(c.score * 100), query: c.query })}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {same && (
        <div className="alert alert-ok">
          <p>
            {t("screening.sameAsBefore", { date: formatDate(same.decided_at!.slice(0, 10), prefs) })}
            <br />
            <em>{same.decision_reason}</em>
          </p>
          <button className="btn btn-sm" onClick={() => setReason(t("screening.sameReason", { date: same.decided_at!.slice(0, 10), reason: same.decision_reason ?? "" }))}>
            {t("screening.useSameReason")}
          </button>
        </div>
      )}
      <a href={ofacUrl} target="_blank" rel="noopener noreferrer">
        {t("screening.officialSearch")}
      </a>
      <label className="row" style={{ gap: "var(--sp-2)" }}>
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> {t("screening.manualCheck")}
      </label>
      <div className="field">
        <label htmlFor="rev-reason">{t("screening.reason")}</label>
        <textarea id="rev-reason" className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} style={{ paddingBlock: "var(--sp-2)" }} />
      </div>
      {error && <p className="alert alert-danger">{error}</p>}
      <div className="row">
        <button className="btn btn-primary" disabled={reason.trim().length < 10 || !checked} onClick={() => void decide("cleared")}>
          {t("screening.clear")}
        </button>
        <button className="btn btn-danger" disabled={reason.trim().length < 10} onClick={() => void decide("confirmed")}>
          {t("screening.confirm")}
        </button>
      </div>
      <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {t("screening.attorneyNote")}
      </p>
    </section>
  );
}

function Registrations({ regs, reload }: { regs: Registration[]; reload: () => void }) {
  const { t } = useTranslation();
  const { me, prefs } = useApp();
  const [kind, setKind] = useState("");
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!kind.trim()) return;
    await api("/api/registrations", { method: "POST", body: { kind: kind.trim() } });
    setKind("");
    reload();
  };
  const setStatus = async (id: string, status: string) => {
    await api(`/api/registrations/${id}`, { method: "PATCH", body: { status } });
    reload();
  };
  return (
    <section className="card stack" aria-labelledby="reg-h">
      <h2 id="reg-h">{t("compliance.registrations")}</h2>
      <ul className="list">
        {regs.map((r) => (
          <li key={r.id} style={{ alignItems: "flex-start" }}>
            <div className="grow">
              <div style={{ fontWeight: 500 }}>{r.kind}</div>
              <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                {[r.authority, r.number, r.expiry_date && `${t("compliance.expires")} ${formatDate(r.expiry_date, prefs)}`].filter(Boolean).join(" · ")}
              </div>
              {r.notes && <div style={{ fontSize: "var(--fs-sm)", whiteSpace: "pre-wrap" }}>{r.notes}</div>}
              {r.advisor_must_confirm ? <span className="badge badge-warn">{t("compliance.advisorMustConfirm")}</span> : null}
            </div>
            <select className="select" style={{ width: "auto" }} value={r.status} disabled={!can(me?.role, "compliance", "update")} onChange={(e) => void setStatus(r.id, e.target.value)} aria-label={`${t("compliance.status")}: ${r.kind}`}>
              {REG_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`compliance.statuses.${s}`)}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      {can(me?.role, "compliance", "create") && (
        <form className="row" onSubmit={add}>
          <input className="input" style={{ flex: 1, minWidth: 200 }} value={kind} onChange={(e) => setKind(e.target.value)} placeholder={t("compliance.newRegistration")} aria-label={t("compliance.newRegistration")} />
          <button className="btn" disabled={!kind.trim()}>
            {t("common.add")}
          </button>
        </form>
      )}
    </section>
  );
}

function Confirmations({ confs, reload }: { confs: Confirmation[]; reload: () => void }) {
  const { t } = useTranslation();
  const { me, prefs } = useApp();
  const advisors = useParties().filter((p) => p.types.includes("advisor"));
  const [advisor, setAdvisor] = useState("");
  const [subject, setSubject] = useState("");
  const [statement, setStatement] = useState("");
  const [on, setOn] = useState(today());
  const add = async (e: FormEvent) => {
    e.preventDefault();
    await api("/api/advisor-confirmations", { method: "POST", body: { advisor_party_id: advisor, subject, statement, confirmed_on: on } });
    setSubject("");
    setStatement("");
    reload();
  };
  return (
    <section className="card stack" aria-labelledby="conf-h">
      <h2 id="conf-h">{t("compliance.confirmations")}</h2>
      <p className="muted">{t("compliance.confirmationsHelp")}</p>
      <ul className="list">
        {confs.map((c) => (
          <li key={c.id} style={{ alignItems: "flex-start" }}>
            <div className="grow">
              <div style={{ fontWeight: 500 }}>{c.subject}</div>
              <div style={{ fontSize: "var(--fs-sm)" }}>{c.statement}</div>
              <div className="muted" style={{ fontSize: "var(--fs-xs)" }}>
                {c.advisor_name} · {formatDate(c.confirmed_on, prefs)}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {can(me?.role, "compliance", "create") &&
        (advisors.length === 0 ? (
          <p className="muted">{t("compliance.addAdvisorFirst")}</p>
        ) : (
          <form className="stack" onSubmit={add}>
            <div className="row">
              <select className="select" style={{ flex: 1, minWidth: 180 }} value={advisor} onChange={(e) => setAdvisor(e.target.value)} aria-label={t("compliance.advisor")} required>
                <option value="">{t("compliance.advisor")}</option>
                {advisors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {partyName(a, prefs.language)}
                  </option>
                ))}
              </select>
              <input className="input" type="date" style={{ width: "auto" }} value={on} onChange={(e) => setOn(e.target.value)} aria-label={t("compliance.confirmedOn")} />
            </div>
            <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={t("compliance.subject")} aria-label={t("compliance.subject")} required />
            <textarea className="input" rows={2} value={statement} onChange={(e) => setStatement(e.target.value)} placeholder={t("compliance.statement")} aria-label={t("compliance.statement")} style={{ paddingBlock: "var(--sp-2)" }} required />
            <button className="btn" disabled={!advisor || subject.trim().length < 3 || statement.trim().length < 3}>
              {t("common.add")}
            </button>
          </form>
        ))}
    </section>
  );
}
