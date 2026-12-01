import { z } from "zod";
import type { DB } from "../db/connection.js";
import type { UserRow } from "../auth/service.js";
import { writeAudit } from "../audit.js";
import { nowIso } from "../lib/time.js";
import { isUuid } from "../lib/ids.js";
import { can } from "../../../shared/permissions.js";
import { JSON_FIELDS, SYNC_ENTITIES, WRITABLE_ENTITIES, screeningStatus, type PullResponse, type ScreeningRecord, type ScreeningStatus, type SyncEntity, type SyncOp, type SyncOpResult } from "../../../shared/sync.js";
import { ENTITIES, PULL_RESOURCE } from "./entities.js";
import { LedgerError } from "../accounting/ledger.js";

export const opSchema = z.object({
  idempotencyKey: z.string().refine(isUuid, "idempotencyKey must be a UUID"),
  entity: z.enum(WRITABLE_ENTITIES),
  op: z.enum(["upsert", "delete"]),
  id: z.string().refine(isUuid, "id must be a UUID"),
  baseVersion: z.number().int().nonnegative().nullable(),
  data: z.record(z.string(), z.unknown()).optional(),
  clientTs: z.string(),
});

export function nextSeq(db: DB): number {
  return (db.prepare("UPDATE sync_counter SET value = value + 1 WHERE id = 1 RETURNING value").get() as { value: number }).value;
}

/** Server side screening status of a party (latest screening, plus a confirmed match that sticks). */
export function partyScreeningStatus(db: DB, partyId: string): ScreeningStatus {
  const rows = db.prepare("SELECT result, decision, next_due FROM screenings WHERE party_id = ? AND deleted_at IS NULL ORDER BY screened_at DESC").all(partyId) as Pick<
    ScreeningRecord,
    "result" | "decision" | "next_due"
  >[];
  const ever = rows.some((r) => r.decision === "confirmed" || r.result === "confirmed_match");
  return screeningStatus(rows[0], nowIso(), ever);
}

/** A name changed: the party's current screening no longer covers it, so it is due now. */
export function expireLatestScreening(db: DB, partyId: string): void {
  const t = nowIso();
  const latest = db.prepare("SELECT id FROM screenings WHERE party_id = ? AND deleted_at IS NULL ORDER BY screened_at DESC LIMIT 1").get(partyId) as { id: string } | undefined;
  if (latest) db.prepare("UPDATE screenings SET next_due = ?, version = version + 1, server_seq = ?, updated_at = ? WHERE id = ? AND next_due > ?").run(t, nextSeq(db), t, latest.id, t);
}

const NAME_FIELDS: Partial<Record<string, string[]>> = { parties: ["legal_name", "trade_name", "name_ar"], contacts: ["name", "name_ar", "party_id"] };
const STAGES_NEEDING_CLEAR_SCREENING = new Set(["screened", "approved", "active"]);

function reject(op: SyncOp, code: string, message: string): SyncOpResult {
  return { idempotencyKey: op.idempotencyKey, status: "rejected", id: op.id, code, message };
}

function toDb(value: unknown, isJson: boolean): unknown {
  if (value === undefined) return undefined;
  if (isJson) return JSON.stringify(value ?? []);
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

/**
 * Applies one client operation inside its own transaction (ADR-006).
 * Simple fields: last write wins; the overwritten values are kept in the audit log.
 * Constraint failures (for example a missing parent record) become a rejected op, never a server error.
 */
export function applyOp(db: DB, user: UserRow, deviceId: string | null, op: SyncOp, requestId: string | null): SyncOpResult {
  const seen = db.prepare("SELECT user_id, result_json FROM idempotency_keys WHERE key = ?").get(op.idempotencyKey) as
    | { user_id: string; result_json: string }
    | undefined;
  const seenFull = seen ? (db.prepare("SELECT entity, entity_id FROM idempotency_keys WHERE key = ?").get(op.idempotencyKey) as { entity: string; entity_id: string }) : null;
  if (seen) {
    if (seen.user_id !== user.id) return reject(op, "key_conflict", "Idempotency key already used by another user.");
    if (seenFull && (seenFull.entity !== op.entity || seenFull.entity_id !== op.id)) return reject(op, "key_conflict", "Idempotency key already used for a different record.");
    const prev = JSON.parse(seen.result_json) as SyncOpResult;
    if (prev.status === "applied") return { idempotencyKey: op.idempotencyKey, status: "duplicate", id: prev.id, version: prev.version };
    return prev;
  }
  let result: SyncOpResult;
  try {
    result = db.transaction(() => apply(db, user, deviceId, op, requestId))();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof LedgerError) result = reject(op, e.code, e.message);
    else if (/constraint|period is locked/i.test(msg)) result = reject(op, "invalid", `Database rule failed: ${msg}`);
    else throw e;
  }
  db.prepare("INSERT OR IGNORE INTO idempotency_keys (key, user_id, entity, entity_id, result_json, created_at) VALUES (?,?,?,?,?,?)").run(
    op.idempotencyKey,
    user.id,
    op.entity,
    op.id,
    JSON.stringify(result),
    nowIso(),
  );
  return result;
}

