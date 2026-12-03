import { api, ApiError, deviceHeaders, OfflineError, type Fetch } from "./api.js";
import type { LocalDB } from "./db.js";
import { uuidv7 } from "./uuid.js";
import { MAX_OPS_PER_PUSH, SYNC_ENTITIES, type PullResponse, type PushResponse, type RecordMap, type SyncOp, type TaskRecord, type WritableEntity } from "../../../shared/sync.js";

export type SyncState = "synced" | "syncing" | "offline" | "error";
export interface SyncStatus {
  state: SyncState;
  pending: number;
  failed: number;
  lastSyncAt: string | null;
  message: string | null;
}

type Listener = (s: SyncStatus) => void;
type Row = Record<string, unknown> & { id: string; version: number };

/** Fields the server computes; the app never sends them. */
const SERVER_FIELDS = new Set(["id", "version", "server_seq", "created_at", "created_by", "updated_at", "updated_by", "deleted_at", "is_demo", "name_key", "phone_keys"]);

/**
 * Offline first sync (ADR-006). Local writes go to IndexedDB and an outbox in one transaction.
 * push(): sends outbox ops; idempotency keys make retries safe. pull(): fetches server changes after a cursor.
 */
export class SyncEngine {
  // Starts as "syncing": nothing has been confirmed with the server yet.
  private status: SyncStatus = { state: "syncing", pending: 0, failed: 0, lastSyncAt: null, message: null };
  private listeners = new Set<Listener>();
  private running: Promise<void> | null = null;

  constructor(
    private db: LocalDB,
    private f: Fetch = (...a) => fetch(...a),
    private userId: () => string | null = () => null,
  ) {}

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  private async set(patch: Partial<SyncStatus>): Promise<void> {
    const [pending, failed] = await Promise.all([this.db.outbox.count(), this.db.failedOps.count()]);
    this.status = { ...this.status, pending, failed, ...patch };
    for (const l of this.listeners) l(this.status);
  }

  async refreshCounts(): Promise<void> {
    await this.set({});
  }

  // ---------- local writes ----------

