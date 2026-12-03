import { Hono, type Context, type MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import QRCode from "qrcode";
import { statfsSync } from "node:fs";
import type { DB } from "./db/connection.js";
import type { Config } from "./config.js";
import {
  AuthError,
  acceptInvite,
  beginTotpSetup,
  confirmTotpSetup,
  createInvite,
  findValidInvite,
  listDevices,
  login,
  publicUser,
  remainingRecoveryCodes,
  resolveSession,
  revokeAllSessions,
  revokeDevice,
  revokeSession,
  verifySecondFactor,
  type SessionRow,
  type UserRow,
} from "./auth/service.js";
import { can, ROLES, type Action, type Resource } from "../../shared/permissions.js";
import { applyOp, markSynced, opSchema, pull } from "./sync/service.js";
import { MAX_OPS_PER_PUSH, type SyncOp } from "../../shared/sync.js";
import { archive, backupStatus, snapshot } from "./backup/backup.js";
import { writeAudit } from "./audit.js";
import { ComplianceError, complianceAlerts } from "./compliance/sdn.js";
import { registerCrmRoutes } from "./routes/crm.js";
import { MAX_DOCUMENT_BYTES, numbersAlerts, registerNumbersRoutes } from "./routes/numbers.js";
import { LedgerError } from "./accounting/ledger.js";
import { ensureChart } from "./accounting/coa.js";
import { newId, isUuid } from "./lib/ids.js";
import { nowIso } from "./lib/time.js";

export const SESSION_COOKIE = "sstos_session";
export const CSRF_HEADER = "x-sstos";

type Session = SessionRow & { user: UserRow };
type Env = { Variables: { session: Session | undefined; requestId: string; ip: string } };

export type Policy =
  | { kind: "public" }
  | { kind: "pending" } // any signed in session, even before 2FA
  | { kind: "self" } // fully signed in, any role
  | { kind: "perm"; resource: Resource; action: Action };

export interface RouteDef {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  policy: Policy;
}

export interface AppDeps {
  db: DB;
  cfg: Pick<Config, "fieldKey" | "publicUrl" | "instance" | "dataDir" | "dbPath" | "documentsDir" | "backupsDir" | "backupRecipients" | "backupDirs" | "tls">;
  startedAt: number;
  version?: string;
  /** Injected in tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

/** Very small fixed window rate limiter, per key. Enough for two users on a LAN. */
function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string) => {
    const t = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < t) {
      hits.set(key, { n: 1, reset: t + windowMs });
      return;
    }
    h.n += 1;
    if (h.n > limit) throw new HttpError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  };
}

