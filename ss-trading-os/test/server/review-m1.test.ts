// Regression tests for the Milestone 1 independent review (2026-12-01).
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { createApp } from "../../server/src/app.js";
import { newId } from "../../server/src/lib/ids.js";
import { importSdn } from "../../server/src/compliance/sdn.js";
import { findCandidates, idfWeights, nameTokens, type ListName } from "../../shared/screening.js";
import { parseResearchMarkdown } from "../../shared/research.js";
import { onboard, testCfg, testDb } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>["app"];
beforeEach(() => {
  env = testDb();
  app = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() }).app;
});
afterEach(() => env.cleanup());

function list(extra: string[] = [], altExtra: string[] = []) {
  const rows: string[] = [];
  const alt: string[] = [];
  for (let i = 1; i <= 1200; i++) {
    rows.push(`${i},"FILLER ENTITY NUMBER ${i} ${String.fromCharCode(65 + (i % 26))}ZQX",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `);
    alt.push(`${i},${100 + i},"aka","FILLER ALIAS ${i} QZX",-0- `);
  }
  rows.push(`5001,"AL-ASSAD, Maher","individual","PAARSSR-EO13894",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `, ...extra);
  return { sdnCsv: rows.join("\r\n"), altCsv: [...alt, ...altExtra].join("\r\n") };
}
const op = (entity: string, data: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ idempotencyKey: newId(), entity, op: "upsert", id: newId(), baseVersion: null, data, clientTs: new Date().toISOString(), ...over });

describe("finding 1: a rename never turns a screened party clear on its own", () => {
  it("renaming a party or adding a person makes its screening due at once", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    importSdn(env.db, { ...list(), source: "t", publishDate: null, userId: null });
    const p = op("parties", { legal_name: "Harmless Garage", types: ["prospect"] });
    await client.req("POST", "/api/sync/push", { ops: [p] });
    await client.req("POST", `/api/parties/${p.id}/screen`);
    const due = async () => (await client.req("GET", "/api/compliance/sdn")).json.needingScreening.map((x: { id: string }) => x.id);
    expect(await due()).toEqual([]);
    await client.req("POST", "/api/sync/push", { ops: [op("parties", { legal_name: "Maher al-Assad" }, { id: p.id, baseVersion: 1 })] });
    expect(await due()).toEqual([p.id]);
    await client.req("POST", `/api/parties/${p.id}/screen`);
    expect(await due()).toEqual([]);
    await client.req("POST", "/api/sync/push", { ops: [op("contacts", { party_id: p.id, name: "Someone New" })] });
    expect(await due()).toEqual([p.id]);
  });

  it("a confirmed match stays blocked after a rename and a bulk re-screen, and earlier names are still checked", async () => {
    const owner = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const staff = await onboard(app, env.db, { role: "staff", username: "helper", deviceId: newId() });
    importSdn(env.db, { ...list(), source: "t", publishDate: null, userId: null });
    const p = op("parties", { legal_name: "Maher al Assad", types: ["supplier"] });
    await owner.client.req("POST", "/api/sync/push", { ops: [p] });
    const s = (await owner.client.req("POST", `/api/parties/${p.id}/screen`)).json;
    await owner.client.req("POST", `/api/screenings/${s.id}/decision`, { decision: "confirmed", reason: "Same person as SDN entry 5001", manualCheckDone: true });
    const renamed = await staff.client.req("POST", "/api/sync/push", { ops: [op("parties", { legal_name: "Zeta Lubricants", supplier_stage: "approved" }, { id: p.id, baseVersion: 1 })] });
    expect(renamed.json.results[0]).toMatchObject({ status: "rejected", code: "forbidden" });
    await staff.client.req("POST", "/api/sync/push", { ops: [op("parties", { legal_name: "Zeta Lubricants" }, { id: p.id, baseVersion: 1 })] });
    // Blocked parties are not in the "needs screening" queue, so a bulk run cannot quietly clear them.
    expect((await owner.client.req("GET", "/api/compliance/sdn")).json.needingScreening).toEqual([]);
    const again = (await owner.client.req("POST", `/api/parties/${p.id}/screen`)).json;
    expect(again.queries).toContain("Maher al Assad");
    expect(again.result).toBe("possible_match");
    const pulled = (await owner.client.req("GET", "/api/sync/pull?since=0")).json;
    expect(pulled.changes.screenings.some((x: { decision: string | null }) => x.decision === "confirmed")).toBe(true);
  });
});

