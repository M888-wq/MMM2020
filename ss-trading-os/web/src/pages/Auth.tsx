import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { api, ApiError, OfflineError } from "../lib/api.js";
import { useApp, type AuthStatus, type Me } from "../state/app.js";
import { Wallpaper } from "../components/Wallpaper.js";
import type { Language } from "../i18n/index.js";

function errorText(e: unknown, t: (k: string) => string): string {
  if (e instanceof OfflineError) return t("auth.offlineSignIn");
  if (e instanceof ApiError) return e.message;
  return t("errors.generic");
}

function LanguageSwitch() {
  const { prefs, updatePrefs } = useApp();
  return (
    <div className="segmented" role="group" aria-label="Language / اللغة">
      {(["ar", "en"] as Language[]).map((l) => (
        <button key={l} type="button" aria-pressed={prefs.language === l} onClick={() => void updatePrefs({ language: l })} lang={l}>
          {l === "ar" ? "العربية" : "English"}
        </button>
      ))}
    </div>
  );
}

function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="auth-wrap" id="main">
      <Wallpaper />
      <div className="card auth-card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="brand">
            <span className="brand-mark" aria-hidden>
              SS
            </span>
            SS Trading
          </span>
          <LanguageSwitch />
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

function Field(props: { id: string; label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      {props.children}
      {props.hint && (
        <span className="hint" id={`${props.id}-hint`}>
          {props.hint}
        </span>
      )}
      {props.error && (
        <span className="error" role="alert">
          {props.error}
        </span>
      )}
    </div>
  );
}

export function LoginPage() {
  const { t } = useTranslation();
  const { setAuth } = useApp();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ state: AuthStatus; user: Me }>("/api/auth/login", { method: "POST", body: { username, password } });
      await setAuth(r.state);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthFrame title={t("auth.signInTitle")}>
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="username" label={t("auth.username")}>
          <input id="username" className="input" autoComplete="username" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field id="password" label={t("auth.password")} error={error}>
          <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={Boolean(error)} />
        </Field>
        <button className="btn btn-primary btn-block" disabled={busy || !username || !password}>
          {t("auth.signIn")}
        </button>
      </form>
      <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {t("auth.firstTime")}
      </p>
    </AuthFrame>
  );
}

export function InvitePage({ token }: { token: string }) {
  const { t } = useTranslation();
  const { setAuth, prefs } = useApp();
  const [, navigate] = useLocation();
  const [invite, setInvite] = useState<{ displayName: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ displayName: string }>(`/api/auth/invite/${encodeURIComponent(token)}`)
      .then(setInvite)
      .catch((e) => setLoadError(e instanceof ApiError ? t("auth.inviteInvalid") : errorText(e, t)));
  }, [token, t]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/accept", { method: "POST", body: { token, username, password, language: prefs.language } });
      await setAuth("pending_2fa_setup");
      navigate("/2fa/setup");
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <AuthFrame title={t("auth.signInTitle")}><p role="alert">{loadError}</p></AuthFrame>;
  if (!invite) return <AuthFrame title={t("common.loading")}><div className="skeleton" style={{ height: 120 }} /></AuthFrame>;
  return (
    <AuthFrame title={t("auth.inviteTitle", { name: invite.displayName })}>
      <p className="muted">{t("auth.inviteBody")}</p>
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="new-username" label={t("auth.username")}>
          <input id="new-username" className="input" autoComplete="username" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field id="new-password" label={t("auth.password")} hint={t("auth.passwordHint")} error={error}>
          <input id="new-password" className="input" type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="new-password-hint" />
        </Field>
        <button className="btn btn-primary btn-block" disabled={busy || !username || password.length < 12}>
          {t("auth.createAccount")}
        </button>
      </form>
    </AuthFrame>
  );
}

export function TotpSetupPage() {
  const { t } = useTranslation();
  const { setAuth, signOut } = useApp();
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ secret: string; qrSvg: string }>("/api/auth/totp/begin", { method: "POST", body: {} })
      .then(setSetup)
      .catch((e) => setError(errorText(e, t)));
  }, [t]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const r = await api<{ recoveryCodes: string[] }>("/api/auth/totp/confirm", { method: "POST", body: { code } });
      setCodes(r.recoveryCodes);
    } catch (err) {
      setError(errorText(err, t));
    }
  };

  if (codes) {
    return (
      <AuthFrame title={t("auth.recoveryTitle")}>
        <p>{t("auth.recoveryBody")}</p>
        <ul className="codes mono list" data-testid="recovery-codes">
          {codes.map((c) => (
            <li key={c} style={{ minHeight: 0, border: 0 }}>
              {c}
            </li>
          ))}
        </ul>
        <button className="btn btn-primary btn-block" onClick={() => void setAuth("full")}>
          {t("auth.recoverySaved")}
        </button>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title={t("auth.setupTitle")}>
      <p className="muted">{t("auth.setupBody")}</p>
      {setup ? (
        <>
          {/* Server generated SVG from the qrcode library; contains only the otpauth URI. */}
          <div className="qr" style={{ display: "grid", placeItems: "center" }} dangerouslySetInnerHTML={{ __html: setup.qrSvg }} aria-hidden />
          <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
            {t("auth.setupManual")} <code className="mono" data-testid="totp-secret" dir="ltr" style={{ wordBreak: "break-all" }}>{setup.secret}</code>
          </p>
        </>
      ) : (
        !error && <div className="skeleton" style={{ height: 220 }} />
      )}
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="code" label={t("auth.code")} error={error}>
          <input id="code" className="input input-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <button className="btn btn-primary btn-block" disabled={code.length !== 6}>
          {t("auth.confirm")}
        </button>
      </form>
      <button className="btn btn-ghost btn-sm" onClick={() => void signOut()}>
        {t("common.signOut")}
      </button>
    </AuthFrame>
  );
}

export function TotpVerifyPage() {
  const { t } = useTranslation();
  const { setAuth, signOut } = useApp();
  const [recovery, setRecovery] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api("/api/auth/totp/verify", { method: "POST", body: recovery ? { recoveryCode: value } : { code: value } });
      await setAuth("full");
    } catch (err) {
      setError(errorText(err, t));
    }
  };
  return (
    <AuthFrame title={t("auth.verifyTitle")}>
      <p className="muted">{t("auth.verifyBody")}</p>
      <form className="stack" onSubmit={submit} noValidate>
        {recovery ? (
          <Field id="recovery" label={t("auth.recoveryCode")} error={error}>
            <input id="recovery" className="input mono" autoCapitalize="characters" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
        ) : (
          <Field id="code" label={t("auth.code")} error={error}>
            <input id="code" className="input input-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))} />
          </Field>
        )}
        <button className="btn btn-primary btn-block" disabled={recovery ? value.length < 10 : value.length !== 6}>
          {t("auth.confirm")}
        </button>
      </form>
      <button
        className="btn btn-ghost btn-sm"
        onClick={() => {
          setRecovery(!recovery);
          setValue("");
          setError(null);
        }}
      >
        {recovery ? t("auth.useCode") : t("auth.useRecovery")}
      </button>
      <button className="btn btn-ghost btn-sm" onClick={() => void signOut()}>
        {t("common.signOut")}
      </button>
    </AuthFrame>
  );
}
