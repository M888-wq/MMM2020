import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useApp, useLive } from "../state/app.js";
import { api } from "../lib/api.js";
import { formatDate } from "../lib/format.js";
import { Icon } from "../components/Icon.js";
import { alertText } from "../lib/alerts.js";
import type { TaskRecord } from "../../../shared/sync.js";

interface Alert {
  code: string;
  message: string;
  severity: "warn" | "danger";
  params?: Record<string, string>;
}

export function HomePage() {
  const { t } = useTranslation();
  const { me, localDb, prefs, offline } = useApp();
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const today = new Date().toISOString().slice(0, 10);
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

  useEffect(() => {
    if (offline) return;
    api<{ alerts: Alert[] }>("/api/alerts")
      .then((r) => setAlerts(r.alerts))
      .catch(() => setAlerts(null));
  }, [offline]);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("home.greeting", { name: me?.displayName ?? "" })}</h1>
      </div>

      {offline && (
        <div className="alert alert-warn" role="status">
          <Icon name="cloudOff" />
          <p>{t("errors.offline")}</p>
        </div>
      )}

      <section className="card" aria-labelledby="alerts-h">
        <h2 id="alerts-h">{t("home.alerts")}</h2>
        <div className="stack" style={{ gap: "var(--sp-2)" }}>
          {/* Fixed reminder until the partnership agreement tracker exists (SPEC 6.3). */}
          <div className="alert alert-danger">
            <Icon name="alert" />
            <p>{t("home.agreementMissing")}</p>
          </div>
          {alerts?.map((a) => (
            <div key={a.code + a.message} className={`alert alert-${a.severity}`} data-testid="alert">
              <Icon name="alert" />
              <p>{alertText(t, a)}</p>
            </div>
          ))}
          {alerts && alerts.length === 0 && <p className="muted">{t("home.noAlerts")}</p>}
        </div>
      </section>

      <div className="grid">
        <section className="card" aria-labelledby="tasks-h">
          <div className="page-head" style={{ marginBottom: "var(--sp-2)" }}>
            <h2 id="tasks-h" style={{ margin: 0 }}>{t("home.myTasks")}</h2>
            <Link href="/tasks?new=1" className="btn btn-sm">
              <Icon name="plus" /> {t("tasks.new")}
            </Link>
          </div>
          {tasks.length === 0 ? (
            <p className="muted">{t("home.noTasks")}</p>
          ) : (
            <ul className="list">
              {tasks.slice(0, 6).map((task) => (
                <li key={task.id}>
                  <span className="grow">{task.title}</span>
                  {task.due_date && (
                    <span className={`badge ${task.due_date < today ? "badge-danger" : task.due_date === today ? "badge-warn" : "badge-muted"}`}>
                      {formatDate(task.due_date, prefs)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="next-h">
          <h2 id="next-h">{t("home.comingNext")}</h2>
          <p className="muted">{t("home.comingNextBody")}</p>
        </section>
      </div>
    </div>
  );
}