  /**
   * Creates or updates a record locally and queues it for the server, in one IndexedDB transaction.
   * `data` holds only the fields being set; the local copy shows the change immediately.
   */
  async save<E extends WritableEntity>(entity: E, data: Partial<RecordMap[E]>, id: string = (data.id as string | undefined) ?? uuidv7()): Promise<string> {
    const now = new Date().toISOString();
    const table = this.db.entityTable(entity);
    const send: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) if (!SERVER_FIELDS.has(k) && v !== undefined) send[k] = v;
    await this.db.transaction("rw", table, this.db.outbox, async () => {
      const existing = (await table.get(id)) as Row | undefined;
      const row: Row = existing
        ? { ...existing, ...send, updated_at: now, updated_by: this.userId() }
        : ({ ...send, id, version: 0, server_seq: 0, created_at: now, created_by: this.userId(), updated_at: now, updated_by: this.userId(), deleted_at: null, is_demo: 0 } as Row);
      await table.put(row);
      const op: SyncOp = { idempotencyKey: uuidv7(), entity, op: "upsert", id, baseVersion: existing && existing.version > 0 ? existing.version : null, data: send, clientTs: now };
      await this.db.outbox.add({ ...op, attempts: 0, lastError: null });
    });
    await this.set({});
    this.syncSoon();
    return id;
  }

  async remove(entity: WritableEntity, id: string): Promise<void> {
    const table = this.db.entityTable(entity);
    await this.db.transaction("rw", table, this.db.outbox, async () => {
      const existing = (await table.get(id)) as Row | undefined;
      if (!existing) return;
      await table.delete(id);
      if (existing.version === 0) {
        // Never reached the server: drop its queued ops instead of sending a create and a delete.
        await this.db.outbox.where("id").equals(id).delete();
        return;
      }
      await this.db.outbox.add({ idempotencyKey: uuidv7(), entity, op: "delete", id, baseVersion: existing.version, clientTs: new Date().toISOString(), attempts: 0, lastError: null });
    });
    await this.set({});
    this.syncSoon();
  }

  /** Compatibility helpers used by the tasks screen. */
  saveTask(input: Partial<TaskRecord> & { title: string }, id?: string): Promise<string> {
    const data: Partial<TaskRecord> = { title: input.title };
    for (const k of ["notes", "status", "priority", "due_date", "owner_user_id", "linked_table", "linked_id"] as const) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
    if (!id) {
      // Same defaults as the server, so a new task shows correctly on this device before it syncs.
      if (data.owner_user_id === undefined) data.owner_user_id = this.userId();
      if (data.status === undefined) data.status = "open";
      if (data.priority === undefined) data.priority = "normal";
    }
    return this.save("tasks", data, id ?? input.id ?? uuidv7());
  }

  deleteTask(id: string): Promise<void> {
    return this.remove("tasks", id);
  }

  // ---------- sync ----------

  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  syncSoon(delay = 300): void {
    if (this.disposed) return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    // A background sync must never throw where nobody listens; failures are already shown in the status.
    this.syncTimer = setTimeout(() => void this.sync().catch(() => undefined), delay);
  }

  private disposed = false;
  /** Stops pending background syncs (sign out, tests). */
  dispose(): void {
    this.disposed = true;
    if (this.syncTimer) clearTimeout(this.syncTimer);
  }

  /** One sync run at a time; concurrent callers share it. */
  sync(): Promise<void> {
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<void> {
    try {
      await this.set({ state: "syncing", message: null });
      await this.uploadFiles();
      await this.push();
      await this.pull();
      await api<{ staleDays: number }>("/api/settings/numbers", {}, this.f)
        .then((r) => this.db.setMeta("staleDays", r.staleDays))
        .catch(() => undefined);
      await this.set({ state: "synced", lastSyncAt: new Date().toISOString(), message: null });
    } catch (e) {
      if (e instanceof OfflineError) await this.set({ state: "offline", message: null });
      else await this.set({ state: "error", message: e instanceof Error ? e.message : String(e) });
      if (e instanceof ApiError && e.status === 401) throw e;
    }
  }

  /** Photos taken offline go up first, so the records that point at them never point at nothing for long. */
  private async uploadFiles(): Promise<void> {
    // Files the server refused for good (type or size) stay on the device with their error, and are not retried.
    const files = (await this.db.pendingFiles.toArray()).filter((f) => f.attempts < 99);
    for (const f of files) {
      const fd = new FormData();
      fd.set("file", f.blob, f.name);
      fd.set("id", f.id);
      if (f.linkedTable) fd.set("linked_table", f.linkedTable);
      if (f.linkedId) fd.set("linked_id", f.linkedId);
      let res: Response;
      try {
        res = await this.f("/api/documents", { method: "POST", body: fd, headers: deviceHeaders(), credentials: "same-origin" });
      } catch {
        throw new OfflineError();
      }
      if (res.ok) await this.db.pendingFiles.delete(f.id);
      else if (res.status === 401) throw new ApiError(401, "unauthenticated", "Please sign in.");
      else if (res.status === 413 || res.status === 400) {
        // Never deleted: the only copy of the photo stays on the device, marked as refused.
        await this.db.pendingFiles.update(f.id, { attempts: 99, lastError: `HTTP ${res.status}` });
      } else {
        // Server busy, restarting or a proxy error: keep the photo and try again next sync.
        await this.db.pendingFiles.update(f.id, { attempts: f.attempts + 1, lastError: `HTTP ${res.status}` });
        return;
      }
    }
  }

  private async push(): Promise<void> {
    for (;;) {
      const batch = await this.db.outbox.orderBy("seq").limit(MAX_OPS_PER_PUSH).toArray();
      if (batch.length === 0) return;
      const ops: SyncOp[] = batch.map(({ seq: _s, attempts: _a, lastError: _l, ...op }) => op);
      const res = await api<PushResponse>("/api/sync/push", { method: "POST", body: { ops } }, this.f);
      const tables = SYNC_ENTITIES.map((e) => this.db.entityTable(e));
      await this.db.transaction("rw", [this.db.outbox, this.db.failedOps, ...tables], async () => {
        for (let i = 0; i < batch.length; i++) {
          const row = batch[i]!;
          const r = res.results[i];
          if (!r) continue;
          await this.db.outbox.delete(row.seq!);
          if (r.status === "rejected") {
            const { seq: _s, attempts: _a, lastError: _l, ...op } = row;
            await this.db.failedOps.add({ ...op, code: r.code, message: r.message, failedAt: new Date().toISOString() });
          } else {
            const table = this.db.entityTable(row.entity);
            const t = (await table.get(r.id)) as Row | undefined;
            if (t && t.version < r.version) await table.update(r.id, { version: r.version } as never);
          }
        }
      });
    }
  }

  private async pull(): Promise<void> {
    let cursor = (await this.db.getMeta<number>("cursor")) ?? 0;
    for (;;) {
      const res = await api<PullResponse>(`/api/sync/pull?since=${cursor}`, {}, this.f);
      const tables = SYNC_ENTITIES.map((e) => this.db.entityTable(e));
      await this.db.transaction("rw", [this.db.outbox, this.db.meta, ...tables], async () => {
        for (const entity of SYNC_ENTITIES) {
          const rows = (res.changes[entity] ?? []) as unknown as Row[];
          const table = this.db.entityTable(entity);
          for (const row of rows) {
            const hasPending = (await this.db.outbox.where("id").equals(row.id).count()) > 0;
            if (hasPending) continue; // a local edit not yet pushed wins locally until it is pushed
            if (row.deleted_at) await table.delete(row.id);
            else await table.put(row);
          }
        }
        await this.db.setMeta("cursor", res.cursor);
      });
      cursor = res.cursor;
      if (!res.hasMore) return;
    }
  }

  async dismissFailed(seq: number): Promise<void> {
    await this.db.failedOps.delete(seq);
    await this.set({});
  }
}
