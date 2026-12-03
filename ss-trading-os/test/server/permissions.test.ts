import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { createApp } from "../../server/src/app.js";
import { ACTIONS, MATRIX, RESOURCES, ROLES, can } from "../../shared/permissions.js";
import { newId } from "../../server/src/lib/ids.js";
import { Client, onboard, testCfg, testDb } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let built: ReturnType<typeof createApp>;
beforeEach(() => {
  env = testDb();
  built = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() });
});
afterEach(() => env.cleanup());

describe("permission matrix", () => {
  it("denies by default: unknown role, unknown resource and missing role are refused", () => {
    expect(can(undefined, "tasks", "read")).toBe(false);
    expect(can("nobody" as never, "tasks", "read")).toBe(false);
    expect(can("owner", "nothing" as never, "read")).toBe(false);
  });

  it("only the owner can read the audit log and create invites", () => {
    for (const role of ROLES) {
      expect(can(role, "audit", "read")).toBe(role === "owner");
      expect(can(role, "invites", "create")).toBe(role === "owner");
    }
  });

  it("advisors and accountants cannot touch tasks in Milestone 0", () => {
    for (const a of ACTIONS) {
      expect(can("advisor", "tasks", a)).toBe(false);
      expect(can("accountant", "tasks", a)).toBe(false);
    }
  });

  it("matrix only names known resources and actions", () => {
    for (const role of ROLES) {
      for (const [res, acts] of Object.entries(MATRIX[role])) {
        expect(RESOURCES).toContain(res);
        for (const a of acts ?? []) expect(ACTIONS).toContain(a);
      }
    }
  });
});

describe("routes", () => {
  it("every route declares a policy, and only an explicit allowlist is public", () => {
    const publicRoutes = built.routes.filter((r) => r.policy.kind === "public").map((r) => `${r.method} ${r.path}`).sort();
    expect(publicRoutes).toEqual(["GET /api/auth/invite/:token", "GET /api/health/live", "POST /api/auth/accept", "POST /api/auth/login"].sort());
  });

  it("every non public route refuses a request without a session", async () => {
    const c = new Client(built.app);
    for (const r of built.routes.filter((x) => x.policy.kind !== "public")) {
      const path = r.path.replace(/:[a-z]+/g, newId());
      const res = await c.req(r.method, path, r.method === "GET" ? undefined : {});
      expect(res.status, `${r.method} ${r.path}`).toBe(401);
    }
  });

  it("a staff user cannot read the audit log, health, or create invites", async () => {
    await onboard(built.app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const { client } = await onboard(built.app, env.db, { role: "staff", username: "helper", deviceId: newId() });
    expect((await client.req("GET", "/api/audit")).status).toBe(403);
    expect((await client.req("GET", "/api/health")).status).toBe(403);
    expect((await client.req("POST", "/api/invites", { role: "owner", displayName: "Evil" })).status).toBe(403);
  });

  it("unknown API paths return 404, not the app shell", async () => {
    const res = await new Client(built.app).req("GET", "/api/does-not-exist");
    expect(res.status).toBe(404);
  });
});
