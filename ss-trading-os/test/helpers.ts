import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { generate } from "otplib";
import { openDatabase, type DB } from "../server/src/db/connection.js";
import { migrateUp } from "../server/src/db/migrate.js";
import { createApp } from "../server/src/app.js";
import { createInvite, _resetTotpReplayGuard } from "../server/src/auth/service.js";
import type { Role } from "../shared/permissions.js";

export function tempDir(prefix = "sstos-test-"): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function testDb(): { db: DB; dir: string; cleanup: () => void } {
  const t = tempDir();
  const db = openDatabase(join(t.dir, "sstos.sqlite"));
  migrateUp(db);
  return { db, dir: t.dir, cleanup: () => { db.close(); t.cleanup(); } };
}

export function testCfg(dir: string, extra: Record<string, unknown> = {}) {
  return {
    fieldKey: randomBytes(32),
    publicUrl: "http://localhost:8080",
    instance: "test",
    dataDir: dir,
    dbPath: join(dir, "sstos.sqlite"),
    documentsDir: join(dir, "documents"),
    backupsDir: join(dir, "backups"),
    backupRecipients: [] as string[],
    backupDirs: [] as string[],
    tls: null,
    ...extra,
  };
}

/** A tiny HTTP client against the Hono app with a cookie jar, the CSRF header and a device id. */
export class Client {
  cookie = "";
  constructor(public app: ReturnType<typeof createApp>["app"], public deviceId: string | null = null) {}
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { "content-type": "application/json", "x-sstos": "1", ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (this.deviceId) { h["x-device-id"] = this.deviceId; h["x-device-label"] = "test phone"; }
    const res = await this.app.request(path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get("set-cookie");
    if (set) {
      const m = /sstos_session=([^;]*)/.exec(set);
      if (m) this.cookie = m[1] ? `sstos_session=${m[1]}` : "";
    }
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json };
  }
}

/** Runs invite, accept, 2FA setup; returns a fully signed in client plus the TOTP secret. */
export async function onboard(app: Client["app"], db: DB, opts: { role: Role; username: string; deviceId: string }) {
  _resetTotpReplayGuard();
  const inv = createInvite(db, { role: opts.role, displayName: opts.username, createdBy: null });
  const c = new Client(app, opts.deviceId);
  const a = await c.req("POST", "/api/auth/accept", { token: inv.token, username: opts.username, password: "correct horse battery staple", language: "en" });
  if (a.status !== 200) throw new Error(`accept failed: ${JSON.stringify(a.json)}`);
  const b = await c.req("POST", "/api/auth/totp/begin");
  const secret = b.json.secret as string;
  const code = await generate({ secret });
  const conf = await c.req("POST", "/api/auth/totp/confirm", { code });
  if (conf.status !== 200) throw new Error(`confirm failed: ${JSON.stringify(conf.json)}`);
  return { client: c, secret, recoveryCodes: conf.json.recoveryCodes as string[] };
}
