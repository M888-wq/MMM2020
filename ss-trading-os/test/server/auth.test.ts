import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { generate } from "otplib";
import { createApp } from "../../server/src/app.js";
import { createInvite, _resetTotpReplayGuard } from "../../server/src/auth/service.js";
import { decryptField, encryptField } from "../../server/src/lib/crypto.js";
import { newId } from "../../server/src/lib/ids.js";
import { setClock, resetClock } from "../../server/src/lib/time.js";
import { randomBytes } from "node:crypto";
import { Client, onboard, testCfg, testDb } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>["app"];
beforeEach(() => {
  env = testDb();
  app = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() }).app;
  _resetTotpReplayGuard();
});
afterEach(() => {
  resetClock();
  env.cleanup();
});

const PASSWORD = "correct horse battery staple";

describe("invite and 2FA onboarding", () => {
  it("cannot use the app until 2FA is set up, then gets a full session and recovery codes", async () => {
    const inv = createInvite(env.db, { role: "owner", displayName: "Marc Sakr", createdBy: null });
    const c = new Client(app, newId());
    expect((await c.req("GET", `/api/auth/invite/${inv.token}`)).json.displayName).toBe("Marc Sakr");
    const a = await c.req("POST", "/api/auth/accept", { token: inv.token, username: "marc", password: PASSWORD, language: "ar" });
    expect(a.status).toBe(200);
    expect(a.json.state).toBe("pending_2fa_setup");

    // Pending session is refused by every fully signed in route.
    expect((await c.req("GET", "/api/sync/pull?since=0")).status).toBe(401);
    expect((await c.req("GET", "/api/health")).json.error).toBe("second_factor_required");

    const b = await c.req("POST", "/api/auth/totp/begin");
    expect(b.json.qrSvg).toContain("<svg");
    const wrong = await c.req("POST", "/api/auth/totp/confirm", { code: "000000" });
    expect(wrong.status).toBe(401);
    const code = await generate({ secret: b.json.secret });
    const conf = await c.req("POST", "/api/auth/totp/confirm", { code });
    expect(conf.status).toBe(200);
    expect(conf.json.recoveryCodes).toHaveLength(10);

    const me = await c.req("GET", "/api/auth/me");
    expect(me.json.state).toBe("full");
    expect(me.json.user.language).toBe("ar");
    expect((await c.req("GET", "/api/health")).status).toBe(200);
  });

  it("refuses a used invite and a weak password", async () => {
    const inv = createInvite(env.db, { role: "partner", displayName: "Ihsan Sabbagh", createdBy: null });
    const c = new Client(app);
    expect((await c.req("POST", "/api/auth/accept", { token: inv.token, username: "ihsan", password: "short", language: "en" })).json.error).toBe(
      "password_too_short",
    );
    expect((await c.req("POST", "/api/auth/accept", { token: inv.token, username: "ihsan", password: PASSWORD, language: "en" })).status).toBe(200);
    expect((await new Client(app).req("POST", "/api/auth/accept", { token: inv.token, username: "ihsan2", password: PASSWORD, language: "en" })).json.error).toBe(
      "invite_used",
    );
  });

  it("refuses an expired invite", async () => {
    setClock(() => new Date("2026-12-01T00:00:00Z"));
    const inv = createInvite(env.db, { role: "partner", displayName: "X", createdBy: null });
    setClock(() => new Date("2026-12-05T00:00:00Z"));
    expect((await new Client(app).req("GET", `/api/auth/invite/${inv.token}`)).json.error).toBe("invite_expired");
  });
});

describe("sign in", () => {
  it("needs password then TOTP; a code cannot be reused; recovery codes work once", async () => {
    const { secret, recoveryCodes } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const c = new Client(app, newId());
    const l = await c.req("POST", "/api/auth/login", { username: "marc", password: PASSWORD });
    expect(l.json.state).toBe("pending_2fa");
    expect((await c.req("GET", "/api/health")).status).toBe(401);

    _resetTotpReplayGuard();
    const code = await generate({ secret });
    expect((await c.req("POST", "/api/auth/totp/verify", { code })).status).toBe(200);
    expect((await c.req("GET", "/api/auth/me")).json.state).toBe("full");

    const c2 = new Client(app, newId());
    await c2.req("POST", "/api/auth/login", { username: "marc", password: PASSWORD });
    expect((await c2.req("POST", "/api/auth/totp/verify", { code })).status).toBe(401); // replay refused

    expect((await c2.req("POST", "/api/auth/totp/verify", { recoveryCode: recoveryCodes[0] })).status).toBe(200);
    const c3 = new Client(app, newId());
    await c3.req("POST", "/api/auth/login", { username: "marc", password: PASSWORD });
    expect((await c3.req("POST", "/api/auth/totp/verify", { recoveryCode: recoveryCodes[0] })).status).toBe(401);
  });

  it("locks the account after 5 wrong passwords", async () => {
    await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const c = new Client(app);
    for (let i = 0; i < 5; i++) expect((await c.req("POST", "/api/auth/login", { username: "marc", password: "wrong password!!" })).status).toBe(401);
    expect((await c.req("POST", "/api/auth/login", { username: "marc", password: PASSWORD })).status).toBe(423);
  });

  it("requires the CSRF header on writes", async () => {
    const res = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(403);
  });

  it("revoking a device signs it out immediately", async () => {
    const deviceId = newId();
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId });
    expect((await client.req("POST", `/api/devices/${deviceId}/revoke`)).status).toBe(200);
    expect((await client.req("GET", "/api/auth/me")).status).toBe(401);
  });

  it("stores the TOTP secret encrypted, never in plain text", async () => {
    const { secret } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const row = env.db.prepare("SELECT totp_secret_enc FROM users").get() as { totp_secret_enc: string };
    expect(row.totp_secret_enc).not.toContain(secret);
    expect(row.totp_secret_enc.startsWith("v1.")).toBe(true);
  });
});

describe("field encryption", () => {
  it("round trips and detects tampering", () => {
    const key = randomBytes(32);
    const blob = encryptField("secret value", key);
    expect(decryptField(blob, key)).toBe("secret value");
    const parts = blob.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptField(parts.join("."), key)).toThrow();
    expect(() => decryptField(blob, randomBytes(32))).toThrow();
  });
});
