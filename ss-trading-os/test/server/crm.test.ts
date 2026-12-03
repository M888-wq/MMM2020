import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { createApp } from "../../server/src/app.js";
import { newId } from "../../server/src/lib/ids.js";
import { runSeedIfNeeded, SEED_SUPPLIERS } from "../../server/src/seed.js";
import { importSdn } from "../../server/src/compliance/sdn.js";
import { parseResearchMarkdown } from "../../shared/research.js";
import { onboard, testCfg, testDb } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>["app"];
beforeEach(() => {
  env = testDb();
  app = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() }).app;
});
afterEach(() => env.cleanup());

/** A synthetic list in OFAC CSV format: 1,200 filler entities plus a few known names. */
function fixtureList(extra: string[] = []) {
  const rows: string[] = [];
  for (let i = 1; i <= 1200; i++) rows.push(`${i},"FILLER ENTITY NUMBER ${i} ${String.fromCharCode(65 + (i % 26))}ZQX",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `);
  rows.push(`5001,"AL-ASSAD, Maher","individual","PAARSSR-EO13894",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `);
  rows.push(`5002,"SYRIAN COMPANY FOR INFORMATION TECHNOLOGY",-0- ,"NPWMD",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `);
  rows.push(...extra);
  // Real ALT files have about one alias per entry; the importer refuses lists without aliases.
  const alt = [`5002,1,"aka","SCIT",-0- `, `5001,2,"aka","ASSAD, Maher",-0- `];
  for (let i = 1; i <= 1200; i++) alt.push(`${i},${100 + i},"aka","FILLER ALIAS ${i} QZX",-0- `);
  return { sdnCsv: rows.join("\r\n") + "\r\n\u001a", altCsv: alt.join("\r\n") };
}

const op = (entity: string, data: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  idempotencyKey: newId(),
  entity,
  op: "upsert",
  id: newId(),
  baseVersion: null,
  data,
  clientTs: new Date().toISOString(),
  ...over,
});

describe("seed data", () => {
  it("adds the 8 suppliers in the supplier pipeline, 6 tasks, 12 templates and the registration tracker, once", () => {
    expect(runSeedIfNeeded(env.db)).toBe(true);
    expect(runSeedIfNeeded(env.db)).toBe(false);
    const suppliers = env.db.prepare("SELECT legal_name, supplier_stage, types, tags FROM parties").all() as { legal_name: string; supplier_stage: string; types: string; tags: string }[];
    expect(suppliers.map((s) => s.legal_name).sort()).toEqual(SEED_SUPPLIERS.map((s) => s.legal_name).sort());
    expect(suppliers.every((s) => s.supplier_stage === "contacted" && JSON.parse(s.types)[0] === "supplier")).toBe(true);
    expect(JSON.parse(suppliers.find((s) => s.legal_name === "Rafic Bawab")!.tags)).toEqual(["Total", "Shell"]);
    expect(env.db.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 6 });
    expect(env.db.prepare("SELECT COUNT(*) AS n FROM whatsapp_templates").get()).toEqual({ n: 12 });
    expect(env.db.prepare("SELECT COUNT(*) AS n FROM registrations").get()).toEqual({ n: 2 });
    // No prices, rates or customers in seed data.
    expect(env.db.prepare("SELECT COUNT(*) AS n FROM parties WHERE types LIKE '%customer%'").get()).toEqual({ n: 0 });
  });
});