export function createApp(deps: AppDeps) {
  const { db, cfg } = deps;
  // The chart of accounts is structure, not data: it must exist before any posting.
  ensureChart(db);
  const app = new Hono<Env>();
  const routes: RouteDef[] = [];
  const authLimiter = rateLimiter(30, 60_000);
  // HTTPS either here (LAN certificate) or in front of us (a tunnel serving the public https:// address).
  const secureCookie = Boolean(cfg.tls) || cfg.publicUrl.startsWith("https://");
  // __Host- prefix (browser enforced: Secure, no Domain, Path=/) whenever HTTPS is on.
  const cookieName = secureCookie ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;

  app.use("*", async (c, next) => {
    c.set("requestId", newId());
    // Behind no proxy on the LAN, so the socket address is the client.
    const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
    c.set("ip", incoming?.socket?.remoteAddress ?? "unknown");
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    c.header("Permissions-Policy", "geolocation=(self), camera=(self), microphone=()");
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    if (secureCookie) c.header("Strict-Transport-Security", "max-age=31536000");
  });

  const smallBody = bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: "too_large", message: "Request is too large." }, 413) });
  // The OFAC list upload (two CSV files, about 7 MB) is the only large request.
  const listUpload = bodyLimit({ maxSize: 30 * 1024 * 1024, onError: (c) => c.json({ error: "too_large", message: "Files are too large." }, 413) });
  const docUpload = bodyLimit({ maxSize: MAX_DOCUMENT_BYTES + 64 * 1024, onError: (c) => c.json({ error: "too_large", message: "Files must be under 8 MB." }, 413) });
  app.use("/api/*", (c, next) =>
    c.req.path === "/api/compliance/sdn/upload" ? listUpload(c, next) : c.req.path === "/api/documents" && c.req.method === "POST" ? docUpload(c, next) : smallBody(c, next),
  );

  app.use("/api/*", async (c, next) => {
    if (c.req.method !== "GET" && c.req.header(CSRF_HEADER) !== "1") {
      return c.json({ error: "csrf", message: "Missing request header." }, 403);
    }
    c.set("session", resolveSession(db, getCookie(c, cookieName)));
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof AuthError || err instanceof HttpError || err instanceof ComplianceError) {
      const status = err.status as 400;
      return c.json({ error: err.code, message: err.message }, status);
    }
    if (err instanceof LedgerError) {
      const status = err.code === "forbidden" ? 403 : err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400;
      return c.json({ error: err.code, message: err.message }, status);
    }
    if (err instanceof z.ZodError) return c.json({ error: "invalid", message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    console.error(JSON.stringify({ level: "error", at: nowIso(), requestId: c.get("requestId"), error: String(err), stack: (err as Error).stack }));
    return c.json({ error: "server_error", message: "Something went wrong on the server. It was logged." }, 500);
  });

  function guard(policy: Policy): MiddlewareHandler<Env> {
    return async (c, next) => {
      if (policy.kind === "public") return next();
      const s = c.get("session");
      if (!s) return c.json({ error: "unauthenticated", message: "Please sign in." }, 401);
      if (policy.kind === "pending") return next();
      if (s.state !== "full") return c.json({ error: "second_factor_required", message: "Finish two factor sign in first." }, 401);
      if (policy.kind === "self") return next();
      if (!can(s.user.role, policy.resource, policy.action)) return c.json({ error: "forbidden", message: "Your role does not allow this." }, 403);
      return next();
    };
  }

  function def(method: RouteDef["method"], path: string, policy: Policy, handler: (c: Context<Env>) => Response | Promise<Response>) {
    routes.push({ method, path, policy });
    const h = [guard(policy), handler] as const;
    if (method === "GET") app.get(path, ...h);
    else if (method === "POST") app.post(path, ...h);
    else if (method === "PATCH") app.patch(path, ...h);
    else app.delete(path, ...h);
  }

  const ctx = (c: Context<Env>) => ({ ip: c.get("ip"), userAgent: c.req.header("user-agent") ?? null, requestId: c.get("requestId") });
  const session = (c: Context<Env>) => c.get("session")!;
  const body = async <T extends z.ZodType>(c: Context<Env>, schema: T): Promise<z.infer<T>> => schema.parse(await c.req.json().catch(() => ({})));
  const setSession = (c: Context<Env>, token: string) =>
    setCookie(c, cookieName, token, { httpOnly: true, secure: secureCookie, sameSite: "Strict", path: "/", maxAge: 30 * 24 * 3600 });
  const device = (c: Context<Env>) => {
    const id = c.req.header("x-device-id") ?? null;
    return { deviceId: id && isUuid(id) ? id : null, deviceLabel: c.req.header("x-device-label") ?? null };
  };

  // ---------- public ----------
  def("GET", "/api/health/live", { kind: "public" }, (c) => c.json({ ok: true, instance: cfg.instance }));

  def("GET", "/api/auth/invite/:token", { kind: "public" }, (c) => {
    authLimiter(c.get("ip"));
    const inv = findValidInvite(db, c.req.param("token") ?? "");
    return c.json({ displayName: inv.display_name, role: inv.role, expiresAt: inv.expires_at });
  });

  def("POST", "/api/auth/accept", { kind: "public" }, async (c) => {
    authLimiter(c.get("ip"));
    const b = await body(c, z.object({ token: z.string().min(10), username: z.string(), password: z.string(), language: z.enum(["ar", "en"]) }));
    const r = await acceptInvite(db, b, ctx(c));
    setSession(c, r.sessionToken);
    return c.json({ state: "pending_2fa_setup", user: publicUser(r.user) });
  });

  def("POST", "/api/auth/login", { kind: "public" }, async (c) => {
    authLimiter(c.get("ip"));
    const b = await body(c, z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(256) }));
    const r = await login(db, b, ctx(c));
    setSession(c, r.sessionToken);
    return c.json({ state: r.state, user: publicUser(r.user) });
  });

  // ---------- signed in, maybe before 2FA ----------
  def("GET", "/api/auth/me", { kind: "pending" }, (c) => {
    const s = session(c);
    return c.json({ state: s.state, user: publicUser(s.user), deviceId: s.device_id, instance: cfg.instance });
  });

  def("POST", "/api/auth/totp/begin", { kind: "pending" }, async (c) => {
    const s = session(c);
    if (s.state !== "pending_2fa_setup") throw new HttpError(409, "wrong_state", "Two factor setup is not pending.");
    const r = beginTotpSetup(db, s.user, cfg.fieldKey);
    const qrSvg = await QRCode.toString(r.uri, { type: "svg", margin: 1 });
    return c.json({ secret: r.secret, uri: r.uri, qrSvg });
  });

  def("POST", "/api/auth/totp/confirm", { kind: "pending" }, async (c) => {
    authLimiter(`totp:${session(c).user.id}`);
    const b = await body(c, z.object({ code: z.string().regex(/^\d{6}$/) }));
    const r = await confirmTotpSetup(db, session(c), b.code, device(c), cfg.fieldKey, ctx(c));
    setSession(c, r.sessionToken);
    return c.json({ recoveryCodes: r.recoveryCodes });
  });

  def("POST", "/api/auth/totp/verify", { kind: "pending" }, async (c) => {
    authLimiter(`totp:${session(c).user.id}`);
    const b = await body(c, z.object({ code: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().max(20).optional() }));
    const r = await verifySecondFactor(db, session(c), b, device(c), cfg.fieldKey, ctx(c));
    setSession(c, r.sessionToken);
    return c.json({ state: "full" });
  });

  def("POST", "/api/auth/logout", { kind: "pending" }, (c) => {
    const s = session(c);
    revokeSession(db, s.id, s.user.id, ctx(c));
    deleteCookie(c, cookieName, { path: "/", secure: secureCookie });
    return c.json({ ok: true });
  });

  // ---------- fully signed in ----------
  def("PATCH", "/api/me/preferences", { kind: "self" }, async (c) => {
    const b = await body(
      c,
      z.object({
        language: z.enum(["ar", "en"]).optional(),
        digits: z.enum(["latn", "arab"]).optional(),
        theme: z.enum(["dark", "light"]).optional(),
        timeZone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz), "Unknown time zone").optional(),
      }),
    );
    const u = session(c).user;
    const next = { language: b.language ?? u.language, digits: b.digits ?? u.digits, theme: b.theme ?? u.theme, time_zone: b.timeZone ?? u.time_zone };
    db.transaction(() => {
      db.prepare("UPDATE users SET language=?, digits=?, theme=?, time_zone=?, updated_at=?, updated_by=? WHERE id=?").run(
        next.language, next.digits, next.theme, next.time_zone, nowIso(), u.id, u.id,
      );
      writeAudit(db, { userId: u.id, action: "update", entity: "users", entityId: u.id, before: { language: u.language, digits: u.digits, theme: u.theme, time_zone: u.time_zone }, after: next, requestId: c.get("requestId") });
    })();
    return c.json({ ok: true });
  });

  def("GET", "/api/me/devices", { kind: "self" }, (c) => {
    const s = session(c);
    return c.json({ devices: listDevices(db, s.user.id), currentDeviceId: s.device_id, recoveryCodesLeft: remainingRecoveryCodes(db, s.user.id) });
  });

  def("POST", "/api/devices/:id/revoke", { kind: "perm", resource: "sessions", action: "delete" }, (c) => {
    revokeDevice(db, session(c).user, c.req.param("id") ?? "", ctx(c));
    return c.json({ ok: true });
  });

  def("GET", "/api/users", { kind: "perm", resource: "users", action: "read" }, (c) => {
    const users = db.prepare("SELECT id, username, display_name AS displayName, role, status, totp_enabled_at IS NOT NULL AS totpEnabled FROM users WHERE deleted_at IS NULL ORDER BY created_at").all();
    return c.json({ users });
  });

  def("POST", "/api/users/:id/sessions/revoke", { kind: "perm", resource: "users", action: "update" }, (c) => {
    const n = revokeAllSessions(db, c.req.param("id") ?? "", session(c).user.id, ctx(c));
    return c.json({ revoked: n });
  });

  def("POST", "/api/invites", { kind: "perm", resource: "invites", action: "create" }, async (c) => {
    const b = await body(c, z.object({ role: z.enum(ROLES), displayName: z.string().trim().min(1).max(80) }));
    const r = createInvite(db, { role: b.role, displayName: b.displayName, createdBy: session(c).user.id }, ctx(c));
    return c.json({ url: `${cfg.publicUrl}/invite/${r.token}`, expiresAt: r.expiresAt });
  });

  def("POST", "/api/sync/push", { kind: "self" }, async (c) => {
    const s = session(c);
    const deviceId = c.req.header("x-device-id") ?? null;
    if (deviceId !== s.device_id) throw new HttpError(403, "device_mismatch", "This device is not the one that signed in. Sign in again.");
    const b = await body(c, z.object({ ops: z.array(opSchema).max(MAX_OPS_PER_PUSH) }));
    const results = b.ops.map((op) => applyOp(db, s.user, s.device_id, op as SyncOp, c.get("requestId")));
    markSynced(db, s.device_id);
    return c.json({ results });
  });

  def("GET", "/api/sync/pull", { kind: "self" }, (c) => {
    const s = session(c);
    const since = Number(c.req.query("since") ?? 0);
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, "invalid", "since must be a non negative integer.");
    const r = pull(db, s.user, since);
    markSynced(db, s.device_id);
    return c.json(r);
  });

  def("GET", "/api/alerts", { kind: "self" }, (c) => {
    const s = session(c);
    const alerts: { code: string; message: string; severity: "warn" | "danger"; params?: Record<string, string> }[] = [];
    if (can(s.user.role, "backups", "read")) {
      for (const a of backupStatus(db, cfg).alerts) alerts.push({ ...a, severity: a.code.endsWith("failed") ? "danger" : "warn" });
    }
    if (can(s.user.role, "audit", "read")) {
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const rows = db
        .prepare("SELECT u.username AS username, COUNT(*) AS n FROM audit_log a JOIN users u ON u.id = a.user_id WHERE a.action = 'login.2fa_fail' AND a.at > ? GROUP BY u.username HAVING n >= 3")
        .all(since) as { username: string; n: number }[];
      for (const r of rows)
        alerts.push({ code: "twofa_failures", message: `${r.n} wrong 2FA codes for ${r.username} in the last 24 hours.`, severity: "danger", params: { username: r.username, count: String(r.n) } });
    }
    if (can(s.user.role, "screenings", "read")) alerts.push(...complianceAlerts(db));
    alerts.push(...numbersAlerts(db, s.user.role));
    if (remainingRecoveryCodes(db, s.user.id) < 3) alerts.push({ code: "recovery_codes_low", message: "Fewer than 3 recovery codes left.", severity: "warn" });
    return c.json({ alerts });
  });

  def("GET", "/api/health", { kind: "perm", resource: "health", action: "read" }, (c) => {
    let disk: { freeBytes: number; totalBytes: number } | null;
    try {
      const st = statfsSync(cfg.dataDir);
      disk = { freeBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize };
    } catch {
      disk = null;
    }
    const devices = db
      .prepare("SELECT d.id, d.label, u.display_name AS user, d.last_seen_at AS lastSeenAt, d.last_sync_at AS lastSyncAt, d.revoked_at AS revokedAt FROM devices d JOIN users u ON u.id = d.user_id ORDER BY d.last_seen_at DESC")
      .all();
    const mem = process.memoryUsage();
    return c.json({
      instance: cfg.instance,
      version: deps.version ?? "dev",
      uptimeSeconds: Math.round((Date.now() - deps.startedAt) / 1000),
      memory: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed },
      disk,
      backups: backupStatus(db, cfg),
      devices,
      remoteAccess: { mode: "lan_only", note: "Remote access is off by decision (ADR-005). LAN only." },
      tls: secureCookie,
    });
  });

  def("POST", "/api/backups/run", { kind: "perm", resource: "backups", action: "create" }, async (c) => {
    const s = session(c);
    const snap = await snapshot(db, cfg);
    const arch = await archive(db, cfg);
    writeAudit(db, { userId: s.user.id, action: "backup.run_manual", entity: "backup_runs", after: { snapshot: snap, archive: arch }, requestId: c.get("requestId") });
    return c.json({ snapshot: snap, archive: arch });
  });

  def("GET", "/api/audit", { kind: "perm", resource: "audit", action: "read" }, (c) => {
    const limit = Math.min(Number(c.req.query("limit") ?? 100) || 100, 500);
    const before = Number(c.req.query("before") ?? 0) || null;
    const rows = before
      ? db.prepare("SELECT * FROM audit_log WHERE seq < ? ORDER BY seq DESC LIMIT ?").all(before, limit)
      : db.prepare("SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?").all(limit);
    return c.json({ entries: rows });
  });

  registerCrmRoutes({
    db,
    def: def as never,
    user: (c) => session(c as Context<Env>).user,
    body: (c, schema) => body(c as Context<Env>, schema),
    requestId: (c) => (c as Context<Env>).get("requestId"),
    fetchImpl: deps.fetchImpl,
  });

  registerNumbersRoutes({
    db,
    def: def as never,
    user: (c) => session(c as Context<Env>).user,
    body: (c, schema) => body(c as Context<Env>, schema),
    requestId: (c) => (c as Context<Env>).get("requestId"),
  });

  app.all("/api/*", (c) => c.json({ error: "not_found", message: "No such API route." }, 404));

  return { app, routes };
}

export type { Session };
