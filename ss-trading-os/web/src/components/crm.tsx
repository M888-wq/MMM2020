import { useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { matches, normalizePhone } from "../../../shared/text.js";
import { redFlags } from "../../../shared/redflags.js";
import { fillTemplate, missingVariables, whatsappLink, whatsappNumber } from "../../../shared/whatsapp.js";
import { CHANNELS, type PartyRecord, type ScreeningStatus } from "../../../shared/sync.js";
import { addDays, partyName, today, useParties, useTemplates } from "../lib/data.js";
import { uuidv7 } from "../lib/uuid.js";
import { Icon } from "./Icon.js";

const SCREEN_BADGE: Record<ScreeningStatus, string> = { unscreened: "badge-warn", clear: "badge-ok", review: "badge-danger", blocked: "badge-danger", due: "badge-warn" };

export function ScreeningBadge({ status }: { status: ScreeningStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`badge ${SCREEN_BADGE[status]}`} data-testid="screening-badge" data-status={status}>
      {t(`screening.status.${status}`)}
    </span>
  );
}

/** Neutral, non blocking notice for wording about informal payments, undeclared goods or structuring (SPEC R8). */
export function RedFlagNotice({ text }: { text: string }) {
  const { t } = useTranslation();
  const flags = redFlags(text);
  if (!flags.length) return null;
  return (
    <div className="alert alert-warn" role="status" data-testid="red-flag">
      <Icon name="alert" />
      <p>{t("redflag.notice")}</p>
    </div>
  );
}

