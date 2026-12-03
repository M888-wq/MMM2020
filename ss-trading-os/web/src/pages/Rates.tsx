import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Tilt } from "../components/Tilt.js";
import { useApp } from "../state/app.js";
import { can } from "../../../shared/permissions.js";
import { FOREIGN_CURRENCIES, RATE_TYPES, normalizeRate, type RateType } from "../../../shared/money.js";
import { formatDate, formatNumber } from "../lib/format.js";
import { rateText, useRates } from "../lib/numbers.js";
import { today } from "../lib/data.js";
import { LineChart } from "../components/LineChart.js";
import { ProvenanceInputs, SourceBadge, StaleBadge, emptyProvenance, provenanceComplete } from "../components/numbers.js";

/** Exchange rate tracker (brief 8.5): per day, pair and rate type, buy and sell, with provenance. Works offline. */
export function RatesPage() {
  const { t } = useTranslation();
  const { prefs, sync, toast, me } = useApp();
  const rates = useRates();
  const [quote, setQuote] = useState<string>("SYP");
  const [type, setType] = useState<RateType>("parallel");
  const [date, setDate] = useState(today());
  const [buy, setBuy] = useState("");
  const [sell, setSell] = useState("");
  const [prov, setProv] = useState(emptyProvenance());
  const [notes, setNotes] = useState("");
  const canAdd = can(me?.role, "rates", "create");

  const valid = (buy === "" || normalizeRate(buy)) && (sell === "" || normalizeRate(sell)) && (buy || sell) && provenanceComplete(prov);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    await sync.save("exchange_rates", { rate_date: date, quote: quote as "SYP", rate_type: type, buy: normalizeRate(buy), sell: normalizeRate(sell), ...prov, notes: notes.trim() || null });
    setBuy("");
    setSell("");
    setNotes("");
    toast(t("numbers.rates.saved"));
  };

  const forQuote = useMemo(() => rates.filter((r) => r.quote === quote && !r.deleted_at).sort((a, b) => b.rate_date.localeCompare(a.rate_date)), [rates, quote]);
  // One point per day and type: the latest entered that day.
  const daily = (rt: string) => {
    const m = new Map<string, number>();
    for (const r of [...forQuote].filter((x) => x.rate_type === rt && x.source_type !== "ILLUSTRATIVE").reverse()) m.set(r.rate_date, Number(r.rate));
    return [...m].map(([x, y]) => ({ x, y }));
  };
  const official = daily("official_cbs");
  const parallel = daily("parallel");
  const lastOff = official[official.length - 1];
  const lastPar = parallel[parallel.length - 1];
  const gap = lastOff && lastPar ? ((lastPar.y - lastOff.y) / lastOff.y) * 100 : null;
  const fmt = (n: number) => formatNumber(n, prefs, { maximumFractionDigits: n < 100 ? 4 : 0 });

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("numbers.rates.title")}</h1>
        <div className="segmented" role="group" aria-label={t("numbers.rates.currency")}>
          {FOREIGN_CURRENCIES.map((c) => (
            <button key={c} type="button" aria-pressed={quote === c} onClick={() => setQuote(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <p className="muted">{t("numbers.rates.intro")}</p>

      <section className="card stack" aria-labelledby="chart-h">
        <h2 id="chart-h" className="visually-hidden">
          {t("numbers.rates.chartTitle", { currency: quote })}
        </h2>
        {official.length + parallel.length === 0 ? (
          <p className="muted">{t("numbers.rates.noData", { currency: quote })}</p>
        ) : (
          <>
            <div className="tilt-row">
              <Tilt className="kpi">
                <span className="muted">{t("numbers.rateTypes.official_cbs")}</span>
                <span className="kpi-value">{lastOff ? fmt(lastOff.y) : t("common.missing")}</span>
                {lastOff && <span className="muted">{formatDate(lastOff.x, prefs)}</span>}
              </Tilt>
              <Tilt className="kpi">
                <span className="muted">{t("numbers.rateTypes.parallel")}</span>
                <span className="kpi-value">{lastPar ? fmt(lastPar.y) : t("common.missing")}</span>
                {lastPar && <span className="muted">{formatDate(lastPar.x, prefs)}</span>}
              </Tilt>
              <Tilt className="kpi">
                <span className="muted">{t("numbers.rates.gap")}</span>
                <span className="kpi-value" data-testid="rate-gap">
                  {gap === null ? t("common.missing") : `${formatNumber(gap, prefs, { maximumFractionDigits: 1, signDisplay: "always" })}%`}
                </span>
              </Tilt>
            </div>
            <LineChart
              title={t("numbers.rates.chartTitle", { currency: quote })}
              format={fmt}
              formatX={(x) => formatDate(x, prefs)}
              series={[
                ...(official.length ? [{ key: "o", label: t("numbers.rateTypes.official_cbs"), slot: 1 as const, points: official }] : []),
                ...(parallel.length ? [{ key: "p", label: t("numbers.rateTypes.parallel"), slot: 2 as const, points: parallel }] : []),
              ]}
            />
          </>
        )}
      </section>

      {canAdd && (
        <section className="card" aria-labelledby="add-h">
          <h2 id="add-h">{t("numbers.rates.add")}</h2>
          <form className="stack" onSubmit={submit}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="r-type">{t("numbers.rates.type")}</label>
                <select id="r-type" className="select" value={type} onChange={(e) => setType(e.target.value as RateType)}>
                  {RATE_TYPES.map((r) => (
                    <option key={r} value={r}>
                      {t(`numbers.rateTypes.${r}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="r-date">{t("numbers.rates.date")}</label>
                <input id="r-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="r-buy">{t("numbers.rates.buy", { currency: quote })}</label>
                <input id="r-buy" className="input num" inputMode="decimal" dir="ltr" value={buy} onChange={(e) => setBuy(e.target.value)} aria-invalid={buy !== "" && !normalizeRate(buy)} />
              </div>
              <div className="field">
                <label htmlFor="r-sell">{t("numbers.rates.sell", { currency: quote })}</label>
                <input id="r-sell" className="input num" inputMode="decimal" dir="ltr" value={sell} onChange={(e) => setSell(e.target.value)} aria-invalid={sell !== "" && !normalizeRate(sell)} />
              </div>
            </div>
            <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
              {t("numbers.rates.perUsd", { currency: quote })}
            </p>
            <ProvenanceInputs idPrefix="r" value={prov} onChange={setProv} />
            <div className="field">
              <label htmlFor="r-notes">
                {t("numbers.notes")} <span className="muted">({t("common.optional")})</span>
              </label>
              <input id="r-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <button className="btn btn-primary" disabled={!valid}>
              {t("common.save")}
            </button>
          </form>
        </section>
      )}

      <section className="card" aria-labelledby="list-h">
        <h2 id="list-h">{t("numbers.rates.history", { currency: quote })}</h2>
        {forQuote.length === 0 ? (
          <p className="muted">{t("numbers.rates.noData", { currency: quote })}</p>
        ) : (
          <div className="table-wrap" tabIndex={0}>
            <table className="table" data-testid="rates-table">
              <thead>
                <tr>
                  <th scope="col">{t("numbers.rates.date")}</th>
                  <th scope="col">{t("numbers.rates.type")}</th>
                  <th scope="col" className="num">
                    {t("numbers.rates.buyShort")}
                  </th>
                  <th scope="col" className="num">
                    {t("numbers.rates.sellShort")}
                  </th>
                  <th scope="col">{t("numbers.prov.title")}</th>
                </tr>
              </thead>
              <tbody>
                {forQuote.slice(0, 60).map((r) => (
                  <tr key={r.id}>
                    <td>
                      {formatDate(r.rate_date, prefs)} <StaleBadge date={r.rate_date} />
                    </td>
                    <td>{t(`numbers.rateTypes.${r.rate_type}`)}</td>
                    <td className="num">{r.buy ? rateText(r.buy, prefs) : ""}</td>
                    <td className="num">{r.sell ? rateText(r.sell, prefs) : ""}</td>
                    <td>
                      <SourceBadge type={r.source_type} /> <span className="muted">{r.source_who ?? r.source_url ?? r.source_note ?? ""}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
