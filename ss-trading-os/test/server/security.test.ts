// Regression tests for the Milestone 0 independent security review (2026-12-01).
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { generate } from "otplib";
import { createApp } from "../../server/src/app.js";
import { createInvite, createSession, _resetTotpReplayGuard } from "../../server/src/auth/service.js";
import { newId } from "../../server/src/lib/ids.js";
import { sha256 } from "../../server/src/lib/crypto.js";
import { Client, onboard, testCfg, testDb } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>["app"];
beforeEach(() => {
  env = testDb();
  app = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() }).app;
  _resetTotpReplayGuard();
});
afterEach(() => env.cleanup());

const PASSWORD = "correct horse battery staple";

describe("finding 1: every full session is bound to a device", () => {
  it("2FA without a device id is refused and the session stays pending", async () => {
    const { secret } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const c = new Client(app, null);
    await c.req("POST", "/api/auth/login", { username: "marc", password: PASSWORD });
    _resetTotpReplayGuard();
    const r = await c.req("POST", "/api/auth/totp/verify", { code: await generate({ secret }) });
    expect(r.json.error).toBe("device_required");
    expect((await c.req("GET", "/api/auth/me")).json.state).toBe("pending_2fa");
  });

  it("a full session row without a device is never accepted", async () => {
    await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const userId = (env.db.prepare("SELECT id FROM users").get() as { id: string }).id;
    const token = createSession(env.db, { userId, state: "full" });
    const c = new Client(app);
    c.cookie = `sstos_session=${token}`;
    expect((await c.req("GET", "/api/auth/me")).status).toBe(401);
  });

  it("the Owner can sign out every session of a user at once", async () => {
    const marc = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const ihsan = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    const ihsanId = (env.db.prepare("SELECT id FROM users WHERE username='ihsan'").get() as { id: string }).id;
    expect((await ihsan.client.req("POST", `/api/users/${ihsanId}/sessions/revoke`)).status).toBe(403);
    expect((await marc.client.req("POST", `/api/users/${ihsanId}/sessions/revoke`)).json.revoked).toBeGreaterThan(0);
    expect((await ihsan.client.req("GET", "/api/auth/me")).status).toBe(401);
  });

  it("the session token changes when 2FA completes (no fixation)", async () => {
    const { secret } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const c = new Client(app, newId());
    await c.req("POST", "/api/auth/login", { username: "marc", password: PASSWORD });
    const before = c.cookie;
    _resetTotpReplayGuard();
    await c.req("POST", "/api/auth/totp/verify", { code: await generate({ secret }) });
    expect(c.cookie).not.toBe(before);
    const old = new Client(app);
    old.cookie = before;
    expect((await old.req("GET", "/api/auth/me")).status).toBe(401);
  });
});

describe("finding 2: parallel wrong passwords still lock the account", () => {
  it("25 parallel wrong passwords lock it", async () => {
    await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const c = new Client(app);
    await Promise.all(Array.from({ length: 25 }, () => c.req("POST", "/api/auth/login", { username: "marc", password: "wrong password!!" })));
    const row = env.db.prepare("SELECT failed_logins, locked_until FROM users WHERE username='marc'").get() as { failed_logins: number; locked_until: string | null };
    expect(row.failed_logins).toBeGreaterThanOrEqual(5);
    expect(row.locked_until).not.toBeNull();
    expect((await c.req("POST", "/api/auth/login", { username: "marc", password: PASSWORD })).status).toBe(423);
  });
});

describe("finding 3: 2FA codes cannot be guessed at length", () => {
  it("5 wrong codes lock the account, end the pending session, and alert the Owner", async () => {
    const owner = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    const c = new Client(app, newId());
    await c.req("POST", "/api/auth/login", { username: "ihsan", password: PASSWORD });
    const results: number[] = [];
    for (let i = 0; i < 5; i++) results.push((await c.req("POST", "/api/auth/totp/verify", { code: String(100000 + i) })).status);
    expect(results.slice(0, 4)).toEqual([401, 401, 401, 401]);
    expect(results[4]).toBe(423);
    expect((await c.req("GET", "/api/auth/me")).status).toBe(401);
    expect((await new Client(app).req("POST", "/api/auth/login", { username: "ihsan", password: PASSWORD })).status).toBe(423);
    const alerts = (await owner.client.req("GET", "/api/alerts")).json.alerts as { code: string }[];
    expect(alerts.map((a) => a.code)).toContain("twofa_failures");
  });
});

describe("finding 9: smaller hardening", () => {
  it("rejects very large request bodies", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-sstos": "1" },
      body: JSON.stringify({ username: "x".repeat(400_000), password: "y" }),
    });
    expect(res.status).toBe(413);
  });

  it("a password typed into the username field is not stored in the audit log", async () => {
    await new Client(app).req("POST", "/api/auth/login", { username: "My Secret Password 2026!", password: "x" });
    const rows = env.db.prepare("SELECT after_json FROM audit_log WHERE action='login.fail'").all() as { after_json: string }[];
    expect(rows.length).toBe(1);
    expect(rows[0]!.after_json).not.toContain("Secret");
  });

  it("uses the __Host- cookie name when HTTPS is on", async () => {
    const tlsApp = createApp({ db: env.db, cfg: testCfg(env.dir, { tls: { cert: "x", key: "y" } }), startedAt: Date.now() }).app;
    const inv = createInvite(env.db, { role: "owner", displayName: "M", createdBy: null });
    const res = await tlsApp.request("/api/auth/accept", {
      method: "POST",
      headers: { "content-type": "application/json", "x-sstos": "1" },
      body: JSON.stringify({ token: inv.token, username: "marc", password: PASSWORD, language: "en" }),
    });
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-sstos_session=.*Secure/);
  });
});

describe("sessions are only stored as hashes", () => {
  it("no raw token in the sessions table", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const raw = client.cookie.split("=")[1]!;
    expect(env.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?").get(sha256(raw))).toEqual({ n: 1 });
    expect(env.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?").get(raw)).toEqual({ n: 0 });
  });
});

describe("behind an HTTPS tunnel", () => {
  it("uses the __Host- secure cookie and HSTS when the public address is https", async () => {
    const { createApp: make } = await import("../../server/src/app.js");
    const { testDb: tdb, testCfg: tcfg } = await import("../helpers.js");
    const { createInvite } = await import("../../server/src/auth/service.js");
    const e = tdb();
    try {
      const a = make({ db: e.db, cfg: tcfg(e.dir, { publicUrl: "https://ops.example.eu.org" }), startedAt: Date.now() }).app;
      const inv = createInvite(e.db, { role: "owner", displayName: "Marc", createdBy: null });
      const res = await a.request("/api/auth/accept", {
        method: "POST",
        headers: { "content-type": "application/json", "x-sstos": "1" },
        body: JSON.stringify({ token: inv.token, username: "marc", password: "correct horse battery staple", language: "en" }),
      });
      expect(res.headers.get("set-cookie")).toMatch(/^__Host-sstos_session=.*Secure/);
      expect(res.headers.get("strict-transport-security")).toBeTruthy();
    } finally {
      e.cleanup();
    }
  });
});
