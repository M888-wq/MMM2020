import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { liveQuery } from "dexie";
import { LocalDB } from "../lib/db.js";
import { SyncEngine, type SyncStatus } from "../lib/sync.js";
import { api, ApiError, OfflineError, setDevice } from "../lib/api.js";
import { uuidv7 } from "../lib/uuid.js";
import { applyLanguage, initialLanguage, type Language } from "../i18n/index.js";
import type { FormatPrefs } from "../lib/format.js";
import type { Role } from "../../../shared/permissions.js";

export interface Me {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  language: Language;
  digits: "latn" | "arab";
  timeZone: string;
  theme: "dark" | "light";
  totpEnabled: boolean;
}

export type AuthStatus = "loading" | "signed_out" | "pending_2fa_setup" | "pending_2fa" | "full";

interface AppState {
  status: AuthStatus;
  me: Me | null;
  offline: boolean;
  instance: string | null;
  localDb: LocalDB;
  sync: SyncEngine;
  syncStatus: SyncStatus;
  prefs: FormatPrefs;
  refresh: () => Promise<void>;
  setAuth: (status: AuthStatus, me?: Me | null) => Promise<void>;
  updatePrefs: (p: Partial<Pick<Me, "language" | "digits" | "theme" | "timeZone">>) => Promise<void>;
  signOut: () => Promise<void>;
  toast: (message: string, action?: { label: string; run: () => void }) => void;
}

const Ctx = createContext<AppState | null>(null);

