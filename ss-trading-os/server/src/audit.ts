import type { DB } from "./db/connection.js";
import { nowIso } from "./lib/time.js";

export interface AuditEntry {
  userId?: string | null;
  deviceId?: string | null;
  action: string;
  entity?: string | null;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  requestId?: string | null;
  ip?: string | null;
}

const SECRET_FIELDS = new Set(["password_hash", "totp_secret_enc", "token_hash", "code_hash"]);

/** Never write secrets into the audit log, even hashed ones. */
function redact(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value, (k, v) => (SECRET_FIELDS.has(k) ? "[redacted]" : v));
}

export function writeAudit(db: DB, e: AuditEntry): void {
  db.prepare(
    `INSERT INTO audit_log (at, user_id, device_id, action, entity, entity_id, before_json, after_json, request_id, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    nowIso(),
    e.userId ?? null,
    e.deviceId ?? null,
    e.action,
    e.entity ?? null,
    e.entityId ?? null,
    redact(e.before),
    redact(e.after),
    e.requestId ?? null,
    e.ip ?? null,
  );
}
