import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp, useLive } from "../state/app.js";
import { SOURCE_TYPES, type Currency, type SourceType } from "../../../shared/money.js";
import type { CashAccountRecord } from "../../../shared/sync.js";
import { formatDate } from "../lib/format.js";
import { isStale, rateText, usableRates, useCashAccounts, useRates, useStaleDays } from "../lib/numbers.js";
import { queuePhoto } from "../lib/photos.js";
import { today } from "../lib/data.js";

export interface ProvenanceValue {
  source_type: SourceType;
  source_url: string | null;
  source_date: string | null;
  source_who: string | null;
  source_note: string | null;
}

export const emptyProvenance = (who: string | null = null): ProvenanceValue => ({ source_type: "QUOTED", source_url: null, source_date: today(), source_who: who, source_note: null });

/** The provenance block every price and rate carries (SPEC R2). Shows only the fields the chosen type needs. */
export function ProvenanceInputs({ value, onChange, idPrefix }: { value: ProvenanceValue; onChange: (v: ProvenanceValue) => void; idPrefix: string }) {
  const { t } = useTranslation();
  const set = (k: keyof ProvenanceValue, v: string) => onChange({ ...value, [k]: v.trim() === "" ? null : v });
  const st = value.source_type;
  return (
    <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: "var(--sp-2)" }}>
      <legend className="visually-hidden">{t("numbers.prov.title")}</legend>
      <div className="field">
        <label htmlFor={`${idPrefix}-st`}>{t("numbers.prov.type")}</label>
        <select id={`${idPrefix}-st`} className="select" value={st} onChange={(e) => onChange({ ...value, source_type: e.target.value as SourceType })}>
          {SOURCE_TYPES.map((s) => (
            <option key={s} value={s}>
              {t(`provenance.${s}`)}: {t(`numbers.prov.help.${s}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="form-grid">
        {(st === "QUOTED" || st === "ASSUMPTION") && (
          <div className="field">
            <label htmlFor={`${idPrefix}-who`}>{t("numbers.prov.who")}</label>
            <input id={`${idPrefix}-who`} className="input" value={value.source_who ?? ""} onChange={(e) => set("source_who", e.target.value)} required />
          </div>
        )}
        {st === "SOURCED" && (
          <div className="field">
            <label htmlFor={`${idPrefix}-url`}>{t("numbers.prov.url")}</label>
            <input id={`${idPrefix}-url`} className="input" type="url" dir="ltr" value={value.source_url ?? ""} onChange={(e) => set("source_url", e.target.value)} required />
          </div>
        )}
        {(st === "SOURCED" || st === "QUOTED") && (
          <div className="field">
            <label htmlFor={`${idPrefix}-date`}>{t("numbers.prov.date")}</label>
            <input id={`${idPrefix}-date`} className="input" type="date" value={value.source_date ?? ""} onChange={(e) => set("source_date", e.target.value)} required />
          </div>
        )}
        {(st === "ASSUMPTION" || st === "ILLUSTRATIVE") && (
          <div className="field">
            <label htmlFor={`${idPrefix}-note`}>{t("numbers.prov.note")}</label>
            <input id={`${idPrefix}-note`} className="input" value={value.source_note ?? ""} onChange={(e) => set("source_note", e.target.value)} required={st === "ASSUMPTION"} />
          </div>
        )}
      </div>
      {st === "ILLUSTRATIVE" && <p className="badge badge-warn">{t("numbers.prov.illustrativeWarn")}</p>}
    </fieldset>
  );
}

export function provenanceComplete(v: ProvenanceValue): boolean {
  const has = (s: string | null) => Boolean(s && s.trim());
  if (v.source_type === "SOURCED") return has(v.source_url) && has(v.source_date);
  if (v.source_type === "QUOTED") return has(v.source_who) && has(v.source_date);
  if (v.source_type === "ASSUMPTION") return has(v.source_who) && has(v.source_note);
  return true;
}

export function SourceBadge({ type, title }: { type: SourceType; title?: string }) {
  const { t } = useTranslation();
  const cls = type === "SOURCED" ? "badge-ok" : type === "QUOTED" ? "badge-info" : type === "ASSUMPTION" ? "badge-warn" : "badge-muted";
  return (
    <span className={`badge ${cls}`} title={title}>
      {t(`provenance.${type}`)}
    </span>
  );
}

export function StaleBadge({ date }: { date: string }) {
  const { t } = useTranslation();
  const staleDays = useStaleDays();
  return isStale(date, staleDays) ? <span className="badge badge-warn">{t("common.stale")}</span> : null;
}

/** Picks a stored rate for a currency. No rate means no conversion: the form says so and links to Rates. */
export function RateSelect({ currency, value, onChange, id, label }: { currency: Currency | string; value: string | null; onChange: (id: string | null) => void; id: string; label?: string }) {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const rates = usableRates(useRates(), currency);
  // Default: the latest parallel market rate (how trade is priced on the ground), else the latest of any type.
  const preferred = rates.find((r) => r.rate_type === "parallel") ?? rates[0];
  useEffect(() => {
    if (!value && preferred) onChange(preferred.id);
    if (value && !rates.some((r) => r.id === value)) onChange(preferred?.id ?? null);
  }, [currency, rates.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (currency === "USD") return null;
  if (rates.length === 0)
    return (
      <p className="alert alert-warn" role="status" data-testid="missing-rate">
        {t("numbers.rates.missing", { currency })} <Link href="/rates">{t("numbers.rates.add")}</Link>
      </p>
    );
  return (
    <div className="field">
      <label htmlFor={id}>{label ?? t("numbers.rates.rateUsed")}</label>
      <select id={id} className="select" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        {rates.map((r) => (
          <option key={r.id} value={r.id}>
            {rateText(r.rate, prefs)} {r.quote}/USD · {t(`numbers.rateTypes.${r.rate_type}`)} · {formatDate(r.rate_date, prefs)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function CashAccountSelect({ value, onChange, id, label, filter }: { value: string | null; onChange: (id: string | null, acc?: CashAccountRecord) => void; id: string; label: string; filter?: (a: CashAccountRecord) => boolean }) {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const accounts = useCashAccounts().filter((a) => a.active && !a.deleted_at && (filter ? filter(a) : true));
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value ?? ""} onChange={(e) => onChange(e.target.value || null, accounts.find((a) => a.id === e.target.value))}>
        <option value="">{t("numbers.choose")}</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {(prefs.language === "ar" && a.name_ar) || a.name} ({a.currency})
          </option>
        ))}
      </select>
    </div>
  );
}

/** Camera or gallery photo, kept on the device until it uploads. */
export function PhotoInput({ value, onChange, id, label }: { value: string | null; onChange: (docId: string | null) => void; id: string; label: string }) {
  const { t } = useTranslation();
  const { localDb } = useApp();
  return (
    <div className="field">
      <span>{label}</span>
      <div className="row">
        {/* The native file button would show the browser's language; a labelled button shows ours. */}
        <label htmlFor={id} className="btn btn-sm">
          {value ? t("numbers.retakePhoto") : t("numbers.takePhoto")}
        </label>
        <input
          id={id}
          className="visually-hidden"
          aria-label={label}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) onChange(await queuePhoto(localDb, f));
          }}
        />
        {value && <DocThumb id={value} />}
        {value && (
          <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>
            {t("common.delete")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Shows a photo: from the device while it waits to upload, else from the server. */
export function DocThumb({ id }: { id: string }) {
  const { t } = useTranslation();
  const { localDb } = useApp();
  const pending = useLive(() => localDb.pendingFiles.get(id), [id], undefined);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!pending) return;
    const u = URL.createObjectURL(pending.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [pending]);
  const src = pending ? url : `/api/documents/${id}`;
  return src ? (
    <a href={pending ? undefined : `/api/documents/${id}`} target="_blank" rel="noreferrer">
      <img className="photo-thumb" src={src} alt={pending ? t("numbers.photoPending") : t("numbers.photo")} />
    </a>
  ) : null;
}
