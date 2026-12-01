import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { api } from "../lib/api.js";
import { alertText } from "../lib/alerts.js";
import { formatBytes, formatDateTime, formatNumber } from "../lib/format.js";

interface Health {
  instance: string;
  version: string;
  uptimeSeconds: number;
  memory: { rssBytes: number };
  disk: { freeBytes: number; totalBytes: number } | null;
  backups: {
    lastSnapshot: { at: string; status: string } | null;
    archives: { destination: string; lastOkAt: string | null; lastStatus: string; lastError: string | null }[];
    alerts: { code: string; message: string; params?: Record<string, string> }[];
  };
  devices: { id: string; label: string; user: string; lastSeenAt: string; lastSyncAt: string | null; revokedAt: string | null }[];
}

function statusBadge(s: string) {
  return s === "ok" ? "badge-ok" : s === "failed" ? "badge-danger" : "badge-warn";
}

export function HealthPage() {
  const { t } = useTranslation();
  const { prefs, toast } = useApp();
  const [h, setH] = useState<Health | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void api<Health>("/api/health").then(setH).catch(() => setH(null)), []);
  useEffect(load, [load]);

  const backupNow = async () => {
    setBusy(true);
    try {
      await api("/api/backups/run", { method: "POST", body: {} });
      toast(t("health.backupDone"));
    } finally {
      setBusy(false);
      load();
    }
  };

  if (!h) return <div className="skeleton" style={{ height: 240 }} />;
  const hours = h.uptimeSeconds / 3600;
  const statusLabel = (s: string) => t(`health.status.${s in { ok: 1, failed: 1, running: 1 } ? s : "never"}`);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("health.title")}</h1>
        <button className="btn btn-primary" onClick={() => void backupNow()} disabled={busy}>
          {t("health.runBackup")}
        </button>
      </div>
      <div className="grid">
        <section className="card" aria-labelledby="srv-h">
          <h2 id="srv-h">{t("health.server")}</h2>
          <dl className="kv">
            <dt>{t("health.uptime", { value: "" }).trim()}</dt>
            <dd className="num">{formatNumber(hours, prefs, { maximumFractionDigits: 1 })} h</dd>
            <dt>{t("health.memory")}</dt>
            <dd className="num">{formatBytes(h.memory.rssBytes, prefs)}</dd>
            <dt>{t("health.disk")}</dt>
            <dd className="num">{h.disk ? formatBytes(h.disk.freeBytes, prefs) : t("common.missing")}</dd>
            <dt>{t("health.remote")}</dt>
            <dd>{t("health.lanOnly")}</dd>
          </dl>
        </section>
        <section className="card" aria-labelledby="bk-h">
          <h2 id="bk-h">{t("health.backups")}</h2>
          <dl className="kv">
            <dt>{t("health.lastSnapshot")}</dt>
            <dd>
              {h.backups.lastSnapshot ? (
                <>
                  <span className={`badge ${statusBadge(h.backups.lastSnapshot.status)}`}>{statusLabel(h.backups.lastSnapshot.status)}</span> {formatDateTime(h.backups.lastSnapshot.at, prefs)}
                </>
              ) : (
                <span className="badge badge-warn">{statusLabel("never")}</span>
              )}
            </dd>
            <dt>{t("health.offLaptop")}</dt>
            <dd>
              {h.backups.archives.length === 0 && <span className="badge badge-danger">{t("health.noDestinations")}</span>}
              {h.backups.archives.map((a) => (
                <div key={a.destination}>
                  <span className={`badge ${statusBadge(a.lastStatus)}`}>{statusLabel(a.lastStatus)}</span> <span className="mono" dir="ltr">{a.destination}</span>
                  {a.lastOkAt && <div className="muted">{formatDateTime(a.lastOkAt, prefs)}</div>}
                </div>
              ))}
            </dd>
          </dl>
          {h.backups.alerts.map((a) => (
            <div key={a.code + a.message} className="alert alert-warn" style={{ marginTop: "var(--sp-2)" }}>
              <p>{alertText(t, a)}</p>
            </div>
          ))}
        </section>
      </div>
      <section className="card" aria-labelledby="devh">
        <h2 id="devh">{t("health.devices")}</h2>
        <ul className="list">
          {h.devices.map((d) => (
            <li key={d.id}>
              <div className="grow">
                {d.user}: {d.label} {d.revokedAt && <span className="badge badge-muted">{t("settings.revoked")}</span>}
                <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                  {t("settings.lastSync", { when: d.lastSyncAt ? formatDateTime(d.lastSyncAt, prefs) : t("common.never") })}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