describe("finding 2: real world name forms", () => {
  const entries: ListName[] = [
    { entNum: 1, name: "AL-ASSAD, Maher", kind: "primary", sdnType: "individual", programs: "X" },
    { entNum: 1, name: "Maher AL-ASSAD", kind: "primary", sdnType: "individual", programs: "X" },
    { entNum: 2, name: "AL-ASSAD, Bashar Hafez", kind: "primary", sdnType: "individual", programs: "X" },
    { entNum: 2, name: "Bashar Hafez AL-ASSAD", kind: "primary", sdnType: "individual", programs: "X" },
    { entNum: 3, name: "ABD AL-RAHMAN, Muhammad", kind: "primary", sdnType: "individual", programs: "X" },
    { entNum: 3, name: "Muhammad ABD AL-RAHMAN", kind: "primary", sdnType: "individual", programs: "X" },
    { entNum: 4, name: "HAMSHO INTERNATIONAL GROUP", kind: "primary", sdnType: null, programs: "X" },
    ...Array.from({ length: 300 }, (_, i) => ({ entNum: 100 + i, name: `COMMON TRADING ${i} BANK`, kind: "primary", sdnType: null, programs: "X" })),
  ].map((n) => ({ ...n, tokens: nameTokens(n.name) }));
  const weight = idfWeights(entries);
  for (const [q, ent] of [
    ["Maher Assad", 1],
    ["Bashar Assad", 2],
    ["Mohamed Abdel Rahman", 3],
    ["Hamsho Lubricants SARL", 4],
    ["Maher Assad Trading Co", 1],
    ["Al-Assad Maher Garage and Lubricants", 1],
    ["ماهر الأسد", 1],
  ] as const) {
    it(`flags "${q}"`, () => {
      expect(findCandidates([q], entries, undefined, 10, weight).map((c) => c.entNum)).toContain(ent);
    });
  }
});

describe("findings 3 and 4: comments and feed only reach roles that may read them", () => {
  it("advisors and accountants get no handoffs; staff sees no compliance text in the feed", async () => {
    const owner = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const staff = await onboard(app, env.db, { role: "staff", username: "helper", deviceId: newId() });
    const adv = await onboard(app, env.db, { role: "advisor", username: "lawyer", deviceId: newId() });
    const acc = await onboard(app, env.db, { role: "accountant", username: "cpa", deviceId: newId() });
    const p = op("parties", { legal_name: "Lawyer Office", types: ["advisor"], advisor_kind: "lawyer" });
    await owner.client.req("POST", "/api/sync/push", { ops: [p, op("comments", { record_table: "parties", record_id: p.id, body: "SECRET margin 40%", is_handoff: true })] });
    expect((await adv.client.req("GET", "/api/inbox")).json.items).toEqual([]);
    expect((await acc.client.req("GET", "/api/inbox")).json.items).toEqual([]);
    await owner.client.req("POST", "/api/advisor-confirmations", { advisor_party_id: p.id, subject: "PRIVILEGED opinion", statement: "Some legal statement", confirmed_on: "2026-12-01" });
    const feed = (await staff.client.req("GET", "/api/feed")).json.items as { entity: string; text: string | null }[];
    expect(feed.some((f) => f.entity === "advisor_confirmations")).toBe(false);
    expect(JSON.stringify(feed)).not.toContain("PRIVILEGED");
  });

  it("only recipients can mark a comment read, and only the author sees who read it", async () => {
    const owner = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const partner = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    const adv = await onboard(app, env.db, { role: "advisor", username: "lawyer", deviceId: newId() });
    const p = op("parties", { legal_name: "X Co", types: ["supplier"] });
    const cm = op("comments", { record_table: "parties", record_id: p.id, body: "please check", is_handoff: true });
    await owner.client.req("POST", "/api/sync/push", { ops: [p, cm] });
    expect((await adv.client.req("POST", `/api/comments/${cm.id}/read`)).status).toBe(404);
    expect((await owner.client.req("POST", `/api/comments/${cm.id}/read`)).status).toBe(404);
    expect((await partner.client.req("POST", `/api/comments/${cm.id}/read`)).status).toBe(200);
    expect((await partner.client.req("GET", `/api/comments/reads?ids=${cm.id}`)).json.reads).toEqual([]);
    expect((await owner.client.req("GET", `/api/comments/reads?ids=${cm.id}`)).json.reads).toHaveLength(1);
  });
});

describe("findings 6 and 8: list imports are checked", () => {
  it("refuses an empty or wrong alias file, and a list older than the current one", () => {
    const l = list();
    expect(() => importSdn(env.db, { sdnCsv: l.sdnCsv, altCsv: "", source: "t", publishDate: null, userId: null })).toThrow(/ALT/);
    expect(() => importSdn(env.db, { sdnCsv: l.sdnCsv, altCsv: l.sdnCsv, source: "t", publishDate: null, userId: null })).toThrow(/ALT/);
    importSdn(env.db, { ...l, source: "t", publishDate: "2026-11-20", userId: null });
    expect(() => importSdn(env.db, { ...list([`7000,"NEW ONE",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `]), source: "t", publishDate: "2026-10-01", userId: null })).toThrow(/older/);
  });
});

describe("findings 7, 9 and 10", () => {
  it("the research parser stays fast on hostile input", () => {
    const started = Date.now();
    parseResearchMarkdown("|\n" + " ".repeat(199_000) + "x");
    parseResearchMarkdown("| Name |\n|---|\n| " + "[".repeat(40_000) + " |");
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("an idempotency key reused for a different record is refused", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const a = op("tasks", { title: "a" });
    await client.req("POST", "/api/sync/push", { ops: [a] });
    const b = op("tasks", { title: "b" }, { idempotencyKey: a.idempotencyKey });
    expect((await client.req("POST", "/api/sync/push", { ops: [b] })).json.results[0]).toMatchObject({ status: "rejected", code: "key_conflict" });
  });

  it("a registration linked to a missing record is a clear 400", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const r = await client.req("POST", "/api/registrations", { kind: "Test", advisor_party_id: newId() });
    expect(r.status).toBe(400);
  });
});
