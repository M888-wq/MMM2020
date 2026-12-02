import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp } from "../state/app.js";
import { api, ApiError } from "../lib/api.js";
import { can } from "../../../shared/permissions.js";
import { CURRENCY_CODES, RATE_TYPES, parseAmount, type Currency } from "../../../shared/money.js";
import { CASH_METHODS, type CashAccountRecord } from "../../../shared/sync.js";
import { formatDate } from "../lib/format.js";
import { money, rateText, usd, useCashAccounts, useCategories, useExpenses } from "../lib/numbers.js";
import { today } from "../lib/data.js";
import { CashAccountSelect, DocThumb, PhotoInput, RateSelect } from "../components/numbers.js";

interface Summary {
  rateType: string;
  accounts: (CashAccountRecord & { amount: number; bookUsd: number; usdAtRate: number | null; rate: { rate: string; rate_date: string } | null; rateStale: boolean | null })[];
  totalUsdAtRate: number | null;
  missingRateFor: string[];
  inTransit: { bookUsd: number; byCurrency: Record<string, number> };
  monthToDate: { from: string; to: string; expenses: number } | null;
}

interface Transfer {
  id: string;
  from_cash_account_id: string;
  to_cash_account_id: string;
  amount_minor: number;
  currency: string;
  sent_on: string;
  status: "in_transit" | "received" | "cancelled";
  via: string | null;
  received_amount_minor: number | null;
  received_currency: string | null;
  received_on: string | null;
}

