import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { api, ApiError, deviceHeaders } from "../lib/api.js";
import { can, isOwner } from "../../../shared/permissions.js";
import { CURRENCY_CODES, parseAmount, type Currency } from "../../../shared/money.js";
import { formatDate } from "../lib/format.js";
import { money, rateText, usd } from "../lib/numbers.js";
import { today } from "../lib/data.js";
import { RateSelect } from "../components/numbers.js";

interface Bal {
  id: string;
  code: string;
  name_en: string;
  name_ar: string;
  type: string;
  is_header: number;
  debit_usd: number;
  credit_usd: number;
  balance_usd: number;
  by_currency: Record<string, number>;
}
interface Line {
  line_no: number;
  code: string;
  name_en: string;
  name_ar: string;
  side: "debit" | "credit";
  currency: string;
  amount_minor: number;
  rate: string;
  rate_type: string | null;
  rate_date: string | null;
  usd_minor: number;
}
interface Entry {
  id: string;
  entry_no: number;
  entry_date: string;
  memo: string;
  kind: string;
  reverses_entry_id: string | null;
  reversed_by: string | null;
  lines: Line[];
}

type Tab = "pnl" | "bs" | "tb" | "journal" | "periods";

/** The books (brief 8.12), Lean slice: reports in USD with each line's currency, rate type and date visible. */
export function BooksPage() {
  const { t } = useTranslation();
  const { offline } = useApp();
  const [tab, setTab] = useState<Tab>("pnl");
  const [problems, setProblems] = useState<string[] | null>(null);
  useEffect(() => {
    if (!offline) api<{ problems: string[] }>("/api/reports/invariants").then((r) => setProblems(r.problems)).catch(() => setProblems(null));
  }, [offline, tab]);
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("numbers.books.title")}</h1>
        {problems && (problems.length === 0 ? <span className="badge badge-ok">{t("numbers.books.balanced")}</span> : <span className="badge badge-danger">{t("numbers.books.problems", { count: problems.length })}</span>)}
      </div>
      <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {t("numbers.books.taxNote")}
      </p>
      {problems && problems.length > 0 && (
        <ul className="alert alert-danger">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="tabs" role="tablist">
        {(["pnl", "bs", "tb", "journal", "periods"] as Tab[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {t(`numbers.books.tabs.${k}`)}
          </button>
        ))}
      </div>
      {offline ? (
        <p className="muted card">{t("numbers.needsConnection")}</p>
      ) : (
        <>
          {tab === "pnl" && <Pnl />}
          {tab === "bs" && <BalanceSheet />}
          {tab === "tb" && <TrialBalance />}
          {tab === "journal" && <Journal />}
          {tab === "periods" && <Periods />}
        </>
      )}
    </div>
  );
}

function useName() {
  const { prefs } = useApp();
  return (a: { name_en: string; name_ar: string }) => (prefs.language === "ar" ? a.name_ar : a.name_en);
}

function CurrencyDetail({ by }: { by: Record<string, number> }) {
  const { prefs } = useApp();
  const foreign = Object.entries(by).filter(([c]) => c !== "USD");
  if (foreign.length === 0) return null;
  return (
    <div className="muted" style={{ fontSize: "var(--fs-xs)" }}>
      {foreign.map(([c, v]) => money(v, c, prefs)).join(" · ")}
    </div>
  );
}