describe("CRM sync", () => {
  it("creates a party with contacts, interactions, visits and comments offline style, and pulls them back", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const party = op("parties", { legal_name: "Garage Abu Ahmad", name_ar: "كراج أبو أحمد", types: ["prospect"], area: "Kafr Sousa", phones: ["+963 944 000 111"], sales_stage: "lead" });
    const contact = op("contacts", { party_id: party.id, name: "Abu Ahmad", is_decision_maker: true });
    const inter = op("interactions", { party_id: party.id, channel: "visit", occurred_at: new Date().toISOString(), summary: "Interested in 5W-30", next_step: "Bring samples", next_step_due: "2026-12-05" });
    const visit = op("visits", { party_id: party.id, status: "done", outcome: "interested", interaction_id: inter.id });
    const comment = op("comments", { record_table: "parties", record_id: party.id, body: "Owner prefers WhatsApp", mentions: [] });
    const r = await client.req("POST", "/api/sync/push", { ops: [party, contact, inter, visit, comment] });
    expect(r.json.results.map((x: { status: string }) => x.status)).toEqual(["applied", "applied", "applied", "applied", "applied"]);
    const pulled = (await client.req("GET", "/api/sync/pull?since=0")).json;
    const p = pulled.changes.parties.find((x: { id: string }) => x.id === party.id);
    expect(p.types).toEqual(["prospect"]);
    expect(p.phone_keys).toEqual(["963944000111"]);
    expect(p.name_key).toContain("garage");
    expect(pulled.changes.contacts[0].is_decision_maker).toBe(1);
    expect(pulled.changes.visits).toHaveLength(1);
    expect(pulled.changes.comments).toHaveLength(1);
  });

  it("rejects invalid data and a child record whose party does not exist, without a server error", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const r = await client.req("POST", "/api/sync/push", {
      ops: [op("parties", { legal_name: "X", types: [] }), op("interactions", { party_id: newId(), channel: "call", occurred_at: new Date().toISOString(), summary: "orphan" })],
    });
    expect(r.status).toBe(200);
    expect(r.json.results.map((x: { status: string }) => x.status)).toEqual(["rejected", "rejected"]);
  });

  it("only the author can edit a comment", async () => {
    const marc = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const ihsan = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    const party = op("parties", { legal_name: "HYPCO test", types: ["supplier"] });
    const comment = op("comments", { record_table: "parties", record_id: party.id, body: "original" });
    await marc.client.req("POST", "/api/sync/push", { ops: [party, comment] });
    const edit = await ihsan.client.req("POST", "/api/sync/push", { ops: [op("comments", { body: "changed" }, { id: comment.id, baseVersion: 1 })] });
    expect(edit.json.results[0]).toMatchObject({ status: "rejected", code: "forbidden" });
  });

  it("an accountant can read parties but not create them, and cannot see interactions", async () => {
    await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    runSeedIfNeeded(env.db);
    const acc = await onboard(app, env.db, { role: "accountant", username: "cpa", deviceId: newId() });
    const pulled = (await acc.client.req("GET", "/api/sync/pull?since=0")).json;
    expect(pulled.changes.parties.length).toBe(8);
    expect(pulled.changes.interactions).toBeUndefined();
    expect(pulled.changes.tasks).toBeUndefined();
    const r = await acc.client.req("POST", "/api/sync/push", { ops: [op("parties", { legal_name: "Nope", types: ["supplier"] })] });
    expect(r.json.results[0].code).toBe("forbidden");
  });
});

