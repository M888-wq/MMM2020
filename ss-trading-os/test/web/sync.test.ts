import "fake-indexeddb/auto";
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { createApp } from "../../server/src/app.js";
import { newId } from "../../server/src/lib/ids.js";
import { LocalDB } from "../../web/src/lib/db.js";
import { SyncEngine } from "../../web/src/lib/sync.js";
import { setDevice } from "../../web/src/lib/api.js";
import { onboard, testCfg, testDb } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>["app"];
let online = true;
let local: LocalDB;

beforeEach(() => {
  env = testDb();
  app = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() }).app;
  online = true;
  local = new LocalDB(`test-${newId()}`);
});
afterEach(async () => {
  local.close();
  env.cleanup();
});

/** A fetch that talks to the real server app in memory, with the signed in cookie, and can be switched offline. */
function fetchFor(cookie: string): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!online) throw new TypeError("Failed to fetch");
    const headers = new Headers(init?.headers);
    headers.set("cookie", cookie);
    return app.request(String(input), { ...init, headers });
  }) as typeof fetch;
}

describe("offline outbox and sync", () => {
  it("records created offline sync exactly once when the connection returns", async () => {
    const deviceId = newId();
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId });
    setDevice({ id: deviceId, label: "test phone" });
    const engine = new SyncEngine(local, fetchFor(client.cookie), () => null);

    online = false;
    await engine.saveTask({ title: "Visit garage in Kafr Sousa" });
    await engine.saveTask({ title: "Follow up HYPCO" });
    await engine.sync();
    expect(engine.getStatus().state).toBe("offline");
    expect(engine.getStatus().pending).toBe(2);
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM tasks").get() as { n: number }).n).toBe(0);

    online = true;
    await engine.sync();
    expect(engine.getStatus()).toMatchObject({ state: "synced", pending: 0, failed: 0 });
    await engine.sync(); // a second run must not resend anything
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM tasks").get() as { n: number }).n).toBe(2);
    const localRows = await local.tasks.toArray();
    expect(localRows.every((r) => r.version === 1)).toBe(true);
  });

  it("a push whose response was lost is retried without creating a duplicate", async () => {
    const deviceId = newId();
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId });
    setDevice({ id: deviceId, label: "test phone" });
    let dropNextResponse = true;
    const base = fetchFor(client.cookie);
    const flaky = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await base(input, init);
      if (String(input).includes("/push") && dropNextResponse) {
        dropNextResponse = false;
        throw new TypeError("connection reset after the server applied the change");
      }
      return res;
    }) as typeof fetch;
    const engine = new SyncEngine(local, flaky, () => null);
    online = false;
    await engine.saveTask({ title: "Price check at Bab Sharqi" });
    online = true;
    await engine.sync();
    expect(engine.getStatus().state).toBe("offline");
    await engine.sync();
    expect(engine.getStatus().pending).toBe(0);
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM tasks").get() as { n: number }).n).toBe(1);
  });

  it("changes made on another device arrive by pull, and rejected ops are kept for review", async () => {
    const d1 = newId();
    const marc = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: d1 });
    setDevice({ id: d1, label: "phone" });
    const engine = new SyncEngine(local, fetchFor(marc.client.cookie), () => null);
    await marc.client.req("POST", "/api/sync/push", {
      ops: [{ idempotencyKey: newId(), entity: "tasks", op: "upsert", id: newId(), baseVersion: null, data: { title: "From laptop" }, clientTs: new Date().toISOString() }],
    });
    await engine.sync();
    expect((await local.tasks.toArray()).map((t) => t.title)).toEqual(["From laptop"]);

    await local.outbox.add({ idempotencyKey: newId(), entity: "tasks", op: "upsert", id: newId(), baseVersion: null, data: { title: "" }, clientTs: new Date().toISOString(), attempts: 0, lastError: null });
    await engine.sync();
    expect(engine.getStatus().failed).toBe(1);
  });
});

describe("local defaults", () => {
  it("a task created on the device is open and normal priority before it ever syncs", async () => {
    const engine = new SyncEngine(local, (async () => {
      throw new TypeError("offline");
    }) as typeof fetch, () => "user-1");
    const id = await engine.saveTask({ title: "Offline task" });
    engine.dispose();
    const row = await local.tasks.get(id);
    expect(row).toMatchObject({ status: "open", priority: "normal", owner_user_id: "user-1", version: 0 });
  });
});
