import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp, useLive } from "../state/app.js";
import { api, ApiError, OfflineError } from "../lib/api.js";
import { partyName, useContacts, useParties, useParty, useScreeningIndex, useTimeline, type TimelineItem } from "../lib/data.js";
import { formatDate, formatDateTime } from "../lib/format.js";
import { can } from "../../../shared/permissions.js";
import type { CommentRecord, InteractionRecord, ScreeningRecord, TaskRecord, VisitRecord } from "../../../shared/sync.js";
import { QuickLog, RedFlagNotice, ScreeningBadge, WhatsAppPanel } from "../components/crm.js";
import { Icon } from "../components/Icon.js";

type Panel = "none" | "log" | "whatsapp" | "contact";

export function PartyDetailPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const { prefs, me, offline, toast, sync } = useApp();
  const party = useParty(id);
  const contacts = useContacts(id);
  const timeline = useTimeline(id);
  const screens = useScreeningIndex();
  const parties = useParties();
  const [panel, setPanel] = useState<Panel>("none");
  const [screening, setScreening] = useState(false);

  if (party === undefined) return <div className="skeleton" style={{ height: 200 }} />;
  if (party === null) return <p className="empty">{t("errors.notFound")}</p>;
  const sc = screens.get(id);
  const referrer = parties.find((p) => p.id === party.referred_by_party_id);
  const referred = parties.filter((p) => p.referred_by_party_id === id);

  const screenNow = async () => {
    setScreening(true);
    try {
      // Push local changes first: the server screens the names it has (a person added a minute ago must be included).
      await sync.sync();
      if (sync.getStatus().pending > 0) throw new OfflineError();
      const r = await api<{ result: string }>(`/api/parties/${id}/screen`, { method: "POST", body: {} });
      await sync.sync();
      toast(t(`screening.result.${r.result}`));
    } catch (e) {
      toast(e instanceof OfflineError ? t("screening.needsConnection") : e instanceof ApiError ? e.message : t("errors.generic"));
    } finally {
      setScreening(false);
    }
  };

  return (
    <div className="stack">
      <header className="card stack" style={{ gap: "var(--sp-2)" }}>
        <div className="page-head" style={{ marginBottom: 0 }}>
          <div>
            <h1 data-testid="party-title">{partyName(party, prefs.language)}</h1>
            {party.name_ar && prefs.language !== "ar" && (
              <div lang="ar" dir="rtl" className="muted">
                {party.name_ar}
              </div>
            )}
            {prefs.language === "ar" && party.name_ar && <div className="muted">{party.legal_name}</div>}
          </div>
          <Link href={`/parties/${id}/edit`} className="btn btn-sm">
            {t("crm.edit")}
          </Link>
        </div>
        <div className="row" style={{ gap: "var(--sp-2)" }}>
          {party.types.map((x) => (
            <span key={x} className="badge badge-muted">
              {t(`crm.types.${x}`)}
            </span>
          ))}
          {party.sales_stage && <span className="badge badge-info">{t(`crm.salesStages.${party.sales_stage}`)}</span>}
          {party.supplier_stage && <span className="badge badge-info">{t(`crm.supplierStages.${party.supplier_stage}`)}</span>}
          <ScreeningBadge status={sc?.status ?? "unscreened"} />
          {party.tags.map((x) => (
            <span key={x} className="badge badge-muted">
              #{x}
            </span>
          ))}
        </div>
        {(party.area || party.whatsapp || party.phones.length > 0 || referrer || referred.length > 0) && (
        <dl className="kv" style={{ fontSize: "var(--fs-sm)" }}>
          {party.area && (
            <>
              <dt>{t("crm.area")}</dt>
              <dd>{[party.area, party.city].filter(Boolean).join(", ")}</dd>
            </>
          )}
          {(party.whatsapp || party.phones.length > 0) && (
            <>
              <dt>{t("crm.phones")}</dt>
              <dd dir="ltr" style={{ textAlign: "start" }}>
                {[party.whatsapp, ...party.phones].filter(Boolean).join(", ")}
              </dd>
            </>
          )}
          {referrer && (
            <>
              <dt>{t("crm.referredBy")}</dt>
              <dd>
                <Link href={`/parties/${referrer.id}`}>{partyName(referrer, prefs.language)}</Link>
              </dd>
            </>
          )}
          {referred.length > 0 && (
            <>
              <dt>{t("crm.referred")}</dt>
              <dd>
                {referred.map((r) => (
                  <Link key={r.id} href={`/parties/${r.id}`} style={{ marginInlineEnd: "var(--sp-2)" }}>
                    {partyName(r, prefs.language)}
                  </Link>
                ))}
              </dd>
            </>
          )}
        </dl>
        )}
        {party.notes && <p style={{ whiteSpace: "pre-wrap", margin: 0, fontSize: "var(--fs-sm)" }}>{party.notes}</p>}
        <div className="row" style={{ gap: "var(--sp-2)" }}>
          <button className="btn btn-primary btn-sm" onClick={() => setPanel(panel === "log" ? "none" : "log")} aria-expanded={panel === "log"}>
            <Icon name="plus" /> {t("crm.logInteraction")}
          </button>
          <button className="btn btn-sm" onClick={() => setPanel(panel === "whatsapp" ? "none" : "whatsapp")} aria-expanded={panel === "whatsapp"}>
            {t("whatsapp.button")}
          </button>
          <button className="btn btn-sm" onClick={() => setPanel(panel === "contact" ? "none" : "contact")} aria-expanded={panel === "contact"}>
            {t("crm.addContact")}
          </button>
          {can(me?.role, "screenings", "create") && (
            <button className="btn btn-sm" onClick={() => void screenNow()} disabled={screening || offline} data-testid="screen-now">
              {t("screening.screenNow")}
            </button>
          )}
        </div>
      </header>

      {panel === "log" && (
        <section className="card">
          <QuickLog partyId={id} defaultChannel="call" onDone={() => setPanel("none")} />
        </section>
      )}
      {panel === "whatsapp" && (
        <section className="card">
          <WhatsAppPanel party={party} onDone={() => setPanel("none")} />
        </section>
      )}
      {panel === "contact" && (
        <section className="card">
          <ContactForm partyId={id} onDone={() => setPanel("none")} />
        </section>
      )}

      {contacts.length > 0 && (
        <section className="card">
          <h2>{t("crm.contacts")}</h2>
          <ul className="list">
            {contacts.map((c) => (
              <li key={c.id}>
                <div className="grow">
                  <div>
                    {c.name} {c.is_decision_maker ? <span className="badge badge-info">{t("crm.decisionMaker")}</span> : null}
                  </div>
                  <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                    {[c.role, c.whatsapp, ...c.phones].filter(Boolean).join(" · ")}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card stack">
        <h2>{t("crm.timeline")}</h2>
        <CommentBox partyId={id} />
        {timeline.length === 0 ? <p className="muted">{t("crm.timelineEmpty")}</p> : <Timeline items={timeline} />}
      </section>
    </div>
  );
}

function ContactForm({ partyId, onDone }: { partyId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const { sync } = useApp();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [wa, setWa] = useState("");
  const [dm, setDm] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await sync.save("contacts", { party_id: partyId, name: name.trim(), role: role.trim() || null, whatsapp: wa.trim() || null, phones: [], is_decision_maker: dm ? 1 : 0 });
    onDone();
  };
  return (
    <form className="stack" onSubmit={submit} aria-label={t("crm.addContact")}>
      <div className="row">
        <div className="field" style={{ flex: 2, minWidth: 180 }}>
          <label htmlFor="cf-name">{t("crm.contactName")}</label>
          <input id="cf-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 140 }}>
          <label htmlFor="cf-role">{t("crm.role")}</label>
          <input id="cf-role" className="input" value={role} onChange={(e) => setRole(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="cf-wa">{t("crm.whatsapp")}</label>
        <input id="cf-wa" className="input" dir="ltr" inputMode="tel" value={wa} onChange={(e) => setWa(e.target.value)} />
      </div>
      <label className="row" style={{ gap: "var(--sp-2)" }}>
        <input type="checkbox" checked={dm} onChange={(e) => setDm(e.target.checked)} /> {t("crm.decisionMaker")}
      </label>
      <button className="btn btn-primary" disabled={!name.trim()}>
        {t("common.save")}
      </button>
    </form>
  );
}

function CommentBox({ partyId }: { partyId: string }) {
  const { t } = useTranslation();
  const { sync, me } = useApp();
  const [body, setBody] = useState("");
  const [handoff, setHandoff] = useState(false);
  const [users, setUsers] = useState<{ id: string; displayName: string }[]>([]);
  useEffect(() => {
    api<{ users: { id: string; displayName: string }[] }>("/api/users")
      .then((r) => setUsers(r.users))
      .catch(() => setUsers([]));
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    const mentions = users.filter((u) => u.id !== me?.id && body.includes(`@${u.displayName.split(" ")[0]}`)).map((u) => u.id);
    const text = body.trim();
    setBody("");
    await sync.save("comments", { record_table: "parties", record_id: partyId, body: text, mentions, is_handoff: handoff ? 1 : 0 });
    setHandoff(false);
  };
  return (
    <form className="stack" style={{ gap: "var(--sp-2)" }} onSubmit={submit} aria-label={t("crm.comment")}>
      <textarea className="input" rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("crm.commentPlaceholder")} aria-label={t("crm.comment")} style={{ paddingBlock: "var(--sp-2)" }} />
      <RedFlagNotice text={body} />
      <div className="row" style={{ justifyContent: "space-between" }}>
        <label className="row" style={{ gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
          <input type="checkbox" checked={handoff} onChange={(e) => setHandoff(e.target.checked)} /> {t("crm.markHandoff")}
        </label>
        <button className="btn btn-sm" disabled={!body.trim()}>
          {t("crm.postComment")}
        </button>
      </div>
    </form>
  );
}

function Timeline({ items }: { items: TimelineItem[] }) {
  const { t } = useTranslation();
  const { prefs, localDb } = useApp();
  const pending = useLive(async () => new Set((await localDb.outbox.toArray()).map((o) => o.id)), [], new Set<string>());
  return (
    <ul className="list" data-testid="timeline">
      {items.map((it) => {
        let title: string;
        let body: string | null;
        if (it.kind === "interaction") {
          const r = it.record as InteractionRecord;
          title = `${t(`crm.channels.${r.channel}`)}${r.outcome && r.channel === "visit" ? `: ${t(`crm.outcomes.${r.outcome}`, { defaultValue: r.outcome })}` : ""}`;
          body = [r.summary, r.next_step && `${t("crm.nextStep")}: ${r.next_step}${r.next_step_due ? ` (${formatDate(r.next_step_due, prefs)})` : ""}`].filter(Boolean).join("\n");
        } else if (it.kind === "visit") {
          const r = it.record as VisitRecord;
          title = `${t("crm.channels.visit")} · ${t(`visits.status.${r.status}`)}`;
          body = r.notes;
        } else if (it.kind === "task") {
          const r = it.record as TaskRecord;
          title = `${t("nav.tasks")}: ${r.title}`;
          body = r.due_date ? `${t("crm.due")}: ${formatDate(r.due_date, prefs)} · ${t(`tasks.statuses.${r.status}`)}` : t(`tasks.statuses.${r.status}`);
        } else if (it.kind === "comment") {
          const r = it.record as CommentRecord;
          title = r.is_handoff ? t("crm.handoff") : t("crm.comment");
          body = r.body;
        } else {
          const r = it.record as ScreeningRecord;
          title = `${t("screening.title")}: ${t(`screening.result.${r.result}`)}${r.decision ? ` · ${t(`screening.decision.${r.decision}`)}` : ""}`;
          body = r.decision_reason;
        }
        return (
          <li key={`${it.kind}-${it.id}`} style={{ alignItems: "flex-start" }}>
            <div className="grow">
              <div className="row" style={{ gap: "var(--sp-2)" }}>
                <strong style={{ fontSize: "var(--fs-sm)" }}>{title}</strong>
                <span className="muted" style={{ fontSize: "var(--fs-xs)" }}>
                  {formatDateTime(it.at, prefs)}
                </span>
                {pending.has(it.id) && <span className="badge badge-info">{t("tasks.notSynced")}</span>}
              </div>
              {body && <div style={{ whiteSpace: "pre-wrap", fontSize: "var(--fs-sm)" }}>{body}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