describe("OFAC screening", () => {
  it("refuses to screen before a list is imported", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    runSeedIfNeeded(env.db);
    const party = env.db.prepare("SELECT id FROM parties LIMIT 1").get() as { id: string };
    const r = await client.req("POST", `/api/parties/${party.id}/screen`);
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("no_list");
  });

  it("imports the list, screens all seed suppliers, and flags a listed name for human review", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    runSeedIfNeeded(env.db);
    const list = fixtureList();
    const imp = importSdn(env.db, { ...list, source: "fixture", publishDate: "2026-11-20", userId: null });
    expect(imp.import.entries).toBe(1202);
    expect(importSdn(env.db, { ...list, source: "fixture", publishDate: "2026-11-20", userId: null }).unchanged).toBe(true);

    const all = await client.req("POST", "/api/compliance/screen-due");
    expect(all.json.screened).toBe(8);
    expect(env.db.prepare("SELECT COUNT(DISTINCT party_id) AS n FROM screenings").get()).toEqual({ n: 8 });
    expect((await client.req("GET", "/api/compliance/sdn")).json.needingScreening).toEqual([]);

    // A party whose contact person is on the list.
    const party = op("parties", { legal_name: "Some Trading Co", types: ["supplier"] });
    const contact = op("contacts", { party_id: party.id, name: "Maher al Assad" });
    await client.req("POST", "/api/sync/push", { ops: [party, contact] });
    const s = await client.req("POST", `/api/parties/${party.id}/screen`);
    expect(s.json.result).toBe("possible_match");
    expect(s.json.candidates[0].entNum).toBe(5001);
    const alerts = (await client.req("GET", "/api/alerts")).json.alerts.map((a: { code: string }) => a.code);
    expect(alerts).toContain("screenings_review");
  });

  it("clearing a possible match needs a written reason and a manual OFAC search check", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    importSdn(env.db, { ...fixtureList(), source: "fixture", publishDate: null, userId: null });
    const party = op("parties", { legal_name: "Syrian Co for Information Technology", types: ["prospect"] });
    await client.req("POST", "/api/sync/push", { ops: [party] });
    const s = (await client.req("POST", `/api/parties/${party.id}/screen`)).json;
    expect(s.result).toBe("possible_match");
    const short = await client.req("POST", `/api/screenings/${s.id}/decision`, { decision: "cleared", reason: "ok", manualCheckDone: true });
    expect(short.json.error).toBe("reason_required");
    const noCheck = await client.req("POST", `/api/screenings/${s.id}/decision`, { decision: "cleared", reason: "Different company, different address in Damascus", manualCheckDone: false });
    expect(noCheck.json.error).toBe("manual_check_required");
    const ok = await client.req("POST", `/api/screenings/${s.id}/decision`, { decision: "confirmed", reason: "Same entity as SDN entry 5002", manualCheckDone: true });
    expect(ok.status).toBe(200);
    const again = await client.req("POST", `/api/screenings/${s.id}/decision`, { decision: "cleared", reason: "changed my mind about it", manualCheckDone: true });
    expect(again.json.error).toBe("already_decided");
  });

  it("a changed list makes every party due for re screening", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    runSeedIfNeeded(env.db);
    importSdn(env.db, { ...fixtureList(), source: "fixture", publishDate: null, userId: null });
    await client.req("POST", "/api/compliance/screen-due");
    importSdn(env.db, { ...fixtureList([`6000,"NEW LISTED ENTITY",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- `]), source: "fixture", publishDate: null, userId: null });
    expect((await client.req("GET", "/api/compliance/sdn")).json.needingScreening).toHaveLength(8);
  });

  it("accepts the list as an uploaded pair of files", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const list = fixtureList();
    const form = new FormData();
    form.set("sdn", new File([list.sdnCsv], "SDN.CSV"));
    form.set("alt", new File([list.altCsv], "ALT.CSV"));
    form.set("publishDate", "2026-11-20");
    const res = await app.request("/api/compliance/sdn/upload", { method: "POST", body: form, headers: { cookie: client.cookie, "x-sstos": "1", "x-device-id": client.deviceId! } });
    const json = (await res.json()) as { latest: { entries: number; publish_date: string } };
    expect(res.status).toBe(200);
    expect(json.latest.entries).toBe(1202);
    expect(json.latest.publish_date).toBe("2026-11-20");
  });

  it("staff can read screenings but cannot run or decide them", async () => {
    await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const staff = await onboard(app, env.db, { role: "staff", username: "helper", deviceId: newId() });
    expect((await staff.client.req("GET", "/api/compliance/sdn")).status).toBe(200);
    expect((await staff.client.req("POST", "/api/compliance/screen-due")).status).toBe(403);
    expect((await staff.client.req("POST", `/api/screenings/${newId()}/decision`, { decision: "cleared", reason: "x".repeat(20), manualCheckDone: true })).status).toBe(403);
  });
});

describe("Research Inbox", () => {
  const md = `Daily research, 2026-12-01

| Name | Type | Area | Public contact channel | Evidence link | Source and date | Confidence | Notes | OFAC SDN screening |
|---|---|---|---|---|---|---|---|---|
| Garage Al Amal | Garage | Kafr Sousa, Damascus | WhatsApp +963 944 111 222 | [Facebook](https://facebook.com/example) | Facebook, 2026-11-30 | Medium | Busy on weekends | pending |
| Liqui Moly Distributor X | Distributor | Beirut | +961 1 234 567 | https://example.com | Website, 2026-11-28 | High |  | pending |
| HYPCO | Distributor | Beirut | n/a | n/a | n/a | Low | duplicate of seed | pending |
`;

  it("parses the table and maps columns by header", () => {
    const leads = parseResearchMarkdown(md);
    expect(leads).toHaveLength(3);
    expect(leads[0]).toMatchObject({ name: "Garage Al Amal", area: "Kafr Sousa, Damascus", suggested: "prospect", confidence: "Medium" });
    expect(leads[0]!.phones).toEqual(["+963944111222"]);
    expect(leads[0]!.evidenceUrl).toBe("https://facebook.com/example");
    expect(leads[1]!.suggested).toBe("supplier");
    expect(leads[2]!.contact).toBeNull();
  });

  it("previews duplicates and converts accepted rows into parties with screening pending", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    runSeedIfNeeded(env.db);
    const prev = (await client.req("POST", "/api/research/preview", { markdown: md })).json.leads;
    expect(prev[2].duplicates[0]).toMatchObject({ kind: "party", name: "HYPCO" });
    expect(prev[0].duplicates).toEqual([]);
    const r = await client.req("POST", "/api/research/import", {
      markdown: md,
      decisions: [
        { index: 0, action: "convert" },
        { index: 1, action: "keep" },
        { index: 2, action: "reject" },
      ],
    });
    expect(r.json.created).toHaveLength(1);
    const party = env.db.prepare("SELECT * FROM parties WHERE id = ?").get(r.json.created[0].partyId) as { types: string; sales_stage: string; notes: string; phone_keys: string };
    expect(JSON.parse(party.types)).toEqual(["prospect"]);
    expect(party.sales_stage).toBe("lead");
    expect(party.notes).toContain("OFAC screening: pending");
    expect(JSON.parse(party.phone_keys)).toEqual(["963944111222"]);
    expect((await client.req("GET", "/api/research/leads")).json.leads.map((l: { name: string }) => l.name)).toEqual(["Liqui Moly Distributor X"]);
  });
});