function Pnl() {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const name = useName();
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [r, setR] = useState<{ rows: Bal[]; revenue: number; cogs: number; grossProfit: number; expenses: number; netIncome: number } | null>(null);
  useEffect(() => {
    api<typeof r>(`/api/reports/pnl?from=${from}&to=${to}`).then(setR).catch(() => setR(null));
  }, [from, to]);
  const section = (type: string) =>
    r?.rows
      .filter((x) => x.type === type)
      .map((x) => (
        <tr key={x.id}>
          <td>
            {x.code} {name(x)}
            <CurrencyDetail by={x.by_currency} />
          </td>
          <td className="num">{usd(x.balance_usd, prefs)}</td>
        </tr>
      ));
  return (
    <section className="card stack">
      <div className="row">
        <label className="field">
          {t("numbers.books.from")}
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field">
          {t("numbers.books.to")}
          <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      {r && (
        <div className="table-wrap" tabIndex={0}>
          <table className="table" data-testid="pnl">
            <tbody>
              <tr>
                <th colSpan={2}>{t("numbers.books.revenue")}</th>
              </tr>
              {section("revenue")}
              <tr>
                <th colSpan={2}>{t("numbers.books.cogs")}</th>
              </tr>
              {section("cogs")}
              <tr>
                <td>
                  <strong>{t("numbers.books.grossProfit")}</strong>
                </td>
                <td className="num">
                  <strong>{usd(r.grossProfit, prefs)}</strong>
                </td>
              </tr>
              <tr>
                <th colSpan={2}>{t("numbers.books.expenses")}</th>
              </tr>
              {section("expense")}
            </tbody>
            <tfoot>
              <tr>
                <td>{t("numbers.books.netIncome")}</td>
                <td className="num" data-testid="net-income">
                  {usd(r.netIncome, prefs)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="muted" style={{ fontSize: "var(--fs-xs)" }}>
        {t("numbers.books.usdNote")}
      </p>
    </section>
  );
}

function BalanceSheet() {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const name = useName();
  const [asOf, setAsOf] = useState(today());
  const [r, setR] = useState<{ assets: Bal[]; liabilities: Bal[]; equity: Bal[]; earnings: number; totalAssets: number; totalLiabilities: number; totalEquity: number; balanced: boolean } | null>(null);
  useEffect(() => {
    api<typeof r>(`/api/reports/balance-sheet?asOf=${asOf}`).then(setR).catch(() => setR(null));
  }, [asOf]);
  const rows = (xs: Bal[]) =>
    xs.map((x) => (
      <tr key={x.id}>
        <td>
          {x.code} {name(x)}
          <CurrencyDetail by={x.by_currency} />
        </td>
        <td className="num">{usd(x.balance_usd, prefs)}</td>
      </tr>
    ));
  return (
    <section className="card stack">
      <label className="field" style={{ maxWidth: 220 }}>
        {t("numbers.books.asOf")}
        <input className="input" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
      </label>
      {r && (
        <div className="table-wrap" tabIndex={0}>
          <table className="table" data-testid="balance-sheet">
            <tbody>
              <tr>
                <th colSpan={2}>{t("numbers.books.assets")}</th>
              </tr>
              {rows(r.assets)}
              <tr>
                <td>
                  <strong>{t("numbers.books.totalAssets")}</strong>
                </td>
                <td className="num">
                  <strong>{usd(r.totalAssets, prefs)}</strong>
                </td>
              </tr>
              <tr>
                <th colSpan={2}>{t("numbers.books.liabilities")}</th>
              </tr>
              {rows(r.liabilities)}
              <tr>
                <th colSpan={2}>{t("numbers.books.equity")}</th>
              </tr>
              {rows(r.equity)}
              <tr>
                <td>{t("numbers.books.earnings")}</td>
                <td className="num">{usd(r.earnings, prefs)}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td>{t("numbers.books.totalLE")}</td>
                <td className="num">{usd(r.totalLiabilities + r.totalEquity, prefs)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {r && <span className={`badge ${r.balanced ? "badge-ok" : "badge-danger"}`}>{r.balanced ? t("numbers.books.bsBalanced") : t("numbers.books.bsUnbalanced")}</span>}
    </section>
  );
}

function TrialBalance() {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const name = useName();
  const [r, setR] = useState<{ rows: Bal[]; debit: number; credit: number; balanced: boolean } | null>(null);
  useEffect(() => {
    api<typeof r>("/api/reports/trial-balance").then(setR).catch(() => setR(null));
  }, []);
  if (!r) return null;
  return (
    <section className="card table-wrap" tabIndex={0}>
      <table className="table" data-testid="trial-balance">
        <thead>
          <tr>
            <th scope="col">{t("numbers.books.account")}</th>
            <th scope="col" className="num">
              {t("numbers.books.debit")}
            </th>
            <th scope="col" className="num">
              {t("numbers.books.credit")}
            </th>
          </tr>
        </thead>
        <tbody>
          {r.rows.map((x) => (
            <tr key={x.id}>
              <td>
                {x.code} {name(x)}
              </td>
              <td className="num">{usd(x.debit_usd, prefs)}</td>
              <td className="num">{usd(x.credit_usd, prefs)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>{r.balanced ? t("numbers.books.balanced") : t("numbers.books.bsUnbalanced")}</td>
            <td className="num">{usd(r.debit, prefs)}</td>
            <td className="num">{usd(r.credit, prefs)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function Journal() {
  const { t } = useTranslation();
  const { prefs, me } = useApp();
  const name = useName();
  const [entries, setEntries] = useState<Entry[]>([]);
  const load = useCallback(() => {
    api<{ entries: Entry[] }>("/api/ledger/entries").then((r) => setEntries(r.entries)).catch(() => setEntries([]));
  }, []);
  useEffect(load, [load]);
  const reverse = async (e: Entry) => {
    const reason = window.prompt(t("numbers.books.reverseReason"));
    if (!reason || reason.trim().length < 3) return;
    await api(`/api/ledger/entries/${e.id}/reverse`, { method: "POST", body: { reason } }).catch((err) => window.alert(err instanceof ApiError ? err.message : t("errors.generic")));
    load();
  };
  return (
    <>
      {isOwner(me?.role) && <ManualEntry onSaved={load} />}
      <section className="card stack">
        {entries.length === 0 && <p className="muted">{t("numbers.books.noEntries")}</p>}
        {entries.map((e) => (
          <article key={e.id} className="stack" style={{ gap: "var(--sp-1)", borderBottom: "1px solid var(--c-border)", paddingBottom: "var(--sp-3)" }} data-testid="journal-entry">
            <div className="row">
              <strong className="num">#{e.entry_no}</strong>
              <span>{formatDate(e.entry_date, prefs)}</span>
              <span className="badge badge-muted">{t(`numbers.books.kinds.${e.kind}`)}</span>
              {e.reversed_by && <span className="badge badge-warn">{t("numbers.books.reversed")}</span>}
              <span className="grow">{e.memo}</span>
              {(e.kind === "manual" || e.kind === "opening") && !e.reversed_by && can(me?.role, "ledger", "create") && (
                <button className="btn btn-sm" onClick={() => void reverse(e)}>
                  {t("numbers.books.reverse")}
                </button>
              )}
            </div>
            <div className="table-wrap" tabIndex={0}>
              <table className="table">
                <tbody>
                  {e.lines.map((l) => (
                    <tr key={l.line_no}>
                      <td>
                        {l.code} {name(l)}
                      </td>
                      <td className="num">{l.side === "debit" ? money(l.amount_minor, l.currency, prefs) : ""}</td>
                      <td className="num">{l.side === "credit" ? money(l.amount_minor, l.currency, prefs) : ""}</td>
                      <td className="num">{usd(l.usd_minor, prefs)}</td>
                      <td className="muted" style={{ fontSize: "var(--fs-xs)" }}>
                        {l.currency !== "USD" && (
                          <>
                            {rateText(l.rate, prefs)} {l.rate_type ? t(`numbers.rateTypes.${l.rate_type}`) : ""} {l.rate_date ? formatDate(l.rate_date, prefs) : ""}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}

interface DraftLine {
  account_id: string;
  side: "debit" | "credit";
  currency: Currency;
  amount: string;
  rate_id: string | null;
}

function ManualEntry({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const name = useName();
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<Bal[]>([]);
  const [date, setDate] = useState(today());
  const [memo, setMemo] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([
    { account_id: "", side: "debit", currency: "USD", amount: "", rate_id: null },
    { account_id: "", side: "credit", currency: "USD", amount: "", rate_id: null },
  ]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) api<{ accounts: Bal[] }>("/api/ledger/accounts").then((r) => setAccounts(r.accounts.filter((a) => !a.is_header))).catch(() => undefined);
  }, [open]);
  if (!open)
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        {t("numbers.books.manual")}
      </button>
    );
  const set = (i: number, patch: Partial<DraftLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) return setError(t("numbers.books.attachmentRequired"));
    try {
      const fd = new FormData();
      fd.set("file", file);
      const up = await fetch("/api/documents", { method: "POST", body: fd, headers: deviceHeaders(), credentials: "same-origin" });
      const uj = (await up.json()) as { id?: string; message?: string };
      if (!up.ok || !uj.id) throw new ApiError(up.status, "upload", uj.message ?? "Upload failed");
      await api("/api/ledger/entries", {
        method: "POST",
        body: { entry_date: date, memo, attachment_doc_id: uj.id, lines: lines.map((l) => ({ account_id: l.account_id, side: l.side, currency: l.currency, amount_minor: parseAmount(l.amount) ?? -1, rate_id: l.currency === "USD" ? null : l.rate_id })) },
      });
      setOpen(false);
      setMemo("");
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  return (
    <section className="card">
      <h2>{t("numbers.books.manual")}</h2>
      <form className="stack" onSubmit={submit}>
        <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
          {t("numbers.books.manualHelp")}
        </p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="m-date">{t("numbers.date")}</label>
            <input id="m-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="m-memo">{t("numbers.books.memo")}</label>
            <input id="m-memo" className="input" value={memo} onChange={(e) => setMemo(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="m-file">{t("numbers.books.attachment")}</label>
            <input id="m-file" type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
        </div>
        {lines.map((l, i) => (
          <div key={i} className="form-grid">
            <select className="select" aria-label={t("numbers.books.account")} value={l.account_id} onChange={(e) => set(i, { account_id: e.target.value })}>
              <option value="">{t("numbers.books.account")}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {name(a)}
                </option>
              ))}
            </select>
            <select className="select" aria-label={t("numbers.books.side")} value={l.side} onChange={(e) => set(i, { side: e.target.value as "debit" })}>
              <option value="debit">{t("numbers.books.debit")}</option>
              <option value="credit">{t("numbers.books.credit")}</option>
            </select>
            <select className="select" aria-label={t("numbers.currency")} value={l.currency} onChange={(e) => set(i, { currency: e.target.value as Currency })}>
              {CURRENCY_CODES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <input className="input num" dir="ltr" inputMode="decimal" aria-label={t("numbers.expenses.amount")} value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} />
            {l.currency !== "USD" && <RateSelect id={`m-rate-${i}`} currency={l.currency} value={l.rate_id} onChange={(id) => set(i, { rate_id: id })} />}
          </div>
        ))}
        <div className="row">
          <button type="button" className="btn btn-sm" onClick={() => setLines([...lines, { account_id: "", side: "debit", currency: "USD", amount: "", rate_id: null }])}>
            {t("numbers.books.addLine")}
          </button>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button className="btn btn-primary" disabled={memo.trim().length < 5}>
            {t("numbers.books.post")}
          </button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </button>
        </div>
      </form>
    </section>
  );
}

function Periods() {
  const { t } = useTranslation();
  const { me } = useApp();
  const [periods, setPeriods] = useState<{ id: string; status: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ periods: { id: string; status: string }[] }>("/api/ledger/periods").then((r) => setPeriods(r.periods)).catch(() => setPeriods([]));
  }, []);
  useEffect(load, [load]);
  const setStatus = async (id: string, status: string) => {
    if (status === "locked" && !window.confirm(t("numbers.books.lockConfirm", { period: id }))) return;
    setError(null);
    try {
      await api(`/api/ledger/periods/${id}/status`, { method: "POST", body: { status } });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  return (
    <section className="card stack">
      <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {t("numbers.books.periodsHelp")}
      </p>
      {periods.length === 0 && <p className="muted">{t("numbers.books.noEntries")}</p>}
      <ul className="list">
        {periods.map((p) => (
          <li key={p.id}>
            <span className="grow num">{p.id}</span>
            <span className={`badge ${p.status === "open" ? "badge-ok" : p.status === "closed" ? "badge-warn" : "badge-muted"}`}>{t(`numbers.books.status.${p.status}`)}</span>
            {isOwner(me?.role) && p.status === "open" && (
              <button className="btn btn-sm" onClick={() => void setStatus(p.id, "closed")}>
                {t("numbers.books.close")}
              </button>
            )}
            {isOwner(me?.role) && p.status === "closed" && (
              <>
                <button className="btn btn-sm" onClick={() => void setStatus(p.id, "open")}>
                  {t("numbers.books.reopen")}
                </button>
                <button className="btn btn-sm btn-danger" onClick={() => void setStatus(p.id, "locked")}>
                  {t("numbers.books.lock")}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
