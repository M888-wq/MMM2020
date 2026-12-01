import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { api, ApiError } from "../lib/api.js";
import { formatDateTime } from "../lib/format.js";
import { can, ROLES, type Role } from "../../../shared/permissions.js";
import type { Language } from "../i18n/index.js";

interface Device {
  id: string;
  label: string;
  last_seen_at: string;
  last_sync_at: string | null;
  revoked_at: string | null;
}

const ZONES = ["Asia/Damascus", "Asia/Beirut", "America/Los_Angeles", "UTC"];

export function SettingsPage() {
  const { t } = useTranslation();
  const { me, prefs, updatePrefs, toast, offline, signOut, syncStatus } = useApp();
  const [devices, setDevices] = useState<{ devices: Device[]; currentDeviceId: string | null; recoveryCodesLeft: number } | null>(null);

  const loadDevices = useCallback(() => {
    if (offline) return;
    api<typeof devices>("/api/me/devices").then(setDevices).catch(() => setDevices(null));
  }, [offline]);
  useEffect(loadDevices, [loadDevices]);

  const save = async (p: Parameters<typeof updatePrefs>[0]) => {
    await updatePrefs(p).catch(() => undefined);
    toast(t("settings.saved"));
  };

  const revoke = async (d: Device) => {
    if (!window.confirm(t("settings.signOutDeviceConfirm", { label: d.label }))) return;
    await api(`/api/devices/${d.id}/revoke`, { method: "POST", body: {} });
    if (d.id === devices?.currentDeviceId) await signOut();
    else loadDevices();
  };

  const doSignOut = async () => {
    if (syncStatus.pending > 0 && !window.confirm(t("auth.signOutPending", { count: syncStatus.pending }))) return;
    await signOut();
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t("settings.title")}</h1>
        <button className="btn btn-danger btn-sm" onClick={() => void doSignOut()}>
          {t("common.signOut")}
        </button>
      </div>

      <section className="card stack" aria-labelledby="pref-h">
        <h2 id="pref-h">{t("settings.preferences")}</h2>
        <div className="field">
          <span id="lang-l" className="field-label" style={{ fontWeight: 500, fontSize: "var(--fs-sm)" }}>{t("auth.language")}</span>
          <div className="segmented" role="group" aria-labelledby="lang-l">
            {(["ar", "en"] as Language[]).map((l) => (
              <button key={l} type="button" lang={l} aria-pressed={prefs.language === l} onClick={() => void save({ language: l })}>
                {l === "ar" ? "العربية" : "English"}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span id="digits-l" style={{ fontWeight: 500, fontSize: "var(--fs-sm)" }}>{t("settings.digits")}</span>
          <div className="segmented" role="group" aria-labelledby="digits-l">
            <button type="button" aria-pressed={prefs.digits === "latn"} onClick={() => void save({ digits: "latn" })}>
              {t("settings.digitsLatn")}
            </button>
            <button type="button" aria-pressed={prefs.digits === "arab"} onClick={() => void save({ digits: "arab" })}>
              {t("settings.digitsArab")}
            </button>
          </div>
        </div>
        <div className="field">
          <span id="theme-l" style={{ fontWeight: 500, fontSize: "var(--fs-sm)" }}>{t("settings.theme")}</span>
          <div className="segmented" role="group" aria-labelledby="theme-l">
            <button type="button" aria-pressed={me?.theme === "dark"} onClick={() => void save({ theme: "dark" })}>
              {t("settings.themeDark")}
            </button>
            <button type="button" aria-pressed={me?.theme === "light"} onClick={() => void save({ theme: "light" })}>
              {t("settings.themeLight")}
            </button>
          </div>
        </div>
        <div className="field" style={{ maxWidth: 320 }}>
          <label htmlFor="tz">{t("settings.timeZone")}</label>
          <select id="tz" className="select" value={prefs.timeZone} onChange={(e) => void save({ timeZone: e.target.value })}>
            {[...new Set([prefs.timeZone, ...ZONES])].map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="card stack" aria-labelledby="dev-h">
        <h2 id="dev-h">{t("settings.devices")}</h2>
        {devices && <p className="muted">{t("settings.recoveryLeft", { count: devices.recoveryCodesLeft })}</p>}
        {devices ? (
          <ul className="list">
            {devices.devices.map((d) => (
              <li key={d.id}>
                <div className="grow">
                  <div>
                    {d.label} {d.id === devices.currentDeviceId && <span className="badge badge-info">{t("settings.thisDevice")}</span>}{" "}
                    {d.revoked_at && <span className="badge badge-muted">{t("settings.revoked")}</span>}
                  </div>
                  <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
                    {t("settings.lastSeen", { when: formatDateTime(d.last_seen_at, prefs) })}
                    {" · "}
                    {t("settings.lastSync", { when: d.last_sync_at ? formatDateTime(d.last_sync_at, prefs) : t("common.never") })}
                  </div>
                </div>
                {!d.revoked_at && (
                  <button className="btn btn-sm btn-danger" onClick={() => void revoke(d)}>
                    {t("settings.signOutDevice")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="skeleton" style={{ height: 56 }} />
        )}
      </section>

      {can(me?.role, "invites", "create") && <InviteCard />}
    </div>
  );
}

function InviteCard() {
  const { t } = useTranslation();
  const { prefs } = useApp();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("partner");
  const [result, setResult] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setResult(await api<{ url: string; expiresAt: string }>("/api/invites", { method: "POST", body: { role, displayName: name } }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errors.generic"));
    }
  };
  return (
    <section className="card stack" aria-labelledby="inv-h">
      <h2 id="inv-h">{t("settings.invite")}</h2>
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <div className="field" style={{ flex: 2, minWidth: 200 }}>
            <label htmlFor="inv-name">{t("settings.inviteName")}</label>
            <input id="inv-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1, minWidth: 160 }}>
            <label htmlFor="inv-role">{t("settings.inviteRole")}</label>
            <select id="inv-role" className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`settings.roles.${r}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {error && <p className="error" role="alert" style={{ color: "var(--c-danger)" }}>{error}</p>}
        <button className="btn btn-primary" disabled={!name.trim()}>
          {t("settings.inviteCreate")}
        </button>
      </form>
      {result && (
        <div className="alert alert-ok">
          <p>
            {t("settings.inviteLink", { when: formatDateTime(result.expiresAt, prefs) })}
            <br />
            <code className="mono" dir="ltr" style={{ wordBreak: "break-all" }}>{result.url}</code>
          </p>
        </div>
      )}
    </section>
  );
}