describe("registrations, advisors, templates, feed and handoffs", () => {
  it("tracks registrations and advisor confirmations (only from parties of type advisor)", async () => {
    const { client } = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    runSeedIfNeeded(env.db);
    const regs = (await client.req("GET", "/api/registrations")).json.registrations;
    expect(regs[0].advisor_must_confirm).toBe(1);
    await client.req("PATCH", `/api/registrations/${regs[0].id}`, { status: "in_progress" });
    expect((await client.req("GET", "/api/registrations")).json.registrations[0].status).toBe("in_progress");
    const supplier = env.db.prepare("SELECT id FROM parties LIMIT 1").get() as { id: string };
    expect((await client.req("POST", "/api/advisor-confirmations", { advisor_party_id: supplier.id, subject: "HS 2710 duty", statement: "x".repeat(10), confirmed_on: "2026-12-01" })).status).toBe(400);
    const lawyer = op("parties", { legal_name: "Damascus Law Office", types: ["advisor"], advisor_kind: "lawyer" });
    await client.req("POST", "/api/sync/push", { ops: [lawyer] });
    expect((await client.req("POST", "/api/advisor-confirmations", { advisor_party_id: lawyer.id, subject: "Registration structure", statement: "Confirmed the need for an import and export register", confirmed_on: "2026-12-01" })).status).toBe(200);
  });

  it("shows the other partner's activity in the feed, and handoffs with read receipts", async () => {
    const marc = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
    const ihsan = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    const marcId = (env.db.prepare("SELECT id FROM users WHERE username='marc'").get() as { id: string }).id;
    const party = op("parties", { legal_name: "Sodicar test", types: ["supplier"] });
    const handoff = op("comments", { record_table: "parties", record_id: party.id, body: "Sodicar wants a 30% deposit", is_handoff: true, mentions: [marcId] });
    await ihsan.client.req("POST", "/api/sync/push", { ops: [party, handoff] });
    const feed = (await marc.client.req("GET", "/api/feed")).json.items;
    expect(feed.some((i: { who: string; entity: string }) => i.who === "ihsan" && i.entity === "parties")).toBe(true);
    const inbox = (await marc.client.req("GET", "/api/inbox")).json.items;
    expect(inbox).toHaveLength(1);
    expect(inbox[0].read_at).toBeNull();
    await marc.client.req("POST", `/api/comments/${handoff.id}/read`);
    const reads = (await ihsan.client.req("GET", `/api/comments/reads?ids=${handoff.id}`)).json.reads;
    expect(reads[0].reader).toBe("marc");
  });

  it("templates are editable by partners and arrive by sync", async () => {
    const { client } = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    runSeedIfNeeded(env.db);
    const pulled = (await client.req("GET", "/api/sync/pull?since=0")).json;
    expect(pulled.changes.whatsapp_templates).toHaveLength(12);
    const tpl = pulled.changes.whatsapp_templates[0];
    await client.req("PATCH", `/api/templates/${tpl.id}`, { body: "Hello {{name}}" });
    const next = (await client.req("GET", `/api/sync/pull?since=${pulled.cursor}`)).json;
    expect(next.changes.whatsapp_templates[0].body).toBe("Hello {{name}}");
  });
});