export const localDb = new LocalDB();

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${browser} on ${os}`;
}

export function applyTheme(theme: "dark" | "light"): void {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  // Switch colors instantly: no half way transition colors (flicker, and failed contrast checks mid fade).
  root.dataset.themeSwitching = "";
  root.dataset.theme = theme;
  requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeSwitching));
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0F171E" : "#EDE6DA");
}

interface ToastItem {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [offline, setOffline] = useState(false);
  const [instance, setInstance] = useState<string | null>(null);
  const meRef = useRef<Me | null>(null);
  const sync = useMemo(() => new SyncEngine(localDb, (...a) => fetch(...a), () => meRef.current?.id ?? null), []);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(sync.getStatus());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [lang, setLang] = useState<Language>(initialLanguage());

  useEffect(() => sync.subscribe(setSyncStatus), [sync]);
  useEffect(() => applyLanguage(lang), [lang]);

  const toast = useCallback((message: string, action?: ToastItem["action"]) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, message, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 7000 : 4000);
  }, []);

  const adopt = useCallback(async (next: Me) => {
    const prevUser = await localDb.getMeta<string>("userId");
    if (prevUser && prevUser !== next.id) {
      // Another person signed in on this device: drop the previous person's data, but keep this signed in
      // session's device id and do not mark the device as signed out.
      const deviceId = await localDb.getMeta<string>("deviceId");
      await localDb.clearBusinessData();
      await localDb.meta.delete("signedOut");
      if (deviceId) await localDb.setMeta("deviceId", deviceId);
    }
    await localDb.setMeta("userId", next.id);
    await localDb.setMeta("me", next);
    meRef.current = next;
    setMe(next);
    setLang(next.language);
    applyTheme(next.theme);
    try {
      localStorage.setItem("sstos.lang", next.language);
    } catch {
      /* ignore */
    }
  }, []);

  const ensureDevice = useCallback(async () => {
    let deviceId = await localDb.getMeta<string>("deviceId");
    if (!deviceId) {
      deviceId = uuidv7();
      await localDb.setMeta("deviceId", deviceId);
    }
    setDevice({ id: deviceId, label: deviceLabel() });
  }, []);

  const forgetDevice = useCallback(
    async (pendingLogout = false) => {
      await localDb.clearBusinessData({ pendingLogout });
      meRef.current = null;
      setMe(null);
      await ensureDevice();
      await sync.refreshCounts();
    },
    [ensureDevice, sync],
  );

  const refresh = useCallback(async () => {
    await ensureDevice();
    const signedOut = Boolean(await localDb.getMeta<boolean>("signedOut"));
    try {
      const r = await api<{ state: AuthStatus; user: Me; instance: string }>("/api/auth/me");
      setOffline(false);
      setInstance(r.instance);
      if (signedOut && r.state !== "signed_out") {
        // This device was signed out (maybe while offline). Finish the server side sign out; never adopt the old user.
        await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => undefined);
        await localDb.meta.delete("pendingLogout");
        setStatus("signed_out");
        return;
      }
      if (r.state === "full") await adopt(r.user);
      setStatus(r.state);
      if (r.state === "full") void sync.sync();
    } catch (e) {
      if (e instanceof OfflineError) {
        setOffline(true);
        const cached = signedOut ? undefined : await localDb.getMeta<Me>("me");
        if (cached) {
          meRef.current = cached;
          setMe(cached);
          setLang(cached.language);
          applyTheme(cached.theme);
          setStatus("full");
          await sync.refreshCounts();
          return;
        }
        setStatus("signed_out");
      } else if (e instanceof ApiError && e.status === 401) {
        // Expired, signed out elsewhere, or this device was revoked: remove everything cached on this device.
        if (!signedOut) await forgetDevice();
        setStatus("signed_out");
      } else throw e;
    }
  }, [adopt, sync, ensureDevice, forgetDevice]);

  const setAuth = useCallback(
    async (s: AuthStatus, user?: Me | null) => {
      // Called only after an explicit sign in step by the person holding the device.
      await localDb.meta.bulkDelete(["signedOut", "pendingLogout"]);
      if (user && s === "full") await adopt(user);
      setStatus(s);
      if (s === "full") void refresh();
    },
    [adopt, refresh],
  );

  const updatePrefs = useCallback(
    async (p: Partial<Pick<Me, "language" | "digits" | "theme" | "timeZone">>) => {
      if (!meRef.current) {
        if (p.language) {
          setLang(p.language);
          try {
            localStorage.setItem("sstos.lang", p.language);
          } catch {
            /* ignore */
          }
        }
        if (p.theme) applyTheme(p.theme);
        return;
      }
      const next = { ...meRef.current, ...p };
      await adopt(next);
      await api("/api/me/preferences", { method: "PATCH", body: p });
    },
    [adopt],
  );

  const signOut = useCallback(async () => {
    let serverDone = true;
    try {
      await api("/api/auth/logout", { method: "POST", body: {} });
    } catch (e) {
      // Offline: the server session ends at the next connection (refresh sees pendingLogout / signedOut).
      if (!(e instanceof ApiError && e.status === 401)) serverDone = false;
    }
    await forgetDevice(!serverDone);
    setStatus("signed_out");
  }, [forgetDevice]);

  // Sync when the connection returns, when the app comes back to the foreground, and every 2 minutes.
  useEffect(() => {
    if (status !== "full") return;
    const kick = () => {
      if (offline) void refresh();
      else void sync.sync().catch(() => void refresh());
    };
    window.addEventListener("online", kick);
    const onVis = () => document.visibilityState === "visible" && kick();
    document.addEventListener("visibilitychange", onVis);
    const timer = setInterval(kick, 120_000);
    return () => {
      window.removeEventListener("online", kick);
      document.removeEventListener("visibilitychange", onVis);
      clearInterval(timer);
    };
  }, [status, offline, refresh, sync]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const prefs: FormatPrefs = {
    language: me?.language ?? lang,
    digits: me?.digits ?? "latn",
    timeZone: me?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  };

  const value: AppState = { status, me, offline, instance, localDb, sync, syncStatus, prefs, refresh, setAuth, updatePrefs, signOut, toast };
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span>{t.message}</span>
            {t.action && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  t.action!.run();
                  setToasts((x) => x.filter((y) => y.id !== t.id));
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}

/** Re-renders when the IndexedDB query result changes (Dexie liveQuery). */
export function useLive<T>(query: () => Promise<T>, deps: unknown[], initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setValue, error: (e) => console.error(e) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}
