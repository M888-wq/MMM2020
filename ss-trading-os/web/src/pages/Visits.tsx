import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp, useLive } from "../state/app.js";
import type { VisitRecord } from "../../../shared/sync.js";
import { addDays, partyName, today, useParties } from "../lib/data.js";
import { formatDate } from "../lib/format.js";
import { PartyPicker, QuickLog } from "../components/crm.js";

/** Field visit planner (brief 8.2): log a visit in under 30 seconds, plan the next visits, all offline. */
export function VisitsPage() {
  const { t } = useTranslation();
  const { localDb, prefs, sync, toast } = useApp();
  const parties = useParties();
  const [day, setDay] = useState(today());
  const planned = useLive(() => localDb.visits.where("status").equals("planned").toArray(), [], [] as VisitRecord[]);
  const done = useLive(() => localDb.visits.where("planned_for").equals(day).filter((v) => v.status === "done").toArray(), [day], [] as VisitRecord[]);
  const [loggingFor, setLoggingFor] = useState<VisitRecord | null>(null);
  const [planParty, setPlanParty] = useState<string | null>(null);
  const [planDay, setPlanDay] = useState(addDays(today(), 1));
  const name = (id: string) => partyName(parties.find((p) => p.id === id), prefs.language);
  const dayPlan = planned.filter((v) => v.planned_for === day);
  const overdue = planned.filter((v) => v.planned_for && v.planned_for < today());

  const plan = async (e: FormEvent) => {
    e.preventDefault();
    if (!planParty) return;
    await sync.save("visits", { party_id: planParty, planned_for: planDay, status: "planned" });
    setPlanParty(null);
    toast(t("visits.planned"));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("visits.title")}</h1>
      </div>

      <section className="card" aria-labelledby="log-h">
        <h2 id="log-h">{loggingFor ? t("visits.logFor", { name: name(loggingFor.party_id) }) : t("visits.logNow")}</h2>
        {loggingFor ? (
          <QuickLog
            partyId={loggingFor.party_id}
            plannedVisitId={loggingFor.id}
            onDone={() => {
              setLoggingFor(null);
              toast(t("visits.logged"));
            }}
          />
        ) : (
          <QuickLog onDone={() => toast(t("visits.logged"))} />
        )}
      </section>

      <section className="card stack" aria-labelledby="plan-h">
        <div className="page-head" style={{ marginBottom: 0 }}>
          <h2 id="plan-h" style={{ margin: 0 }}>
            {t("visits.plan")}
          </h2>
          <input className="input" type="date" style={{ width: "auto" }} value={day} onChange={(e) => setDay(e.target.value)} aria-label={t("visits.day")} />
        </div>
        {overdue.length > 0 && day === today() && <p className="badge badge-warn">{t("visits.overdue", { count: overdue.length })}</p>}
        {dayPlan.length === 0 && done.length === 0 ? (
          <p className="muted">{t("visits.nothingPlanned")}</p>
        ) : (
          <ul className="list" data-testid="visit-plan">
            {[...overdue.filter(() => day === today()), ...dayPlan].map((v) => (
              <li key={v.id}>
                <Link href={`/parties/${v.party_id}`} className="grow">
                  {name(v.party_id)}
                </Link>
                {v.planned_for && v.planned_for < day && <span className="badge badge-warn">{formatDate(v.planned_for, prefs)}</span>}
                <button className="btn btn-sm btn-primary" onClick={() => setLoggingFor(v)}>
                  {t("visits.checkIn")}
                </button>
                <button className="btn btn-sm" onClick={() => void sync.save("visits", { status: "skipped" }, v.id)}>
                  {t("visits.skip")}
                </button>
              </li>
            ))}
            {done.map((v) => (
              <li key={v.id}>
                <span className="grow">{name(v.party_id)}</span>
                <span className="badge badge-ok">{v.outcome ? t(`crm.outcomes.${v.outcome}`) : t("visits.status.done")}</span>
              </li>
            ))}
          </ul>
        )}
        <form className="row" onSubmit={plan} aria-label={t("visits.addToPlan")}>
          <div style={{ flex: 2, minWidth: 220 }}>
            <PartyPicker value={planParty} onChange={setPlanParty} label={t("visits.planWho")} />
          </div>
          <input className="input" type="date" style={{ width: "auto" }} value={planDay} onChange={(e) => setPlanDay(e.target.value)} aria-label={t("visits.day")} />
          <button className="btn" disabled={!planParty}>
            {t("visits.addToPlan")}
          </button>
        </form>
      </section>
    </div>
  );
}
