import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { Tilt } from "../components/Tilt.js";
import { useApp, useLive } from "../state/app.js";
import { api } from "../lib/api.js";
import { formatDate, formatDateTime, type FormatPrefs } from "../lib/format.js";

const formatDateLong = (p: FormatPrefs) =>
  new Intl.DateTimeFormat(p.language === "ar" ? `ar-SY-u-nu-${p.digits}` : `en-US-u-nu-${p.digits}`, { dateStyle: "full", timeZone: p.timeZone, calendar: "gregory" }).format(new Date());
import { partyName, today, useParties } from "../lib/data.js";
import { Icon } from "../components/Icon.js";
import { navItems } from "../components/AppShell.js";
import { alertText } from "../lib/alerts.js";
import type { TaskRecord, VisitRecord } from "../../../shared/sync.js";
import { can } from "../../../shared/permissions.js";
import { usd, isStale, useMarketPrices, useStaleDays } from "../lib/numbers.js";

interface CashSummary {
  rateType: string;
  rates: Record<string, { rate: string; rate_date: string } | null>;
  totalUsdAtRate: number | null;
  missingRateFor: string[];
  inTransit: { bookUsd: number };
  monthToDate: { expenses: number } | null;
  accounts: unknown[];
}

/** Command Center KPIs (SPEC 6.3): cash valued at the parallel rate with the rate date shown, money in transit, spend this month. */
function CashCard() {
  const { t } = useTranslation();
  const { prefs, offline } = useApp();
  const [s, setS] = useState<CashSummary | null>(null);
  const prices = useMarketPrices();
  const staleDays = useStaleDays();
  const stalePrices = prices.filter((p) => !p.deleted_at && isStale(p.observed_on, staleDays)).length;
  useEffect(() => {
    if (!offline) api<CashSummary>("/api/money/summary?rateType=parallel").then(setS).catch(() => setS(null));
  }, [offline]);
  if (!s) return null;
  const rateDates = Object.entries(s.rates)
    .filter(([, r]) => r)
    .map(([c, r]) => `${c} ${formatDate(r!.rate_date, prefs)}`)
    .join(" · ");
  return (
    <section className="card" aria-labelledby="cash-kpi-h">
      <div className="page-head" style={{ marginBottom: "var(--sp-2)" }}>
        <h2 id="cash-kpi-h" style={{ margin: 0 }}>
          {t("numbers.money.cash")}
        </h2>
        <Link href="/money" className="btn btn-sm">
          {t("home.open")}
        </Link>
      </div>
      <div className="tilt-row">
        <Tilt className="kpi">
          <span className="muted">{t("numbers.home.cashAtParallel")}</span>
          <span className="kpi-value" data-testid="kpi-cash">
            {s.accounts.length === 0 ? t("numbers.money.noAccounts") : s.totalUsdAtRate === null ? t("numbers.money.totalMissing", { list: s.missingRateFor.join(", ") }) : usd(s.totalUsdAtRate, prefs)}
          </span>
          {rateDates && <span className="muted" style={{ fontSize: "var(--fs-xs)" }}>{t("numbers.home.rateDates", { list: rateDates })}</span>}
        </Tilt>
        <Tilt className="kpi">
          <span className="muted">{t("numbers.money.inTransit")}</span>
          <span className="kpi-value">{usd(s.inTransit.bookUsd, prefs)}</span>
        </Tilt>
        {s.monthToDate && (
          <Tilt className="kpi">
            <span className="muted">{t("numbers.home.spentThisMonth")}</span>
            <span className="kpi-value">{usd(s.monthToDate.expenses, prefs)}</span>
          </Tilt>
        )}
        {stalePrices > 0 && (
          <Tilt className="kpi">
            <span className="muted">{t("numbers.home.stalePrices")}</span>
            <span className="kpi-value">
              <Link href="/prices">{stalePrices}</Link>
            </span>
          </Tilt>
        )}
      </div>
    </section>
  );
}

interface Alert {
  code: string;
  message: string;
  severity: "warn" | "danger";
  params?: Record<string, string>;
}

interface FeedItem {
  seq: number;
  at: string;
  who: string;
  action: string;
  entity: string;
  text: string | null;
  partyId: string | null;
}

