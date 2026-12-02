import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { api, ApiError, deviceHeaders } from "../lib/api.js";
import { can } from "../../../shared/permissions.js";
import { parseAmount, type Currency } from "../../../shared/money.js";
import { formatDate } from "../lib/format.js";
import { money, usd } from "../lib/numbers.js";
import { today } from "../lib/data.js";
import { CashAccountSelect, RateSelect } from "../components/numbers.js";
import { Icon } from "../components/Icon.js";

interface Capital {
  userId: string;
  name: string;
  role: string;
  contributions: number;
  draws: number;
  balance: number;
}
interface Txn {
  id: string;
  partner_name: string;
  kind: "contribution" | "draw";
  txn_date: string;
  amount_minor: number;
  currency: string;
  note: string | null;
  reversed_entry_id: string | null;
}
interface Agreement {
  status: "none" | "draft" | "lawyer_review" | "signed";
  signed_on: string | null;
  document_id: string | null;
  lawyer: string | null;
  capital_terms: string | null;
  profit_split: string | null;
  roles: string | null;
  decision_rights: string | null;
  dispute_resolution: string | null;
  exit_terms: string | null;
}
const TERMS = ["capital_terms", "profit_split", "roles", "decision_rights", "dispute_resolution", "exit_terms"] as const;

