/** Wire format shared by the PWA outbox and the server sync endpoint (ADR-006). */
export type SyncEntity = "tasks";

export interface SyncOp {
  /** Unique per change. Retrying the same op never applies it twice. */
  idempotencyKey: string;
  entity: SyncEntity;
  op: "upsert" | "delete";
  /** Record id, a UUIDv7 generated on the client. */
  id: string;
  /** The version the client last saw; null when creating. */
  baseVersion: number | null;
  data?: Record<string, unknown>;
  clientTs: string;
}

export type SyncOpResult =
  | { idempotencyKey: string; status: "applied"; id: string; version: number; overwrote: boolean }
  | { idempotencyKey: string; status: "duplicate"; id: string; version: number }
  | { idempotencyKey: string; status: "rejected"; id: string; code: string; message: string };

export interface PushRequest {
  ops: SyncOp[];
}
export interface PushResponse {
  results: SyncOpResult[];
}

export interface TaskRecord {
  id: string;
  title: string;
  notes: string | null;
  status: "open" | "done" | "cancelled";
  priority: "low" | "normal" | "high";
  due_date: string | null;
  owner_user_id: string | null;
  linked_table: string | null;
  linked_id: string | null;
  version: number;
  server_seq: number;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
  deleted_at: string | null;
  is_demo: number;
}

export interface PullResponse {
  cursor: number;
  hasMore: boolean;
  changes: { tasks: TaskRecord[] };
}

export const MAX_OPS_PER_PUSH = 200;
