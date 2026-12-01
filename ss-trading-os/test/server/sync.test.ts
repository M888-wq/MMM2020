import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { createApp } from "../../server/src/app.js";
import { newId } from "../../server/src/lib/ids.js";
import { Client, onboard, testCfg, testDb } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>["app"];
beforeEach(() => {
  env = testDb();
  app = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() }).app;
});
afterEach(() => env.cleanup());

const op = (over: Record<string, unknown> = {}) => ({
  idempotencyKey: newId(),
  entity: "tasks",
  op: "upsert",
  id: newId(),
  baseVersion: null,
  data: { title: "Call Sodicar about Castrol price list" },
  clientTs: new Date().toISOString(),
  ...over,
});

describe("sync push", () => {
  it("retrying the same operation never creates a duplicate", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const o = op();
    const first = await client.req("POST", "/api/sync/push", { ops: [o] });
    expect(first.json.results[0].status).toBe("applied");
    const again = await client.req("POST", "/api/sync/push", { ops: [o, o] });
    expect(again.json.results.map((r: { status: string }) => r.status)).toEqual(["duplicate", "duplicate"]);
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM tasks").get() as { n: number }).n).toBe(1);
  });

  it("last write wins on simple fields and the overwritten value is kept in the audit log", async () => {
    const a = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const b = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    const id = newId();
    await a.client.req("POST", "/api/sync/push", { ops: [op({ id, data: { title: "v1" } })] });
    await a.client.req("POST", "/api/sync/push", { ops: [op({ id, baseVersion: 1, data: { title: "marc edit" } })] });
    // Ihsan edited offline from version 1, without seeing Marc's change.
    const r = await b.client.req("POST", "/api/sync/push", { ops: [op({ id, baseVersion: 1, data: { title: "ihsan edit" } })] });
    expect(r.json.results[0]).toMatchObject({ status: "applied", overwrote: true, version: 3 });
    const audit = env.db.prepare("SELECT before_json FROM audit_log WHERE action = 'update.lww_overwrite'").get() as { before_json: string };
    expect(audit.before_json).toContain("marc edit");
  });

  it("rejects invalid data and enforces role permissions per operation", async () => {
    await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const { client } = await onboard(app, env.db, { role: "staff", username: "helper", deviceId: newId() });
    const id = newId();
    const bad = await client.req("POST", "/api/sync/push", { ops: [op({ data: { title: "" } })] });
    expect(bad.json.results[0].status).toBe("rejected");
    await client.req("POST", "/api/sync/push", { ops: [op({ id })] });
    const del = await client.req("POST", "/api/sync/push", { ops: [op({ id, op: "delete", baseVersion: 1 })] });
    expect(del.json.results[0]).toMatchObject({ status: "rejected", code: "forbidden" });
  });

  it("refuses pushes from a different device than the one that signed in", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    client.deviceId = newId();
    expect((await client.req("POST", "/api/sync/push", { ops: [op()] })).status).toBe(403);
  });
});

describe("sync pull", () => {
  it("returns changes after the cursor, including deletions, and records last sync time", async () => {
    const deviceId = newId();
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId });
    const id = newId();
    await client.req("POST", "/api/sync/push", { ops: [op({ id }), op()] });
    const p1 = await client.req("GET", "/api/sync/pull?since=0");
    expect(p1.json.changes.tasks).toHaveLength(2);
    await client.req("POST", "/api/sync/push", { ops: [op({ id, op: "delete", baseVersion: 1 })] });
    const p2 = await client.req("GET", `/api/sync/pull?since=${p1.json.cursor}`);
    expect(p2.json.changes.tasks).toHaveLength(1);
    expect(p2.json.changes.tasks[0].deleted_at).not.toBeNull();
    const dev = env.db.prepare("SELECT last_sync_at FROM devices WHERE id = ?").get(deviceId) as { last_sync_at: string | null };
    expect(dev.last_sync_at).not.toBeNull();
  });
});
