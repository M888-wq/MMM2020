import { api, ApiError, OfflineError, type Fetch } from "./api.js";
import type { LocalDB } from "./db.js";
import { uuidv7 } from "./uuid.js";
import { MAX_OPS_PER_PUSH, type PullResponse, type PushResponse, type SyncOp, type TaskRecord } from "../../../shared/sync.js";

export type SyncState = "synced" | "syncing" | "offline" | "error";
export interface SyncStatus {
  state: SyncState;
  pending: number;
  failed: number;
  lastSyncAt: string | null;
  message: string | null;
}

type Listener = (s: SyncStatus) => void;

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

  async saveTask(input: Partial<TaskRecord> & { title: string }, id = input.id ?? uuidv7()): Promise<string> {
    const now = new Date().toISOString();
    await this.db.transaction("rw", this.db.tasks, this.db.outbox, async () => {
      const existing = await this.db.tasks.get(id);
      const data: Record<string, unknown> = { title: input.title };
      for (const k of ["notes", "status", "priority", "due_date", "owner_user_id"] as const) if (input[k] !== undefined) data[k] = input[k];
      const row: TaskRecord = {
        id,
        title: input.title,
        notes: input.notes ?? existing?.notes ?? null,
        status: input.status ?? existing?.status ?? "open",
        priority: input.priority ?? existing?.priority ?? "normal",
        due_date: input.due_date !== undefined ? input.due_date : existing?.due_date ?? null,
        owner_user_id: input.owner_user_id !== undefined ? input.owner_user_id : existing?.owner_user_id ?? this.userId(),
        linked_table: existing?.linked_table ?? null,
        linked_id: existing?.linked_id ?? null,
        version: existing?.version ?? 0,
        server_seq: existing?.server_seq ?? 0,
        created_at: existing?.created_at ?? now,
        created_by: existing?.created_by ?? this.userId(),
        updated_at: now,
        updated_by: this.userId(),
        deleted_at: null,
        is_demo: 0,
      };
      await this.db.tasks.put(row);
      const op: SyncOp = { idempotencyKey: uuidv7(), entity: "tasks", op: "upsert", id, baseVersion: existing && existing.version > 0 ? existing.version : null, data, clientTs: now };
      await this.db.outbox.add({ ...op, attempts: 0, lastError: null });
    });
    await this.set({});
    void this.syncSoon();
    return id;
  }

  async deleteTask(id: string): Promise<void> {
    await this.db.transaction("rw", this.db.tasks, this.db.outbox, async () => {
      const existing = await this.db.tasks.get(id);
      if (!existing) return;
      await this.db.tasks.delete(id);
      const pendingCreate = (await this.db.outbox.where("id").equals(id).count()) > 0 && existing.version === 0;
      if (pendingCreate) {
        // Never reached the server: drop it locally instead of sending a create and a delete.
        await this.db.outbox.where("id").equals(id).delete();
        return;
      }
      await this.db.outbox.add({ idempotencyKey: uuidv7(), entity: "tasks", op: "delete", id, baseVersion: existing.version, clientTs: new Date().toISOString(), attempts: 0, lastError: null });
    });
    await this.set({});
    void this.syncSoon();
  }

  // ---------- sync ----------

  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  syncSoon(delay = 300): void {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.sync(), delay);
  }

  /** One sync run at a time; concurrent callers share it. */
  sync(): Promise<void> {
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<void> {
    await this.set({ state: "syncing", message: null });
    try {
      await this.push();
      await this.pull();
      await this.set({ state: "synced", lastSyncAt: new Date().toISOString(), message: null });
    } catch (e) {
      if (e instanceof OfflineError) await this.set({ state: "offline", message: null });
      else await this.set({ state: "error", message: e instanceof Error ? e.message : String(e) });
      if (e instanceof ApiError && e.status === 401) throw e;
    }
  }

  private async push(): Promise<void> {
    for (;;) {
      const batch = await this.db.outbox.orderBy("seq").limit(MAX_OPS_PER_PUSH).toArray();
      if (batch.length === 0) return;
      const ops: SyncOp[] = batch.map(({ seq: _s, attempts: _a, lastError: _l, ...op }) => op);
      const res = await api<PushResponse>("/api/sync/push", { method: "POST", body: { ops } }, this.f);
      await this.db.transaction("rw", this.db.outbox, this.db.failedOps, this.db.tasks, async () => {
        for (let i = 0; i < batch.length; i++) {
          const row = batch[i]!;
          const r = res.results[i];
          if (!r) continue;
          await this.db.outbox.delete(row.seq!);
          if (r.status === "rejected") {
            const { seq: _s, attempts: _a, lastError: _l, ...op } = row;
            await this.db.failedOps.add({ ...op, code: r.code, message: r.message, failedAt: new Date().toISOString() });
          } else {
            const t = await this.db.tasks.get(r.id);
            if (t && t.version < r.version) await this.db.tasks.update(r.id, { version: r.version });
          }
        }
      });
    }
  }

  private async pull(): Promise<void> {
    let cursor = (await this.db.getMeta<number>("cursor")) ?? 0;
    for (;;) {
      const res = await api<PullResponse>(`/api/sync/pull?since=${cursor}`, {}, this.f);
      await this.db.transaction("rw", this.db.tasks, this.db.outbox, this.db.meta, async () => {
        for (const row of res.changes.tasks) {
          const hasPending = (await this.db.outbox.where("id").equals(row.id).count()) > 0;
          if (hasPending) continue; // local edit not yet pushed wins locally until it is pushed
          if (row.deleted_at) await this.db.tasks.delete(row.id);
          else await this.db.tasks.put(row);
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