interface InboxItem {
  id: string;
  record_table: string;
  record_id: string;
  body: string;
  is_handoff: number;
  created_at: string;
  author: string;
  read_at: string | null;
}

export function HomePage() {
  const { t } = useTranslation();
  const { me, localDb, prefs, offline } = useApp();
  const parties = useParties();
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [feed, setFeed] = useState<FeedItem[] | null>(null);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const day = today();
  const tasks = useLive(
    () =>
      localDb.tasks
        .where("status")
        .equals("open")
        .filter((x) => !x.owner_user_id || x.owner_user_id === me?.id)
        .sortBy("due_date"),
    [me?.id],
    [] as TaskRecord[],
  );
  const visitsToday = useLive(() => localDb.visits.where("planned_for").equals(day).toArray(), [day], [] as VisitRecord[]);
  const dueNow = tasks.filter((x) => x.due_date && x.due_date <= day);
  const later = tasks.filter((x) => !x.due_date || x.due_date > day);
  const name = (id: string | null) => (id ? partyName(parties.find((p) => p.id === id), prefs.language) : "");

  const load = useCallback(() => {
    if (offline) return;
    api<{ alerts: Alert[] }>("/api/alerts").then((r) => setAlerts(r.alerts)).catch(() => setAlerts(null));
    api<{ items: FeedItem[] }>("/api/feed").then((r) => setFeed(r.items)).catch(() => setFeed(null));
    api<{ items: InboxItem[] }>("/api/inbox").then((r) => setInbox(r.items)).catch(() => setInbox([]));
  }, [offline]);
  useEffect(load, [load]);

  const markRead = async (id: string) => {
    await api(`/api/comments/${id}/read`, { method: "POST", body: {} }).catch(() => undefined);
    load();
  };

  const taskRow = (task: TaskRecord) => (
    <li key={task.id}>
      <span className="grow">
        {task.title}
        {task.linked_table === "parties" && task.linked_id && (
          <>
            {" · "}
            <Link href={`/parties/${task.linked_id}`}>{name(task.linked_id)}</Link>
          </>
        )}
      </span>
      {task.due_date && <span className={`badge ${task.due_date < day ? "badge-danger" : task.due_date === day ? "badge-warn" : "badge-muted"}`}>{formatDate(task.due_date, prefs)}</span>}
    </li>
  );

  const unread = inbox.filter((i) => !i.read_at);
  const shortcuts = navItems(t, me?.role)
    .filter((i) => i.href !== "/" && i.group !== "system")
    .slice(0, 8);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{t("nav.home")}</h1>
          <p className="page-sub">{formatDateLong(prefs)}</p>
        </div>
        <div className="page-actions" role="group" aria-label={t("home.quickActions")}>
          <Link href="/visits" className="btn btn-primary">
            <Icon name="plus" /> {t("home.logVisit")}
          </Link>
          {can(me?.role, "expenses", "create") && (
            <Link href="/money" className="btn">
              {t("numbers.expenses.add")}
            </Link>
          )}
          <Link href="/parties/new" className="btn">
            {t("crm.newParty")}
          </Link>
          <Link href="/tasks?new=1" className="btn">
            {t("tasks.new")}
          </Link>
        </div>
      </div>

      {offline && (
        <div className="alert alert-warn" role="status">
          <Icon name="cloudOff" />
          <p>{t("errors.offline")}</p>
        </div>
      )}

      <nav aria-labelledby="jump-h">
        <h2 id="jump-h" className="visually-hidden">
          {t("home.jumpTo")}
        </h2>
        <ul className="quick-grid">
          {shortcuts.map((i) => (
            <li key={i.href}>
              <Link href={i.href} className={`quick-tile nav-group-${i.group}`}>
                <span className="quick-art" aria-hidden>
                  <Icon name={i.icon} />
                </span>
                <span className="quick-label">{i.label}</span>
                <span className="quick-go" aria-hidden>
                  <Icon name="go" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <section className="card" aria-labelledby="alerts-h">
        <h2 id="alerts-h">{t("home.alerts")}</h2>
        <div className="stack" style={{ gap: "var(--sp-2)" }}>
          {alerts?.map((a) => (
            <div key={a.code + a.message} className={`alert alert-${a.severity}`} data-testid="alert" data-code={a.code}>
              <Icon name="alert" />
              <p>
                {alertText(t, a)}{" "}
                {(a.code.startsWith("sdn") || a.code.startsWith("parties_unscreened") || a.code.startsWith("screenings")) && <Link href="/compliance">{t("home.open")}</Link>}
                {a.code.startsWith("rate_") && <Link href="/rates">{t("home.open")}</Link>}
                {a.code === "agreement_unsigned" && <Link href="/partners">{t("home.open")}</Link>}
              </p>
            </div>
          ))}
          {alerts && alerts.length === 0 && <p className="muted">{t("home.noAlerts")}</p>}
        </div>
      </section>

      {can(me?.role, "cash", "read") && <CashCard />}

      <div className="grid">
        <section className="card" aria-labelledby="today-h">
          <h2 id="today-h">{t("home.today")}</h2>
          {visitsToday.length > 0 && (
            <p>
              <Link href="/visits">{t("home.visitsToday", { count: visitsToday.filter((v) => v.status === "planned").length, done: visitsToday.filter((v) => v.status === "done").length })}</Link>
            </p>
          )}
          {dueNow.length === 0 ? <p className="muted">{t("home.nothingDue")}</p> : <ul className="list">{dueNow.map(taskRow)}</ul>}
        </section>

        <section className="card" aria-labelledby="inbox-h">
          <h2 id="inbox-h">
            {t("home.forYou")} {unread.length > 0 && <span className="badge badge-danger num">{unread.length}</span>}
          </h2>
          {inbox.length === 0 ? (
            <p className="muted">{t("home.forYouEmpty")}</p>
          ) : (
            <ul className="list">
              {inbox.slice(0, 6).map((i) => (
                <li key={i.id} style={{ alignItems: "flex-start" }}>
                  <div className="grow">
                    <div style={{ fontSize: "var(--fs-sm)" }}>
                      <strong>{i.author}</strong> {i.is_handoff ? <span className="badge badge-info">{t("crm.handoff")}</span> : null}{" "}
                      {i.record_table === "parties" && <Link href={`/parties/${i.record_id}`}>{name(i.record_id)}</Link>}
                    </div>
                    <div>{i.body}</div>
                  </div>
                  {i.read_at ? (
                    <span className="badge badge-muted">{t("home.seen")}</span>
                  ) : (
                    <button className="btn btn-sm" onClick={() => void markRead(i.id)}>
                      {t("home.markSeen")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid">
        <section className="card" aria-labelledby="tasks-h">
          <div className="page-head" style={{ marginBottom: "var(--sp-2)" }}>
            <h2 id="tasks-h" style={{ margin: 0 }}>
              {t("home.myTasks")}
            </h2>
            <Link href="/tasks?new=1" className="btn btn-sm">
              <Icon name="plus" /> {t("tasks.new")}
            </Link>
          </div>
          {later.length === 0 ? <p className="muted">{t("home.noTasks")}</p> : <ul className="list">{later.slice(0, 8).map(taskRow)}</ul>}
        </section>

        <section className="card" aria-labelledby="feed-h">
          <h2 id="feed-h">{t("home.partnerFeed")}</h2>
          {!feed || feed.length === 0 ? (
            <p className="muted">{offline ? t("errors.offline") : t("home.feedEmpty")}</p>
          ) : (
            <ul className="list" data-testid="partner-feed">
              {feed.slice(0, 10).map((f) => (
                <li key={f.seq} style={{ alignItems: "flex-start" }}>
                  <div className="grow" style={{ fontSize: "var(--fs-sm)" }}>
                    <strong>{f.who}</strong> {t(`feed.${f.entity}`, { defaultValue: f.entity })} · {t(`feed.actions.${f.action.split(".")[0]}`, { defaultValue: f.action })}
                    {f.text && <div>{f.partyId ? <Link href={`/parties/${f.partyId}`}>{f.text}</Link> : f.text}</div>}
                  </div>
                  <span className="muted" style={{ fontSize: "var(--fs-xs)" }}>
                    {formatDateTime(f.at, prefs)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
