import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import { generateSecret, generateURI, verify as totpVerify } from "otplib";
import type { DB } from "../db/connection.js";
import { newId } from "../lib/ids.js";
import { addMs, nowIso, now } from "../lib/time.js";
import { decryptField, encryptField, randomToken, sha256 } from "../lib/crypto.js";
import { writeAudit } from "../audit.js";
import type { Role } from "../../../shared/permissions.js";

export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000;
export const PENDING_SESSION_MS = 15 * 60 * 1000;
export const LOCKOUT_AFTER = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;
export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
export const RECOVERY_CODE_COUNT = 10;

export type SessionState = "pending_2fa_setup" | "pending_2fa" | "full";

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  language: "ar" | "en";
  digits: "latn" | "arab";
  time_zone: string;
  theme: "dark" | "light";
  password_hash: string | null;
  totp_secret_enc: string | null;
  totp_enabled_at: string | null;
  status: "active" | "disabled";
  failed_logins: number;
  locked_until: string | null;
}

export interface SessionRow {
  id: string;
  user_id: string;
  device_id: string | null;
  state: SessionState;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export class AuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: 400 | 401 | 403 | 404 | 409 | 423 | 429 = 400,
  ) {
    super(message);
  }
}

export interface Ctx {
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

// ---------- passwords ----------

export const PASSWORD_MIN = 12;

export function checkPasswordPolicy(password: string, username: string): void {
  if (password.length < PASSWORD_MIN) throw new AuthError("password_too_short", `Password must be at least ${PASSWORD_MIN} characters.`);
  if (password.length > 256) throw new AuthError("password_too_long", "Password is too long.");
  if (username && password.toLowerCase().includes(username.toLowerCase()))
    throw new AuthError("password_contains_username", "Password must not contain the username.");
}

export function hashPassword(password: string): Promise<string> {
  // @node-rs/argon2 defaults to Argon2id.
  return argonHash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argonVerify(hash, password);
}

// ---------- users and invites ----------

export function getUserById(db: DB, id: string): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE id = ? AND deleted_at IS NULL").get(id) as UserRow | undefined;
}

export function getUserByUsername(db: DB, username: string): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE username = ? AND deleted_at IS NULL").get(username) as UserRow | undefined;
}

export function publicUser(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    role: u.role,
    language: u.language,
    digits: u.digits,
    timeZone: u.time_zone,
    theme: u.theme,
    totpEnabled: Boolean(u.totp_enabled_at),
  };
}

export function createInvite(
  db: DB,
  input: { role: Role; displayName: string; createdBy: string | null },
  ctx: Ctx = {},
): { id: string; token: string; expiresAt: string } {
  const token = randomToken();
  const id = newId();
  const created = nowIso();
  const expiresAt = addMs(created, INVITE_TTL_MS);
  db.transaction(() => {
    db.prepare(
      "INSERT INTO invites (id, token_hash, role, display_name, expires_at, created_at, created_by) VALUES (?,?,?,?,?,?,?)",
    ).run(id, sha256(token), input.role, input.displayName, expiresAt, created, input.createdBy);
    writeAudit(db, {
      userId: input.createdBy,
      action: "invite.create",
      entity: "invites",
      entityId: id,
      after: { role: input.role, displayName: input.displayName, expiresAt },
      ...ctxAudit(ctx),
    });
  })();
  return { id, token, expiresAt };
}

interface InviteRow {
  id: string;
  role: Role;
  display_name: string;
  expires_at: string;
  used_at: string | null;
}

export function findValidInvite(db: DB, token: string): InviteRow {
  const inv = db.prepare("SELECT * FROM invites WHERE token_hash = ?").get(sha256(token)) as InviteRow | undefined;
  if (!inv) throw new AuthError("invite_invalid", "This invite link is not valid.", 404);
  if (inv.used_at) throw new AuthError("invite_used", "This invite link was already used.", 409);
  if (inv.expires_at < nowIso()) throw new AuthError("invite_expired", "This invite link has expired. Ask for a new one.", 409);
  return inv;
}

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/i;

