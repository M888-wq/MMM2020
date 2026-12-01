import { z } from "zod";
import type { DB } from "../db/connection.js";
import type { UserRow } from "../auth/service.js";
import { writeAudit } from "../audit.js";
import { nowIso } from "../lib/time.js";
import { isUuid } from "../lib/ids.js";
import { can } from "../../../shared/permissions.js";
import type { PullResponse, SyncOp, SyncOpResult, TaskRecord } from "../../../shared/sync.js";

const taskData = z
  .object({
    title: z.string().trim().min(1).max(500),
    notes: z.string().max(5000).nullable().optional(),
    status: z.enum(["open", "done", "cancelled"]).optional(),
    priority: z.enum(["low", "normal", "high"]).optional(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    owner_user_id: z.string().nullable().optional(),
    linked_table: z.string().max(64).nullable().optional(),
    linked_id: z.string().max(64).nullable().optional(),
  })
  .strict();

export const opSchema = z.object({
  idempotencyKey: z.string().refine(isUuid, "idempotencyKey must be a UUID"),
  entity: z.literal("tasks"),
  op: z.enum(["upsert", "delete"]),
  id: z.string().refine(isUuid, "id must be a UUID"),
  baseVersion: z.number().int().nonnegative().nullable(),
  data: z.record(z.string(), z.unknown()).optional(),
  clientTs: z.string(),
});

function nextSeq(db: DB): number {
  return (db.prepare("UPDATE sync_counter SET value = value + 1 WHERE id = 1 RETURNING value").get() as { value: number }).value;
}

function reject(op: SyncOp, code: string, message: string): SyncOpResult {
  return { idempotencyKey: op.idempotencyKey, status: "rejected", id: op.id, code, message };
}

/**
 * Applies one client operation inside its own transaction.
 * Simple fields: last write wins, the overwritten values are kept in the audit log (ADR-006).
 */
export function applyOp(db: DB, user: UserRow, deviceId: string | null, op: SyncOp, requestId: string | null): SyncOpResult {
  return db.transaction((): SyncOpResult => {
    const seen = db.prepare("SELECT user_id, result_json FROM idempotency_keys WHERE key = ?").get(op.idempotencyKey) as
      | { user_id: string; result_json: string }
      | undefined;
    if (seen) {
      if (seen.user_id !== user.id) return reject(op, "key_conflict", "Idempotency key already used by another user.");
      const prev = JSON.parse(seen.result_json) as SyncOpResult;
      if (prev.status === "applied") return { idempotencyKey: op.idempotencyKey, status: "duplicate", id: prev.id, version: prev.version };
      return prev;
    }

    const existing = db.prepare("SELECT * FROM tasks WHERE id = ?").get(op.id) as TaskRecord | undefined;
    const t = nowIso();
    let result: SyncOpResult;

    if (op.op === "delete") {
      if (!can(user.role, "tasks", "delete")) result = reject(op, "forbidden", "Your role cannot delete tasks.");
      else if (!existing || existing.deleted_at) result = reject(op, "not_found", "Task not found.");
      else {
        const seq = nextSeq(db);
        const version = existing.version + 1;
        db.prepare("UPDATE tasks SET deleted_at = ?, updated_at = ?, updated_by = ?, version = ?, server_seq = ? WHERE id = ?").run(t, t, user.id, version, seq, op.id);
        writeAudit(db, { userId: user.id, deviceId, action: "delete", entity: "tasks", entityId: op.id, before: existing, requestId });
        result = { idempotencyKey: op.idempotencyKey, status: "applied", id: op.id, version, overwrote: false };
      }
    } else {
      const parsed = taskData.safeParse(op.data ?? {});
      if (!parsed.success) result = reject(op, "invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      else if (existing && existing.deleted_at) result = reject(op, "deleted", "This task was deleted on another device.");
      else if (!existing && !can(user.role, "tasks", "create")) result = reject(op, "forbidden", "Your role cannot create tasks.");
      else if (existing && !can(user.role, "tasks", "update")) result = reject(op, "forbidden", "Your role cannot edit tasks.");
      else {
        const d = parsed.data;
        const seq = nextSeq(db);
        if (!existing) {
          db.prepare(
            `INSERT INTO tasks (id, title, notes, status, priority, due_date, owner_user_id, linked_table, linked_id, version, server_seq, created_at, created_by, updated_at, updated_by)
             VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?,?,?)`,
          ).run(op.id, d.title, d.notes ?? null, d.status ?? "open", d.priority ?? "normal", d.due_date ?? null, d.owner_user_id ?? user.id, d.linked_table ?? null, d.linked_id ?? null, seq, t, user.id, t, user.id);
          writeAudit(db, { userId: user.id, deviceId, action: "create", entity: "tasks", entityId: op.id, after: d, requestId });
          result = { idempotencyKey: op.idempotencyKey, status: "applied", id: op.id, version: 1, overwrote: false };
        } else {
          const version = existing.version + 1;
          const merged = {
            title: d.title,
            notes: d.notes === undefined ? existing.notes : d.notes,
            status: d.status ?? existing.status,
            priority: d.priority ?? existing.priority,
            due_date: d.due_date === undefined ? existing.due_date : d.due_date,
            owner_user_id: d.owner_user_id === undefined ? existing.owner_user_id : d.owner_user_id,
            linked_table: d.linked_table === undefined ? existing.linked_table : d.linked_table,
            linked_id: d.linked_id === undefined ? existing.linked_id : d.linked_id,
          };
          db.prepare(
            `UPDATE tasks SET title=?, notes=?, status=?, priority=?, due_date=?, owner_user_id=?, linked_table=?, linked_id=?, version=?, server_seq=?, updated_at=?, updated_by=? WHERE id=?`,
          ).run(merged.title, merged.notes, merged.status, merged.priority, merged.due_date, merged.owner_user_id, merged.linked_table, merged.linked_id, version, seq, t, user.id, op.id);
          const overwrote = op.baseVersion !== existing.version;
          writeAudit(db, { userId: user.id, deviceId, action: overwrote ? "update.lww_overwrite" : "update", entity: "tasks", entityId: op.id, before: existing, after: merged, requestId });
          result = { idempotencyKey: op.idempotencyKey, status: "applied", id: op.id, version, overwrote };
        }
      }
    }

    db.prepare("INSERT INTO idempotency_keys (key, user_id, entity, entity_id, result_json, created_at) VALUES (?,?,?,?,?,?)").run(
      op.idempotencyKey,
      user.id,
      op.entity,
      op.id,
      JSON.stringify(result),
      t,
    );
    return result;
  })();
}

export function pull(db: DB, user: UserRow, since: number, limit = 500): PullResponse {
  if (!can(user.role, "tasks", "read")) return { cursor: since, hasMore: false, changes: { tasks: [] } };
  const rows = db.prepare("SELECT * FROM tasks WHERE server_seq > ? ORDER BY server_seq LIMIT ?").all(since, limit + 1) as TaskRecord[];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const cursor = page.length ? page[page.length - 1]!.server_seq : since;
  return { cursor, hasMore, changes: { tasks: page } };
}

export function markSynced(db: DB, deviceId: string | null): void {
  if (deviceId) db.prepare("UPDATE devices SET last_sync_at = ? WHERE id = ?").run(nowIso(), deviceId);
}