/** Partnership (brief 8.13): capital and draws per partner; agreement tracker; red badge until signed. */
export function PartnersPage() {
  const { t } = useTranslation();
  const { prefs, me, offline, toast } = useApp();
  const [data, setData] = useState<{ capital: Capital[]; txns: Txn[]; agreement: Agreement } | null>(null);
  const load = useCallback(() => {
    if (!offline) api<typeof data>("/api/partners").then(setData).catch(() => setData(null));
  }, [offline]);
  useEffect(load, [load]);
  if (offline) return <p className="muted card">{t("numbers.needsConnection")}</p>;
  if (!data) return <div className="skeleton" style={{ height: 160 }} />;
  const signed = data.agreement.status === "signed";

  const reverse = async (id: string) => {
    const reason = window.prompt(t("numbers.books.reverseReason"));
    if (!reason || reason.trim().length < 3) return;
    await api(`/api/partners/txns/${id}/reverse`, { method: "POST", body: { reason } }).catch(() => undefined);
    toast(t("numbers.partners.reversed"));
    load();
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("numbers.partners.title")}</h1>
        {signed ? <span className="badge badge-ok">{t("numbers.partners.signed")}</span> : <span className="badge badge-danger" data-testid="agreement-badge">{t("home.agreementMissing")}</span>}
      </div>
      {!signed && (
        <div className="alert alert-danger">
          <Icon name="alert" />
          <p>{t("numbers.partners.unsignedHelp")}</p>
        </div>
      )}

      <section className="card table-wrap" aria-labelledby="cap-h" tabIndex={0}>
        <h2 id="cap-h">{t("numbers.partners.capital")}</h2>
        <table className="table" data-testid="capital">
          <thead>
            <tr>
              <th scope="col">{t("numbers.partners.partner")}</th>
              <th scope="col" className="num">
                {t("numbers.partners.contributions")}
              </th>
              <th scope="col" className="num">
                {t("numbers.partners.draws")}
              </th>
              <th scope="col" className="num">
                {t("numbers.partners.balance")}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.capital.map((c) => (
              <tr key={c.userId}>
                <td>{c.name}</td>
                <td className="num">{usd(c.contributions, prefs)}</td>
                <td className="num">{usd(c.draws, prefs)}</td>
                <td className="num">{usd(c.balance, prefs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted" style={{ fontSize: "var(--fs-xs)" }}>
          {t("numbers.partners.bookValueNote")}
        </p>
      </section>

      {can(me?.role, "partners", "create") && <NewTxn capital={data.capital} onSaved={load} />}

      {data.txns.length > 0 && (
        <section className="card" aria-labelledby="txn-h">
          <h2 id="txn-h">{t("numbers.partners.history")}</h2>
          <ul className="list">
            {data.txns.map((x) => (
              <li key={x.id}>
                <span className="grow">
                  <strong>{x.partner_name}</strong> · {t(`numbers.partners.kinds.${x.kind}`)} · {formatDate(x.txn_date, prefs)} {x.note ? <span className="muted">· {x.note}</span> : null}
                </span>
                <span className="num">{money(x.amount_minor, x.currency, prefs)}</span>
                {x.reversed_entry_id ? (
                  <span className="badge badge-warn">{t("numbers.books.reversed")}</span>
                ) : (
                  can(me?.role, "partners", "update") && (
                    <button className="btn btn-sm" onClick={() => void reverse(x.id)}>
                      {t("numbers.books.reverse")}
                    </button>
                  )
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <AgreementForm agreement={data.agreement} onSaved={load} canEdit={can(me?.role, "partners", "update")} />
      <p className="muted" style={{ fontSize: "var(--fs-xs)" }}>
        {t("numbers.partners.taxNote")}
      </p>
    </div>
  );
}

function NewTxn({ capital, onSaved }: { capital: Capital[]; onSaved: () => void }) {
  const { t } = useTranslation();
  const { toast } = useApp();
  const [partner, setPartner] = useState(capital[0]?.userId ?? "");
  const [kind, setKind] = useState<"contribution" | "draw">("contribution");
  const [cash, setCash] = useState<string | null>(null);
  const [cur, setCur] = useState<Currency>("USD");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [rateId, setRateId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const minor = parseAmount(amount);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api("/api/partners/txns", { method: "POST", body: { partner_user_id: partner, kind, txn_date: date, cash_account_id: cash, amount_minor: minor, rate_id: cur === "USD" ? null : rateId, note: note.trim() || null } });
      setAmount("");
      setNote("");
      toast(t("numbers.partners.saved"));
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  return (
    <section className="card" aria-labelledby="new-txn-h">
      <h2 id="new-txn-h">{t("numbers.partners.record")}</h2>
      <form className="stack" onSubmit={submit}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="pt-partner">{t("numbers.partners.partner")}</label>
            <select id="pt-partner" className="select" value={partner} onChange={(e) => setPartner(e.target.value)}>
              {capital.map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="pt-kind">{t("numbers.partners.kind")}</label>
            <select id="pt-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value as "draw")}>
              <option value="contribution">{t("numbers.partners.kinds.contribution")}</option>
              <option value="draw">{t("numbers.partners.kinds.draw")}</option>
            </select>
          </div>
          <CashAccountSelect
            id="pt-cash"
            label={kind === "contribution" ? t("numbers.partners.into") : t("numbers.partners.outOf")}
            value={cash}
            onChange={(id, a) => {
              setCash(id);
              if (a) setCur(a.currency);
            }}
          />
          <div className="field">
            <label htmlFor="pt-amount">
              {t("numbers.expenses.amount")} ({cur})
            </label>
            <input id="pt-amount" className="input num" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pt-date">{t("numbers.date")}</label>
            <input id="pt-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pt-note">
              {t("numbers.notes")} <span className="muted">({t("common.optional")})</span>
            </label>
            <input id="pt-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        {cash && <RateSelect id="pt-rate" currency={cur} value={rateId} onChange={setRateId} />}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary" disabled={!partner || !cash || !minor || (cur !== "USD" && !rateId)}>
          {t("common.save")}
        </button>
      </form>
    </section>
  );
}

function AgreementForm({ agreement, onSaved, canEdit }: { agreement: Agreement; onSaved: () => void; canEdit: boolean }) {
  const { t } = useTranslation();
  const { toast } = useApp();
  const [a, setA] = useState<Agreement>(agreement);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      let documentId = a.document_id;
      if (file) {
        const fd = new FormData();
        fd.set("file", file);
        fd.set("linked_table", "partnership_agreement");
        const up = await fetch("/api/documents", { method: "POST", body: fd, headers: deviceHeaders(), credentials: "same-origin" });
        const uj = (await up.json()) as { id?: string; message?: string };
        if (!up.ok || !uj.id) throw new ApiError(up.status, "upload", uj.message ?? "Upload failed");
        documentId = uj.id;
      }
      await api("/api/partners/agreement", { method: "PATCH", body: { ...a, document_id: documentId } });
      toast(t("numbers.partners.agreementSaved"));
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  return (
    <section className="card" aria-labelledby="agr-h">
      <h2 id="agr-h">{t("numbers.partners.agreement")}</h2>
      <form className="stack" onSubmit={submit}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="ag-status">{t("numbers.partners.status")}</label>
            <select id="ag-status" className="select" disabled={!canEdit} value={a.status} onChange={(e) => setA({ ...a, status: e.target.value as Agreement["status"] })}>
              {(["none", "draft", "lawyer_review", "signed"] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`numbers.partners.statuses.${s}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ag-lawyer">{t("numbers.partners.lawyer")}</label>
            <input id="ag-lawyer" className="input" disabled={!canEdit} value={a.lawyer ?? ""} onChange={(e) => setA({ ...a, lawyer: e.target.value || null })} />
          </div>
          <div className="field">
            <label htmlFor="ag-signed">{t("numbers.partners.signedOn")}</label>
            <input id="ag-signed" className="input" type="date" disabled={!canEdit} value={a.signed_on ?? ""} onChange={(e) => setA({ ...a, signed_on: e.target.value || null })} />
          </div>
          <div className="field">
            <label htmlFor="ag-doc">{t("numbers.partners.document")}</label>
            <input id="ag-doc" type="file" accept="application/pdf,image/*" disabled={!canEdit} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            {a.document_id && (
              <a href={`/api/documents/${a.document_id}`} target="_blank" rel="noreferrer">
                {t("numbers.partners.viewDocument")}
              </a>
            )}
          </div>
        </div>
        {TERMS.map((k) => (
          <div key={k} className="field">
            <label htmlFor={`ag-${k}`}>{t(`numbers.partners.terms.${k}`)}</label>
            <textarea id={`ag-${k}`} className="input" rows={2} disabled={!canEdit} value={a[k] ?? ""} onChange={(e) => setA({ ...a, [k]: e.target.value || null })} />
          </div>
        ))}
        <p className="muted" style={{ fontSize: "var(--fs-xs)" }}>
          {t("numbers.partners.lawyerNote")}
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {canEdit && <button className="btn btn-primary">{t("common.save")}</button>}
      </form>
    </section>
  );
}