export async function acceptInvite(
  db: DB,
  input: { token: string; username: string; password: string; language: "ar" | "en" },
  ctx: Ctx = {},
): Promise<{ user: UserRow; sessionToken: string }> {
  const inv = findValidInvite(db, input.token);
  const username = input.username.trim();
  if (!USERNAME_RE.test(username))
    throw new AuthError("username_invalid", "Username must be 3 to 32 letters, digits, dots, dashes or underscores.");
  if (getUserByUsername(db, username)) throw new AuthError("username_taken", "That username is taken.", 409);
  checkPasswordPolicy(input.password, username);
  const passwordHash = await hashPassword(input.password);
  const id = newId();
  const t = nowIso();
  let sessionToken = "";
  db.transaction(() => {
    // Re-check inside the transaction so a double submit cannot use one invite twice.
    findValidInvite(db, input.token);
    db.prepare(
      `INSERT INTO users (id, username, display_name, role, language, password_hash, created_at, created_by, updated_at, updated_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, username, inv.display_name, inv.role, input.language, passwordHash, t, null, t, id);
    db.prepare("UPDATE invites SET used_at = ?, used_by = ? WHERE id = ?").run(t, id, inv.id);
    writeAudit(db, { userId: id, action: "user.create_from_invite", entity: "users", entityId: id, after: { username, role: inv.role }, ...ctxAudit(ctx) });
    sessionToken = createSession(db, { userId: id, state: "pending_2fa_setup" }, ctx);
  })();
  return { user: getUserById(db, id)!, sessionToken };
}

// ---------- sessions ----------

export function createSession(db: DB, input: { userId: string; state: SessionState; deviceId?: string | null }, ctx: Ctx = {}): string {
  const token = randomToken();
  const t = nowIso();
  const expires = input.state === "full" ? addMs(t, SESSION_IDLE_MS) : addMs(t, PENDING_SESSION_MS);
  db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, device_id, state, created_at, last_seen_at, expires_at, ip, user_agent)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(newId(), sha256(token), input.userId, input.deviceId ?? null, input.state, t, t, expires, ctx.ip ?? null, ctx.userAgent ?? null);
  return token;
}

/** Returns the live session for a token, sliding its idle expiry. Expired or revoked sessions return undefined. */
export function resolveSession(db: DB, token: string | undefined): (SessionRow & { user: UserRow }) | undefined {
  if (!token) return undefined;
  const s = db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(sha256(token)) as SessionRow | undefined;
  const t = nowIso();
  if (!s || s.revoked_at || s.expires_at <= t) return undefined;
  const user = getUserById(db, s.user_id);
  if (!user || user.status !== "active") return undefined;
  // A fully signed in session without a device cannot be listed or revoked, so it is never valid.
  if (s.state === "full" && !s.device_id) return undefined;
  if (s.device_id) {
    const dev = db.prepare("SELECT revoked_at FROM devices WHERE id = ?").get(s.device_id) as { revoked_at: string | null } | undefined;
    if (!dev || dev.revoked_at) return undefined;
  }
  if (s.state === "full" && Date.parse(t) - Date.parse(s.last_seen_at) > 60_000) {
    const absolute = addMs(s.created_at, SESSION_ABSOLUTE_MS);
    const idle = addMs(t, SESSION_IDLE_MS);
    const expires = idle < absolute ? idle : absolute;
    db.prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?").run(t, expires, s.id);
    s.last_seen_at = t;
    s.expires_at = expires;
  }
  return { ...s, user };
}

export function revokeSession(db: DB, sessionId: string, by: string | null, ctx: Ctx = {}): void {
  db.transaction(() => {
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(nowIso(), sessionId);
    writeAudit(db, { userId: by, action: "session.revoke", entity: "sessions", entityId: sessionId, ...ctxAudit(ctx) });
  })();
}

/** Upgrades to a full session bound to a device, with a NEW token (no session fixation across the 2FA step). */
function upgradeSession(db: DB, sessionId: string, deviceId: string): string {
  const t = nowIso();
  const token = randomToken();
  db.prepare("UPDATE sessions SET state = 'full', token_hash = ?, device_id = ?, last_seen_at = ?, expires_at = ? WHERE id = ?").run(
    sha256(token),
    deviceId,
    t,
    addMs(t, SESSION_IDLE_MS),
    sessionId,
  );
  return token;
}

/** Revokes every session of a user (Owner action, and after a lockout during 2FA). */
export function revokeAllSessions(db: DB, userId: string, by: string | null, ctx: Ctx = {}): number {
  return db.transaction(() => {
    const r = db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(nowIso(), userId);
    writeAudit(db, { userId: by, action: "session.revoke_all", entity: "users", entityId: userId, after: { count: r.changes }, ...ctxAudit(ctx) });
    return r.changes;
  })();
}

/**
 * Counts a failed password or 2FA attempt atomically and locks the account at the limit.
 * One SQL statement, so parallel attempts cannot overwrite each other's count.
 */
function recordFailure(db: DB, userId: string): { failed: number; lockedUntil: string | null } {
  const lockUntil = addMs(nowIso(), LOCKOUT_MS);
  return db
    .prepare(
      `UPDATE users SET failed_logins = failed_logins + 1,
         locked_until = CASE WHEN failed_logins + 1 >= ? THEN ? ELSE locked_until END
       WHERE id = ? RETURNING failed_logins AS failed, locked_until AS lockedUntil`,
    )
    .get(LOCKOUT_AFTER, lockUntil, userId) as { failed: number; lockedUntil: string | null };
}

function isLocked(db: DB, userId: string): boolean {
  const r = db.prepare("SELECT locked_until FROM users WHERE id = ?").get(userId) as { locked_until: string | null } | undefined;
  return Boolean(r?.locked_until && r.locked_until > nowIso());
}

// ---------- login ----------

const DUMMY_HASH_PROMISE = hashPassword("dummy-password-for-timing");

export async function login(
  db: DB,
  input: { username: string; password: string },
  ctx: Ctx = {},
): Promise<{ sessionToken: string; state: SessionState; user: UserRow }> {
  const user = getUserByUsername(db, input.username.trim());
  if (!user || !user.password_hash || user.status !== "active") {
    await verifyPassword(await DUMMY_HASH_PROMISE, input.password).catch(() => false);
    // Only a well formed username is logged: a password typed into the username field must never be stored.
    const shown = USERNAME_RE.test(input.username.trim()) ? input.username.trim() : "[not a valid username]";
    writeAudit(db, { action: "login.fail", entity: "users", after: { username: shown }, ...ctxAudit(ctx) });
    throw new AuthError("bad_credentials", "Wrong username or password.", 401);
  }
  if (isLocked(db, user.id)) {
    writeAudit(db, { userId: user.id, action: "login.locked", entity: "users", entityId: user.id, ...ctxAudit(ctx) });
    throw new AuthError("locked", "Too many failed attempts. Try again in 15 minutes.", 423);
  }
  const ok = await verifyPassword(user.password_hash, input.password);
  if (!ok) {
    const r = recordFailure(db, user.id);
    writeAudit(db, { userId: user.id, action: "login.fail", entity: "users", entityId: user.id, after: { failed: r.failed }, ...ctxAudit(ctx) });
    throw new AuthError("bad_credentials", "Wrong username or password.", 401);
  }
  // Re-check after the slow hash: a lock set by a parallel attempt still applies.
  if (isLocked(db, user.id)) throw new AuthError("locked", "Too many failed attempts. Try again in 15 minutes.", 423);
  // Failure count is reset only after the second factor succeeds, so a known password does not reset 2FA guessing.
  const state: SessionState = user.totp_enabled_at ? "pending_2fa" : "pending_2fa_setup";
  const sessionToken = createSession(db, { userId: user.id, state }, ctx);
  writeAudit(db, { userId: user.id, action: "login.password_ok", entity: "users", entityId: user.id, after: { next: state }, ...ctxAudit(ctx) });
  return { sessionToken, state, user };
}

// ---------- 2FA (TOTP) ----------

const ISSUER = "SS Trading OS";
// In memory guard against reusing the same code twice within its validity window.
const lastUsedCode = new Map<string, string>();

export function beginTotpSetup(db: DB, user: UserRow, fieldKey: Buffer): { secret: string; uri: string } {
  if (user.totp_enabled_at) throw new AuthError("totp_already_enabled", "Two factor authentication is already set up.", 409);
  const secret = generateSecret();
  db.prepare("UPDATE users SET totp_secret_enc = ?, updated_at = ? WHERE id = ?").run(encryptField(secret, fieldKey), nowIso(), user.id);
  return { secret, uri: generateURI({ issuer: ISSUER, label: user.username, secret }) };
}

async function checkTotp(user: UserRow, code: string, fieldKey: Buffer): Promise<boolean> {
  if (!user.totp_secret_enc || !/^\d{6}$/.test(code)) return false;
  if (lastUsedCode.get(user.id) === code) return false;
  const secret = decryptField(user.totp_secret_enc, fieldKey);
  const result = await totpVerify({ secret, token: code, epochTolerance: 30 });
  if (result.valid) lastUsedCode.set(user.id, code);
  return result.valid;
}

export interface DeviceInput {
  deviceId: string | null;
  deviceLabel: string | null;
}

function attachDevice(db: DB, userId: string, dev: DeviceInput, ctx: Ctx): string | null {
  if (!dev.deviceId) return null;
  const existing = db.prepare("SELECT user_id, revoked_at FROM devices WHERE id = ?").get(dev.deviceId) as
    | { user_id: string; revoked_at: string | null }
    | undefined;
  const t = nowIso();
  if (existing) {
    if (existing.user_id !== userId || existing.revoked_at)
      throw new AuthError("device_revoked", "This device was signed out remotely. Clear the app data on this device to continue.", 403);
    db.prepare("UPDATE devices SET last_seen_at = ?, user_agent = ? WHERE id = ?").run(t, ctx.userAgent ?? null, dev.deviceId);
  } else {
    db.prepare("INSERT INTO devices (id, user_id, label, user_agent, created_at, last_seen_at) VALUES (?,?,?,?,?,?)").run(
      dev.deviceId,
      userId,
      (dev.deviceLabel ?? "Unnamed device").slice(0, 80),
      ctx.userAgent ?? null,
      t,
      t,
    );
    writeAudit(db, { userId, deviceId: dev.deviceId, action: "device.register", entity: "devices", entityId: dev.deviceId, ...ctxAudit(ctx) });
  }
  return dev.deviceId;
}

export async function confirmTotpSetup(
  db: DB,
  session: SessionRow & { user: UserRow },
  code: string,
  dev: DeviceInput,
  fieldKey: Buffer,
  ctx: Ctx = {},
): Promise<{ recoveryCodes: string[]; sessionToken: string }> {
  if (session.state !== "pending_2fa_setup") throw new AuthError("wrong_state", "Two factor setup is not pending.", 409);
  if (!dev.deviceId) throw new AuthError("device_required", "This device did not identify itself. Reload the app and try again.", 400);
  if (!(await checkTotp(session.user, code, fieldKey))) throw new AuthError("bad_code", "That code is not correct. Check the time on your phone and try again.", 401);
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = randomToken(8).replace(/[^A-Za-z0-9]/g, "").slice(0, 10).toUpperCase();
    return `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
  });
  let sessionToken = "";
  db.transaction(() => {
    const t = nowIso();
    db.prepare("UPDATE users SET totp_enabled_at = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(t, t, session.user.id, session.user.id);
    db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(session.user.id);
    db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?").run(session.user.id);
    const ins = db.prepare("INSERT INTO recovery_codes (id, user_id, code_hash, created_at) VALUES (?,?,?,?)");
    for (const c of codes) ins.run(newId(), session.user.id, sha256(c), t);
    const deviceId = attachDevice(db, session.user.id, dev, ctx)!;
    sessionToken = upgradeSession(db, session.id, deviceId);
    writeAudit(db, { userId: session.user.id, deviceId, action: "totp.enable", entity: "users", entityId: session.user.id, ...ctxAudit(ctx) });
  })();
  return { recoveryCodes: codes, sessionToken };
}

export async function verifySecondFactor(
  db: DB,
  session: SessionRow & { user: UserRow },
  input: { code?: string; recoveryCode?: string },
  dev: DeviceInput,
  fieldKey: Buffer,
  ctx: Ctx = {},
): Promise<{ sessionToken: string }> {
  if (session.state !== "pending_2fa") throw new AuthError("wrong_state", "No sign in is waiting for a code.", 409);
  if (!dev.deviceId) throw new AuthError("device_required", "This device did not identify itself. Reload the app and try again.", 400);
  if (isLocked(db, session.user.id)) {
    revokeSession(db, session.id, session.user.id, ctx);
    throw new AuthError("locked", "Too many failed attempts. Try again in 15 minutes.", 423);
  }
  let method = "totp";
  let ok = false;
  if (input.code) ok = await checkTotp(session.user, input.code, fieldKey);
  else if (input.recoveryCode) {
    method = "recovery_code";
    const normalized = input.recoveryCode.trim().toUpperCase();
    const row = db.prepare("SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL").get(
      session.user.id,
      sha256(normalized),
    ) as { id: string } | undefined;
    if (row) {
      db.prepare("UPDATE recovery_codes SET used_at = ? WHERE id = ?").run(nowIso(), row.id);
      ok = true;
    }
  }
  if (!ok) {
    // 2FA failures count toward the same lockout as wrong passwords, so codes cannot be guessed at length.
    const r = recordFailure(db, session.user.id);
    writeAudit(db, { userId: session.user.id, action: "login.2fa_fail", entity: "users", entityId: session.user.id, after: { method, failed: r.failed }, ...ctxAudit(ctx) });
    if (r.lockedUntil && r.lockedUntil > nowIso()) {
      revokeSession(db, session.id, session.user.id, ctx);
      throw new AuthError("locked", "Too many failed attempts. Try again in 15 minutes.", 423);
    }
    throw new AuthError("bad_code", "That code is not correct.", 401);
  }
  let sessionToken = "";
  db.transaction(() => {
    const deviceId = attachDevice(db, session.user.id, dev, ctx)!;
    db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?").run(session.user.id);
    sessionToken = upgradeSession(db, session.id, deviceId);
    writeAudit(db, { userId: session.user.id, deviceId, action: "login.success", entity: "users", entityId: session.user.id, after: { method }, ...ctxAudit(ctx) });
  })();
  return { sessionToken };
}

export function remainingRecoveryCodes(db: DB, userId: string): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL").get(userId) as { n: number }).n;
}

// ---------- devices ----------

export function listDevices(db: DB, userId: string) {
  return db
    .prepare("SELECT id, label, user_agent, created_at, last_seen_at, last_sync_at, revoked_at FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC")
    .all(userId);
}

export function revokeDevice(db: DB, actor: UserRow, deviceId: string, ctx: Ctx = {}): void {
  const dev = db.prepare("SELECT user_id FROM devices WHERE id = ?").get(deviceId) as { user_id: string } | undefined;
  if (!dev) throw new AuthError("not_found", "Device not found.", 404);
  if (dev.user_id !== actor.id && actor.role !== "owner") throw new AuthError("forbidden", "You can only sign out your own devices.", 403);
  db.transaction(() => {
    const t = nowIso();
    db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ?").run(t, deviceId);
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").run(t, deviceId);
    writeAudit(db, { userId: actor.id, action: "device.revoke", entity: "devices", entityId: deviceId, ...ctxAudit(ctx) });
  })();
}

export function ctxAudit(ctx: Ctx) {
  return { ip: ctx.ip ?? null, requestId: ctx.requestId ?? null };
}

export function _resetTotpReplayGuard(): void {
  lastUsedCode.clear();
}

export { now };