/** Search the local party list (works offline); optionally create a new party in one step. */
export function PartyPicker({ value, onChange, allowCreate = true, filter, label }: { value: string | null; onChange: (id: string | null) => void; allowCreate?: boolean; filter?: (p: PartyRecord) => boolean; label?: string }) {
  const { t } = useTranslation();
  const { prefs, sync } = useApp();
  const parties = useParties();
  const [q, setQ] = useState("");
  const selected = parties.find((p) => p.id === value);
  const results = useMemo(() => {
    if (!q.trim()) return [];
    const digits = normalizePhone(q);
    return parties
      .filter((p) => (filter ? filter(p) : true))
      .filter((p) => matches([p.legal_name, p.trade_name, p.name_ar, p.area].filter(Boolean).join(" "), q) || (digits.length >= 4 && p.phone_keys?.some((k) => k.includes(digits))))
      .slice(0, 8);
  }, [parties, q, filter]);

  if (selected)
    return (
      <div className="row" data-testid="party-picked">
        <strong className="grow">{partyName(selected, prefs.language)}</strong>
        <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>
          {t("crm.change")}
        </button>
      </div>
    );

  const create = async () => {
    const id = await sync.save("parties", { legal_name: q.trim(), types: ["prospect"], sales_stage: "lead", phones: [], tags: [] });
    onChange(id);
  };

  return (
    <div className="stack" style={{ gap: "var(--sp-2)" }}>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("crm.searchPartyPlaceholder")} aria-label={label ?? t("crm.searchParty")} autoComplete="off" />
      {results.length > 0 && (
        <ul className="list" aria-label={label ?? t("crm.searchParty")}>
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" className="btn btn-ghost btn-block" style={{ justifyContent: "flex-start" }} onClick={() => onChange(p.id)}>
                {partyName(p, prefs.language)} {p.area && <span className="muted">· {p.area}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {allowCreate && q.trim().length >= 2 && !results.some((p) => p.legal_name.toLowerCase() === q.trim().toLowerCase()) && (
        <button type="button" className="btn btn-sm" onClick={() => void create()}>
          <Icon name="plus" /> {t("crm.createProspect", { name: q.trim() })}
        </button>
      )}
    </div>
  );
}

/** Builds a WhatsApp message from a template and opens WhatsApp; tapping the link logs the interaction. */
export function WhatsAppPanel({ party, onDone }: { party: PartyRecord; onDone?: () => void }) {
  const { t } = useTranslation();
  const { me, prefs, sync } = useApp();
  const templates = useTemplates();
  const keys = [...new Set(templates.map((x) => x.key))];
  const [key, setKey] = useState(keys[0] ?? "introduction");
  const [lang, setLang] = useState<"ar" | "en">(party.preferred_language ?? prefs.language);
  const tpl = templates.find((x) => x.key === key && x.language === lang);
  const vars = { name: party.trade_name || party.legal_name, sender: me?.displayName ?? "", company: lang === "ar" ? "إس إس للتجارة" : "SS Trading" };
  const [text, setText] = useState<string | null>(null);
  const body = text ?? (tpl ? fillTemplate(tpl.body, vars) : "");
  const number = whatsappNumber(party.whatsapp ?? party.phones[0]);
  const missing = tpl ? missingVariables(tpl.body, vars) : [];

  const logIt = () =>
    void sync.save("interactions", { party_id: party.id, channel: "whatsapp", occurred_at: new Date().toISOString(), summary: body.slice(0, 4000), template_key: key, outcome: null, next_step: null, next_step_due: null, contact_id: null }).then(() => onDone?.());

  return (
    <div className="stack" data-testid="whatsapp-panel">
      <div className="row">
        <div className="field" style={{ flex: 2, minWidth: 180 }}>
          <label htmlFor="wa-tpl">{t("whatsapp.template")}</label>
          <select id="wa-tpl" className="select" value={key} onChange={(e) => { setKey(e.target.value); setText(null); }}>
            {keys.map((k) => (
              <option key={k} value={k}>
                {t(`whatsapp.keys.${k}`, { defaultValue: k })}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ flex: 1, minWidth: 120 }}>
          <label htmlFor="wa-lang">{t("auth.language")}</label>
          <select id="wa-lang" className="select" value={lang} onChange={(e) => { setLang(e.target.value as "ar" | "en"); setText(null); }}>
            <option value="ar">العربية</option>
            <option value="en">English</option>
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="wa-text">{t("whatsapp.message")}</label>
        <textarea id="wa-text" className="input" rows={6} dir={lang === "ar" ? "rtl" : "ltr"} value={body} onChange={(e) => setText(e.target.value)} style={{ paddingBlock: "var(--sp-2)" }} />
      </div>
      {missing.length > 0 && <p className="muted">{t("whatsapp.missingVars", { vars: missing.join(", ") })}</p>}
      <RedFlagNotice text={body} />
      {number.ok ? (
        <a className="btn btn-primary" href={whatsappLink(number.digits, body)} target="_blank" rel="noopener noreferrer" onClick={logIt} data-testid="wa-open">
          {t("whatsapp.open")}
        </a>
      ) : (
        <p className="alert alert-warn">{t(`whatsapp.numberProblem.${number.reason}`)}</p>
      )}
      <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {t("whatsapp.logNote")}
      </p>
    </div>
  );
}

/**
 * The quick log form (under 30 seconds on a phone): channel, what happened, optional next step with due date.
 * Creates the interaction, a visit record for visits, and a follow up task, all offline.
 */
export function QuickLog({ partyId: fixedParty, defaultChannel = "visit", plannedVisitId, onDone }: { partyId?: string; defaultChannel?: (typeof CHANNELS)[number]; plannedVisitId?: string; onDone?: (partyId: string) => void }) {
  const { t } = useTranslation();
  const { sync, me } = useApp();
  const [partyId, setPartyId] = useState<string | null>(fixedParty ?? null);
  const [channel, setChannel] = useState<(typeof CHANNELS)[number]>(defaultChannel);
  const [outcome, setOutcome] = useState<string>("interested");
  const [summary, setSummary] = useState("");
  const [next, setNext] = useState("");
  const [due, setDue] = useState(addDays(today(), 3));
  const [busy, setBusy] = useState(false);
  const summaryRef = useRef<HTMLTextAreaElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!partyId || !summary.trim()) return;
    setBusy(true);
    const occurred = new Date().toISOString();
    const interactionId = uuidv7();
    const draft = { summary: summary.trim(), next: next.trim(), due, outcome, channel };
    setSummary("");
    setNext("");
    await sync.save("interactions", {
      party_id: partyId,
      channel: draft.channel,
      occurred_at: occurred,
      summary: draft.summary,
      outcome: draft.channel === "visit" ? draft.outcome : null,
      next_step: draft.next || null,
      next_step_due: draft.next ? draft.due : null,
      contact_id: null,
      template_key: null,
    }, interactionId);
    if (draft.channel === "visit") {
      let coords: { lat: number; lng: number } | null = null;
      await new Promise<void>((resolve) => {
        if (!navigator.geolocation) return resolve();
        const timer = setTimeout(resolve, 1500);
        navigator.geolocation.getCurrentPosition(
          (p) => {
            coords = { lat: Math.round(p.coords.latitude * 1e5) / 1e5, lng: Math.round(p.coords.longitude * 1e5) / 1e5 };
            clearTimeout(timer);
            resolve();
          },
          () => {
            clearTimeout(timer);
            resolve();
          },
          { timeout: 1500, maximumAge: 600_000 },
        );
      });
      const c = coords as { lat: number; lng: number } | null;
      // A planned visit is completed in place; otherwise a new visit record is made.
      await sync.save(
        "visits",
        { party_id: partyId, status: "done", checked_in_at: occurred, outcome: draft.outcome as never, interaction_id: interactionId, planned_for: plannedVisitId ? undefined : today(), lat: c?.lat ?? null, lng: c?.lng ?? null },
        plannedVisitId ?? uuidv7(),
      );
    }
    if (draft.next) await sync.save("tasks", { title: draft.next, due_date: draft.due, linked_table: "parties", linked_id: partyId, owner_user_id: me?.id ?? null, status: "open", priority: "normal" });
    setBusy(false);
    onDone?.(partyId);
    if (!fixedParty) setPartyId(null);
  };

  return (
    <form className="stack" onSubmit={submit} aria-label={t("crm.logTitle")} data-testid="quick-log">
      {!fixedParty && (
        <div className="field">
          <span style={{ fontWeight: 500, fontSize: "var(--fs-sm)" }}>{t("crm.party")}</span>
          <PartyPicker value={partyId} onChange={setPartyId} />
        </div>
      )}
      <div className="segmented" role="group" aria-label={t("crm.channel")} style={{ flexWrap: "wrap" }}>
        {(["visit", "call", "whatsapp", "meeting", "note"] as const).map((c) => (
          <button key={c} type="button" aria-pressed={channel === c} onClick={() => setChannel(c)}>
            {t(`crm.channels.${c}`)}
          </button>
        ))}
      </div>
      {channel === "visit" && (
        <div className="field">
          <label htmlFor="ql-outcome">{t("crm.outcome")}</label>
          <select id="ql-outcome" className="select" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            {(["interested", "follow_up", "sample_given", "order", "not_interested", "not_available"] as const).map((o) => (
              <option key={o} value={o}>
                {t(`crm.outcomes.${o}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor="ql-summary">{t("crm.whatHappened")}</label>
        <textarea id="ql-summary" ref={summaryRef} className="input" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} style={{ paddingBlock: "var(--sp-2)" }} required />
      </div>
      <RedFlagNotice text={summary + " " + next} />
      <div className="row">
        <div className="field" style={{ flex: 2, minWidth: 180 }}>
          <label htmlFor="ql-next">
            {t("crm.nextStep")} <span className="muted">({t("common.optional")})</span>
          </label>
          <input id="ql-next" className="input" value={next} onChange={(e) => setNext(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 140 }}>
          <label htmlFor="ql-due">{t("crm.due")}</label>
          <input id="ql-due" className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} disabled={!next.trim()} />
        </div>
      </div>
      <button className="btn btn-primary" disabled={busy || !partyId || !summary.trim()}>
        {t("crm.saveLog")}
      </button>
    </form>
  );
}