function apply(db: DB, user: UserRow, deviceId: string | null, op: SyncOp, requestId: string | null): SyncOpResult {
  const spec = ENTITIES[op.entity];
  const existing = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).get(op.id) as Record<string, unknown> | undefined;
  const t = nowIso();

  if (op.op === "delete") {
    if (!can(user.role, spec.resource, "delete")) return reject(op, "forbidden", "Your role cannot delete this.");
    if (!existing || existing.deleted_at) return reject(op, "not_found", "Record not found.");
    const denied = spec.canModify?.(existing, user);
    if (denied) return reject(op, "forbidden", denied);
    const blocked = spec.guardDelete?.(db, existing);
    if (blocked) return reject(op, "in_use", blocked);
    const version = (existing.version as number) + 1;
    db.prepare(`UPDATE ${spec.table} SET deleted_at = ?, updated_at = ?, updated_by = ?, version = ?, server_seq = ? WHERE id = ?`).run(t, t, user.id, version, nextSeq(db), op.id);
    spec.after?.(db, user, op.id, existing, true);
    writeAudit(db, { userId: user.id, deviceId, action: "delete", entity: spec.table, entityId: op.id, before: existing, requestId });
    return { idempotencyKey: op.idempotencyKey, status: "applied", id: op.id, version, overwrote: false };
  }

  if (existing && existing.deleted_at) return reject(op, "deleted", "This record was deleted on another device.");
  if (!existing && !can(user.role, spec.resource, "create")) return reject(op, "forbidden", "Your role cannot create this.");
  if (existing && !can(user.role, spec.resource, "update")) return reject(op, "forbidden", "Your role cannot edit this.");
  if (existing) {
    const denied = spec.canModify?.(existing, user);
    if (denied) return reject(op, "forbidden", denied);
  }
  const schema = existing ? spec.create.partial() : spec.create;
  const parsed = schema.safeParse(op.data ?? {});
  if (!parsed.success) return reject(op, "invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const data = parsed.data as Record<string, unknown>;
  const jsonSet = new Set(spec.json);

  // A supplier can only be marked screened, approved or active by someone allowed to decide screenings,
  // and only while its screening is clear.
  if (op.entity === "parties" && typeof data.supplier_stage === "string" && STAGES_NEEDING_CLEAR_SCREENING.has(data.supplier_stage) && data.supplier_stage !== existing?.supplier_stage) {
    if (!can(user.role, "screenings", "update")) return reject(op, "forbidden", "Only an Owner or Partner can mark a supplier screened, approved or active.");
    if (!existing || partyScreeningStatus(db, op.id) !== "clear") return reject(op, "screening_required", "Screen this supplier first: its OFAC screening must be clear.");
  }

  // Merge: start from the existing row (or defaults), apply only the fields the client sent.
  const merged: Record<string, unknown> = existing ? { ...existing } : { ...(spec.defaults?.(user) ?? {}) };
  for (const k of spec.columns) if (data[k] !== undefined) merged[k] = data[k];
  for (const k of spec.json) if (typeof merged[k] === "string") merged[k] = JSON.parse(merged[k] as string);
  const computed = spec.computed?.(merged) ?? {};
  const guardMsg = spec.guard?.(db, { ...merged, ...computed }, existing, user);
  if (guardMsg) return reject(op, "invalid", guardMsg);
  const cols = [...new Set([...spec.columns, ...Object.keys(computed)])];
  const values = cols.map((c) => (c in computed ? computed[c] : (toDb(merged[c], jsonSet.has(c)) ?? null)));
  const seq = nextSeq(db);

  if (!existing) {
    db.prepare(
      `INSERT INTO ${spec.table} (id, ${cols.join(", ")}, version, server_seq, created_at, created_by, updated_at, updated_by)
       VALUES (?, ${cols.map(() => "?").join(", ")}, 1, ?, ?, ?, ?, ?)`,
    ).run(op.id, ...values, seq, t, user.id, t, user.id);
    spec.after?.(db, user, op.id, undefined, false);
    writeAudit(db, { userId: user.id, deviceId, action: "create", entity: spec.table, entityId: op.id, after: data, requestId });
    if (op.entity === "contacts") expireLatestScreening(db, merged.party_id as string);
    return { idempotencyKey: op.idempotencyKey, status: "applied", id: op.id, version: 1, overwrote: false };
  }
  const version = (existing.version as number) + 1;
  db.prepare(`UPDATE ${spec.table} SET ${cols.map((c) => `${c} = ?`).join(", ")}, version = ?, server_seq = ?, updated_at = ?, updated_by = ? WHERE id = ?`).run(
    ...values,
    version,
    seq,
    t,
    user.id,
    op.id,
  );
  spec.after?.(db, user, op.id, existing, false);
  const nameFields = NAME_FIELDS[op.entity] ?? [];
  if (nameFields.some((f) => data[f] !== undefined && data[f] !== existing[f])) {
    if (op.entity === "parties") expireLatestScreening(db, op.id);
    if (op.entity === "contacts") {
      expireLatestScreening(db, merged.party_id as string);
      if (existing.party_id !== merged.party_id) expireLatestScreening(db, existing.party_id as string);
    }
  }
  const overwrote = op.baseVersion !== existing.version;
  writeAudit(db, { userId: user.id, deviceId, action: overwrote ? "update.lww_overwrite" : "update", entity: spec.table, entityId: op.id, before: existing, after: data, requestId });
  return { idempotencyKey: op.idempotencyKey, status: "applied", id: op.id, version, overwrote };
}

