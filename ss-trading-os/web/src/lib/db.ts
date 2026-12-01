import Dexie, { type Table } from "dexie";
import type { SyncOp, TaskRecord } from "../../../shared/sync.js";

export interface OutboxRow extends SyncOp {
  seq?: number;
  attempts: number;
  lastError: string | null;
}

export interface FailedOpRow extends SyncOp {
  seq?: number;
  code: string;
  message: string;
  failedAt: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

/** Local offline store. One per browser profile; cleared when a different user signs in on the device. */
export class LocalDB extends Dexie {
  tasks!: Table<TaskRecord, string>;
  outbox!: Table<OutboxRow, number>;
  failedOps!: Table<FailedOpRow, number>;
  meta!: Table<MetaRow, string>;

  constructor(name = "sstos") {
    super(name);
    this.version(1).stores({
      tasks: "id, server_seq, status, owner_user_id, due_date",
      outbox: "++seq, idempotencyKey, id",
      failedOps: "++seq, id",
      meta: "key",
    });
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.meta.get(key))?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.meta.put({ key, value });
  }

  /** Wipes business data (used when another user signs in on this device). Device id is kept. */
  async clearBusinessData(): Promise<void> {
    await this.transaction("rw", this.tasks, this.outbox, this.failedOps, this.meta, async () => {
      await Promise.all([this.tasks.clear(), this.outbox.clear(), this.failedOps.clear()]);
      const keep = await this.meta.get("deviceId");
      await this.meta.clear();
      if (keep) await this.meta.put(keep);
    });
  }
}