/** Money (SPEC 6.3): cash by account and currency, expenses (offline), transfers tracked until they arrive. */
export function MoneyPage() {
  const { t } = useTranslation();
  const { me, prefs, offline } = useApp();
  const [rateType, setRateType] = useState("parallel");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const accounts = useCashAccounts();
  const load = useCallback(() => {
    if (offline) return;
    api<Summary>(`/api/money/summary?rateType=${rateType}`).then(setSummary).catch(() => setSummary(null));
    api<{ transfers: Transfer[] }>("/api/transfers").then((r) => setTransfers(r.transfers)).catch(() => setTransfers([]));
  }, [offline, rateType]);
  useEffect(load, [load]);
  const accName = (id: string) => {
    const a = accounts.find((x) => x.id === id);
    return a ? `${(prefs.language === "ar" && a.name_ar) || a.name}` : "";
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("numbers.money.title")}</h1>
      </div>
      {can(me?.role, "expenses", "create") && <ExpenseForm onSaved={load} />}

      <section className="card stack" aria-labelledby="cash-h">
        <div className="page-head" style={{ marginBottom: 0 }}>
          <h2 id="cash-h" style={{ margin: 0 }}>
            {t("numbers.money.cash")}
          </h2>
          <label className="row" style={{ gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
            {t("numbers.money.valueAt")}
            <select className="select" style={{ width: "auto" }} value={rateType} onChange={(e) => setRateType(e.target.value)}>
              {RATE_TYPES.map((r) => (
                <option key={r} value={r}>
                  {t(`numbers.rateTypes.${r}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {offline || !summary ? (
          <p className="muted">{offline ? t("numbers.needsConnection") : t("common.loading")}</p>
        ) : summary.accounts.length === 0 ? (
          <p className="muted">{t("numbers.money.noAccounts")}</p>
        ) : (
          <div className="table-wrap" tabIndex={0}>
            <table className="table" data-testid="cash-table">
              <thead>
                <tr>
                  <th scope="col">{t("numbers.money.account")}</th>
                  <th scope="col" className="num">
                    {t("numbers.money.balance")}
                  </th>
                  <th scope="col" className="num">
                    {t("numbers.money.usdAtRate")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {summary.accounts.map((a) => (
                  <tr key={a.id}>
                    <td>
                      {(prefs.language === "ar" && a.name_ar) || a.name} <span className="muted">{t(`numbers.methods.${a.method}`)}</span>
                      {a.currency !== "USD" && (
                        <div className="muted" style={{ fontSize: "var(--fs-xs)" }}>
                          {a.rate ? (
                            <>
                              {rateText(a.rate.rate, prefs)} · {formatDate(a.rate.rate_date, prefs)} {a.rateStale && <span className="badge badge-warn">{t("common.stale")}</span>}
                            </>
                          ) : (
                            <Link href="/rates">{t("numbers.rates.add")}</Link>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="num">{money(a.amount, a.currency, prefs)}</td>
                    <td className="num">{a.usdAtRate === null ? <span className="badge badge-warn">{t("numbers.rates.missingShort")}</span> : usd(a.usdAtRate, prefs)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    {t("numbers.money.total")} <span className="muted">({t(`numbers.rateTypes.${summary.rateType}`)})</span>
                  </td>
                  <td />
                  <td className="num" data-testid="cash-total">
                    {summary.totalUsdAtRate === null ? <span className="badge badge-warn">{t("numbers.money.totalMissing", { list: summary.missingRateFor.join(", ") })}</span> : usd(summary.totalUsdAtRate, prefs)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {summary && summary.inTransit.bookUsd !== 0 && (
          <p className="badge badge-info">
            {t("numbers.money.inTransit")}: {usd(summary.inTransit.bookUsd, prefs)}
          </p>
        )}
        {can(me?.role, "cash", "create") && !offline && <NewCashAccount onSaved={load} />}
      </section>

      {can(me?.role, "cash", "read") && (
        <section className="card stack" aria-labelledby="tr-h">
          <h2 id="tr-h">{t("numbers.transfers.title")}</h2>
          <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
            {t("numbers.transfers.intro")}
          </p>
          {transfers.length > 0 && (
            <ul className="list" data-testid="transfers">
              {transfers.map((tr) => (
                <TransferRow key={tr.id} tr={tr} accName={accName} onChanged={load} />
              ))}
            </ul>
          )}
          {can(me?.role, "cash", "create") && !offline && <SendTransfer onSaved={load} />}
        </section>
      )}

      <RecentExpenses />
    </div>
  );
}

function ExpenseForm({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { sync, toast, prefs } = useApp();
  const cats = useCategories().filter((c) => c.active && !c.deleted_at);
  const [cashId, setCashId] = useState<string | null>(null);
  const [currency, setCurrency] = useState<Currency>("USD");
  const [amount, setAmount] = useState("");
  const [cat, setCat] = useState("");
  const [desc, setDesc] = useState("");
  const [date, setDate] = useState(today());
  const [rateId, setRateId] = useState<string | null>(null);
  const [payee, setPayee] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);
  const minor = parseAmount(amount);
  const valid = cashId && cat && minor && desc.trim() && (currency === "USD" || rateId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    await sync.save("expenses", { expense_date: date, category_id: cat, cash_account_id: cashId!, amount_minor: minor!, currency, rate_id: currency === "USD" ? null : rateId, description: desc.trim(), payee_text: payee.trim() || null, receipt_doc_id: receipt });
    setAmount("");
    setDesc("");
    setPayee("");
    setReceipt(null);
    toast(t("numbers.expenses.saved"));
    setTimeout(onSaved, 1500);
  };

  return (
    <section className="card" aria-labelledby="exp-h">
      <h2 id="exp-h">{t("numbers.expenses.add")}</h2>
      <form className="stack" onSubmit={submit}>
        <div className="form-grid">
          <CashAccountSelect
            id="e-cash"
            label={t("numbers.expenses.paidFrom")}
            value={cashId}
            onChange={(id, acc) => {
              setCashId(id);
              if (acc) setCurrency(acc.currency);
            }}
          />
          <div className="field">
            <label htmlFor="e-amount">
              {t("numbers.expenses.amount")} ({currency})
            </label>
            <input id="e-amount" className="input num" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={amount !== "" && !minor} />
          </div>
          <div className="field">
            <label htmlFor="e-cat">{t("numbers.expenses.category")}</label>
            <select id="e-cat" className="select" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">{t("numbers.choose")}</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {prefs.language === "ar" ? c.name_ar : c.name_en}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="e-date">{t("numbers.date")}</label>
            <input id="e-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="e-desc">{t("numbers.expenses.description")}</label>
            <input id="e-desc" className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="e-payee">
              {t("numbers.expenses.payee")} <span className="muted">({t("common.optional")})</span>
            </label>
            <input id="e-payee" className="input" value={payee} onChange={(e) => setPayee(e.target.value)} />
          </div>
        </div>
        {cashId && <RateSelect id="e-rate" currency={currency} value={rateId} onChange={setRateId} />}
        <PhotoInput id="e-receipt" label={t("numbers.expenses.receipt")} value={receipt} onChange={setReceipt} />
        <p className="muted" style={{ fontSize: "var(--fs-xs)" }}>
          {t("numbers.expenses.noBribes")}
        </p>
        <button className="btn btn-primary" disabled={!valid}>
          {t("common.save")}
        </button>
      </form>
    </section>
  );
}

function RecentExpenses() {
  const { t } = useTranslation();
  const { prefs, localDb } = useApp();
  const expenses = useExpenses();
  const cats = useCategories();
  const [failed, setFailed] = useState<{ id: string; message: string }[]>([]);
  useEffect(() => {
    void localDb.failedOps
      .where("id")
      .anyOf(expenses.map((e) => e.id))
      .toArray()
      .then((f) => setFailed(f.map((x) => ({ id: x.id, message: x.message }))));
  }, [expenses, localDb]);
  if (expenses.length === 0) return null;
  return (
    <section className="card" aria-labelledby="recent-exp-h">
      <h2 id="recent-exp-h">{t("numbers.expenses.recent")}</h2>
      <ul className="list" data-testid="expenses">
        {expenses.slice(0, 20).map((e) => {
          const c = cats.find((x) => x.id === e.category_id);
          const f = failed.find((x) => x.id === e.id);
          return (
            <li key={e.id}>
              {e.receipt_doc_id && <DocThumb id={e.receipt_doc_id} />}
              <div className="grow">
                <strong>{e.description}</strong>
                <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                  {formatDate(e.expense_date, prefs)} · {c ? (prefs.language === "ar" ? c.name_ar : c.name_en) : ""}
                  {f && <span className="badge badge-danger"> {f.message}</span>}
                  {!f && (e.journal_entry_id ? <span className="badge badge-ok"> {t("numbers.expenses.posted")}</span> : <span className="badge badge-muted"> {t("numbers.expenses.waiting")}</span>)}
                </div>
              </div>
              <span className="num">{money(e.amount_minor, e.currency, prefs)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NewCashAccount({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { sync, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [method, setMethod] = useState<string>("cash_usd");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <button className="btn btn-sm" onClick={() => setOpen(true)}>
        {t("numbers.money.newAccount")}
      </button>
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api("/api/cash-accounts", { method: "POST", body: { name: name.trim(), method, currency } });
      await sync.sync();
      toast(t("numbers.money.accountAdded"));
      setOpen(false);
      setName("");
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  return (
    <form className="stack" onSubmit={submit} aria-label={t("numbers.money.newAccount")}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="ca-name">{t("numbers.money.accountName")}</label>
          <input id="ca-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="ca-method">{t("numbers.money.method")}</label>
          <select
            id="ca-method"
            className="select"
            value={method}
            onChange={(e) => {
              setMethod(e.target.value);
              if (e.target.value === "cash_usd") setCurrency("USD");
              if (e.target.value === "cash_syp") setCurrency("SYP");
              if (e.target.value === "cash_lbp") setCurrency("LBP");
            }}
          >
            {CASH_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`numbers.methods.${m}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ca-cur">{t("numbers.currency")}</label>
          <select id="ca-cur" className="select" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
            {CURRENCY_CODES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button className="btn btn-primary" disabled={!name.trim()}>
          {t("common.save")}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}

function SendTransfer({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { toast } = useApp();
  const [from, setFrom] = useState<string | null>(null);
  const [fromCur, setFromCur] = useState<Currency>("USD");
  const [to, setTo] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [via, setVia] = useState("");
  const [rateId, setRateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const minor = parseAmount(amount);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api("/api/transfers", { method: "POST", body: { from_cash_account_id: from, to_cash_account_id: to, amount_minor: minor, send_rate_id: fromCur === "USD" ? null : rateId, sent_on: today(), via: via.trim() || null } });
      toast(t("numbers.transfers.sent"));
      setAmount("");
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  return (
    <form className="stack" onSubmit={submit} aria-label={t("numbers.transfers.send")}>
      <div className="form-grid">
        <CashAccountSelect
          id="t-from"
          label={t("numbers.transfers.from")}
          value={from}
          onChange={(id, a) => {
            setFrom(id);
            if (a) setFromCur(a.currency);
          }}
        />
        <CashAccountSelect id="t-to" label={t("numbers.transfers.to")} value={to} onChange={(id) => setTo(id)} filter={(a) => a.id !== from} />
        <div className="field">
          <label htmlFor="t-amount">
            {t("numbers.expenses.amount")} ({fromCur})
          </label>
          <input id="t-amount" className="input num" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="t-via">{t("numbers.transfers.via")}</label>
          <input id="t-via" className="input" value={via} onChange={(e) => setVia(e.target.value)} placeholder={t("numbers.transfers.viaHint")} />
        </div>
      </div>
      {from && <RateSelect id="t-rate" currency={fromCur} value={rateId} onChange={setRateId} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn" disabled={!from || !to || !minor || (fromCur !== "USD" && !rateId)}>
        {t("numbers.transfers.send")}
      </button>
    </form>
  );
}

function TransferRow({ tr, accName, onChanged }: { tr: Transfer; accName: (id: string) => string; onChanged: () => void }) {
  const { t } = useTranslation();
  const { prefs, me, toast } = useApp();
  const accounts = useCashAccounts();
  const toAcc = accounts.find((a) => a.id === tr.to_cash_account_id);
  const [amount, setAmount] = useState("");
  const [rateId, setRateId] = useState<string | null>(null);
  const [useMarket, setUseMarket] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minor = parseAmount(amount);
  const receive = async () => {
    setError(null);
    try {
      await api(`/api/transfers/${tr.id}/receive`, { method: "POST", body: { received_amount_minor: minor, received_on: today(), receive_rate_id: useMarket ? rateId : null } });
      toast(t("numbers.transfers.received"));
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  const cancel = async () => {
    const reason = window.prompt(t("numbers.transfers.cancelReason"));
    if (!reason || reason.trim().length < 3) return;
    try {
      await api(`/api/transfers/${tr.id}/cancel`, { method: "POST", body: { reason } });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  const undoReceipt = async () => {
    const reason = window.prompt(t("numbers.transfers.undoReason"));
    if (!reason || reason.trim().length < 3) return;
    try {
      await api(`/api/transfers/${tr.id}/reverse-receipt`, { method: "POST", body: { reason } });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  const crossCurrency = toAcc && toAcc.currency !== tr.currency;
  return (
    <li style={{ flexDirection: "column", alignItems: "stretch" }}>
      <div className="row">
        <span className="grow">
          <strong>{accName(tr.from_cash_account_id)}</strong> → <strong>{accName(tr.to_cash_account_id)}</strong> {tr.via ? <span className="muted">· {tr.via}</span> : null}
          <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
            {formatDate(tr.sent_on, prefs)}
            {tr.received_on ? ` → ${formatDate(tr.received_on, prefs)}` : ""}
          </div>
        </span>
        <span className="num">{money(tr.amount_minor, tr.currency, prefs)}</span>
        <span className={`badge ${tr.status === "in_transit" ? "badge-warn" : tr.status === "received" ? "badge-ok" : "badge-muted"}`}>{t(`numbers.transfers.status.${tr.status}`)}</span>
        {tr.status === "received" && me?.role === "owner" && (
          <button className="btn btn-sm" onClick={() => void undoReceipt()}>
            {t("numbers.transfers.undoReceipt")}
          </button>
        )}
      </div>
      {tr.status === "in_transit" && can(me?.role, "cash", "create") && (
        <div className="row" style={{ marginTop: "var(--sp-2)" }}>
          <input
            className="input num"
            style={{ maxWidth: 200 }}
            inputMode="decimal"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-label={t("numbers.transfers.receivedAmount", { currency: toAcc?.currency ?? "" })}
            placeholder={t("numbers.transfers.receivedAmount", { currency: toAcc?.currency ?? "" })}
          />
          {crossCurrency && toAcc.currency !== "USD" && (
            <label className="row" style={{ fontSize: "var(--fs-sm)", gap: 4 }}>
              <input type="checkbox" checked={useMarket} onChange={(e) => setUseMarket(e.target.checked)} /> {t("numbers.transfers.useMarketRate")}
            </label>
          )}
          <button className="btn btn-sm btn-primary" disabled={!minor} onClick={() => void receive()}>
            {t("numbers.transfers.confirmReceived")}
          </button>
          <button className="btn btn-sm" onClick={() => void cancel()}>
            {t("numbers.transfers.cancel")}
          </button>
        </div>
      )}
      {useMarket && toAcc && <RateSelect id={`tr-${tr.id}`} currency={toAcc.currency} value={rateId} onChange={setRateId} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