export function decodeRow(entity: SyncEntity, row: Record<string, unknown>): Record<string, unknown> {
  for (const f of JSON_FIELDS[entity] ?? []) {
    if (typeof row[f] === "string") {
      try {
        row[f] = JSON.parse(row[f] as string);
      } catch {
        row[f] = [];
      }
    }
  }
  return row;
}

/**
 * Changes after a cursor across all entities the user may read, in server_seq order.
 * Each table returns its smallest `limit` rows; the merged first `limit` rows are a correct page,
 * because any row at or below the page's last seq is among its own table's smallest rows.
 */
export function pull(db: DB, user: UserRow, since: number, limit = 500): PullResponse {
  const rows: { entity: SyncEntity; seq: number; row: Record<string, unknown> }[] = [];
  for (const entity of SYNC_ENTITIES) {
    if (!can(user.role, PULL_RESOURCE[entity], "read")) continue;
    const r = db.prepare(`SELECT * FROM ${entity} WHERE server_seq > ? ORDER BY server_seq LIMIT ?`).all(since, limit + 1) as Record<string, unknown>[];
    for (const row of r) rows.push({ entity, seq: row.server_seq as number, row });
  }
  rows.sort((a, b) => a.seq - b.seq);
  const page = rows.slice(0, limit);
  const changes: PullResponse["changes"] = {};
  for (const { entity, row } of page) ((changes[entity] ??= []) as unknown[]).push(decodeRow(entity, row));
  const cursor = page.length ? page[page.length - 1]!.seq : since;
  return { cursor, hasMore: rows.length > limit, changes };
}

export function markSynced(db: DB, deviceId: string | null): void {
  if (deviceId) db.prepare("UPDATE devices SET last_sync_at = ? WHERE id = ?").run(nowIso(), deviceId);
}
