import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../server/src/app.js";
import { newId } from "../../server/src/lib/ids.js";
import { checkInvariants } from "../../server/src/accounting/ledger.js";
import { runNumbersSeedIfNeeded, SEED_BRANDS } from "../../server/src/seed.js";
import { onboard, testCfg, testDb, type Client } from "../helpers.js";

let env: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>["app"];
beforeEach(() => {
  env = testDb();
  app = createApp({ db: env.db, cfg: testCfg(env.dir), startedAt: Date.now() }).app;
});
afterEach(() => env.cleanup());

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

async function push(c: Client, ...ops: ReturnType<typeof op>[]) {
  const r = await c.req("POST", "/api/sync/push", { ops });
  expect(r.status).toBe(200);
  return r.json.results as { status: string; code?: string; message?: string; version?: number }[];
}

const quotedRate = (over: Record<string, unknown> = {}) => ({
  rate_date: "2026-12-01",
  quote: "SYP",
  rate_type: "parallel",
  buy: "11000",
  sell: "11100",
  source_type: "QUOTED",
  source_who: "Exchange office, Hamidiyeh",
  source_date: "2026-12-01",
  ...over,
});

async function setup() {
  const marc = await onboard(app, env.db, { role: "owner", username: "marc", deviceId: newId() });
  const syp = await marc.client.req("POST", "/api/cash-accounts", { name: "Damascus cash", method: "cash_syp", currency: "SYP" });
  const usd = await marc.client.req("POST", "/api/cash-accounts", { name: "Marc wallet", method: "cash_usd", currency: "USD" });
  const cat = (env.db.prepare("SELECT id FROM expense_categories WHERE key = 'border_fees'").get() as { id: string }).id;
  return { marc: marc.client, sypId: syp.json.cashAccount.id as string, usdId: usd.json.cashAccount.id as string, cat };
}

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
async function upload(c: Client, bytes: Uint8Array<ArrayBuffer>, id?: string) {
  const fd = new FormData();
  fd.set("file", new File([bytes], "photo.png", { type: "image/png" }));
  if (id) fd.set("id", id);
  const res = await app.request("/api/documents", { method: "POST", headers: { cookie: c.cookie, "x-sstos": "1", "x-device-id": c.deviceId ?? "" }, body: fd });
  return { status: res.status, json: (await res.json()) as { id: string; duplicate: boolean; error?: string } };
}

describe("seed", () => {
  it("adds brand names only, once", () => {
    expect(runNumbersSeedIfNeeded(env.db)).toBe(true);
    expect(runNumbersSeedIfNeeded(env.db)).toBe(false);
    expect((env.db.prepare("SELECT COUNT(*) AS n FROM brands").get() as { n: number }).n).toBe(SEED_BRANDS.length);
    expect(env.db.prepare("SELECT name FROM brands WHERE is_reference_competitor = 1").all()).toEqual([{ name: "Mobil 1" }]);
    for (const t of ["products", "market_prices", "exchange_rates", "journal_entries"]) expect((env.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n).toBe(0);
  });
});

describe("exchange rates and market prices through sync", () => {
  it("enforces provenance, stores the mid rate, and freezes a rate once the books use it", async () => {
    const { marc, sypId, cat } = await setup();
    const bad = await push(marc, op("exchange_rates", quotedRate({ source_who: null })));
    expect(bad[0]).toMatchObject({ status: "rejected", code: "invalid" });
    expect(bad[0]!.message).toMatch(/source_who/);
    const badSourced = await push(marc, op("exchange_rates", quotedRate({ source_type: "SOURCED", source_url: null })));
    expect(badSourced[0]!.message).toMatch(/source_url/);
    const rate = op("exchange_rates", quotedRate());
    expect((await push(marc, rate))[0]!.status).toBe("applied");
    expect(env.db.prepare("SELECT buy, sell, rate FROM exchange_rates WHERE id = ?").get(rate.id)).toEqual({ buy: "11000", sell: "11100", rate: "11050" });
    // A typo can be fixed while nothing uses the rate.
    expect((await push(marc, op("exchange_rates", { sell: "11000.00" }, { id: rate.id, baseVersion: 1 })))[0]!.status).toBe("applied");
    expect((env.db.prepare("SELECT rate FROM exchange_rates WHERE id = ?").get(rate.id) as { rate: string }).rate).toBe("11000");
    // Used by an expense: frozen.
    await push(marc, op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: sypId, amount_minor: 1_100_000, currency: "SYP", rate_id: rate.id, description: "Porter" }));
    const frozen = await push(marc, op("exchange_rates", { buy: "12000" }, { id: rate.id, baseVersion: 2 }));
    expect(frozen[0]).toMatchObject({ status: "rejected" });
    expect(frozen[0]!.message).toMatch(/already used in the books/);
    const del = await push(marc, op("exchange_rates", {}, { id: rate.id, op: "delete", baseVersion: 2 }));
    expect(del[0]).toMatchObject({ status: "rejected", code: "in_use" });
    // Notes can still change.
    expect((await push(marc, op("exchange_rates", { notes: "Cash rate, small notes" }, { id: rate.id, baseVersion: 2 })))[0]!.status).toBe("applied");
  });

  it("a market price needs a product or a description and complete provenance", async () => {
    const { marc } = await setup();
    const base = { market: "damascus_area", price_level: "garage", amount_minor: 2_500_000, currency: "SYP", unit: "4 L can", observed_on: "2026-12-01", source_type: "QUOTED", source_who: "Garage owner, Kafr Sousa", source_date: "2026-12-01" };
    expect((await push(marc, op("market_prices", base)))[0]!.message).toMatch(/product or type/);
    expect((await push(marc, op("market_prices", { ...base, item_text: "Shell Helix 10W-40 4L", source_who: null })))[0]!.message).toMatch(/source_who/);
    expect((await push(marc, op("market_prices", { ...base, item_text: "Shell Helix 10W-40 4L" })))[0]!.status).toBe("applied");
  });
});

describe("expenses through sync post to the ledger", () => {
  it("posts, reposts on change, reverses on delete, and rejects what the books cannot accept", async () => {
    const { marc, sypId, usdId, cat } = await setup();
    const rate = op("exchange_rates", quotedRate({ sell: null }));
    await push(marc, rate);
    const noRate = await push(marc, op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: sypId, amount_minor: 100, currency: "SYP", description: "x" }));
    expect(noRate[0]).toMatchObject({ status: "rejected" });
    expect(noRate[0]!.message).toMatch(/needs an exchange rate/);
    const mismatch = await push(marc, op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: usdId, amount_minor: 100, currency: "SYP", rate_id: rate.id, description: "x" }));
    expect(mismatch[0]).toMatchObject({ status: "rejected", code: "currency_mismatch" });

    const e = op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: sypId, amount_minor: 55_000_000, currency: "SYP", rate_id: rate.id, description: "Border fee" });
    expect((await push(marc, e))[0]!.status).toBe("applied");
    const first = (env.db.prepare("SELECT journal_entry_id FROM expenses WHERE id = ?").get(e.id) as { journal_entry_id: string }).journal_entry_id;
    expect(first).toBeTruthy();
    const pnl = await marc.req("GET", "/api/reports/pnl?from=2026-12-01&to=2026-12-31");
    expect(pnl.json.expenses).toBe(5000);
    // Description: reposted so the journal memo matches (review fix).
    await push(marc, op("expenses", { description: "Border fee, Masnaa" }, { id: e.id, baseVersion: 1 }));
    expect((env.db.prepare("SELECT journal_entry_id FROM expenses WHERE id = ?").get(e.id) as { journal_entry_id: string }).journal_entry_id).not.toBe(first);
    // Amount: reversal plus a new posting.
    await push(marc, op("expenses", { amount_minor: 66_000_000 }, { id: e.id, baseVersion: 2 }));
    expect((await marc.req("GET", "/api/reports/pnl?from=2026-12-01&to=2026-12-31")).json.expenses).toBe(6000);
    // Delete: reversed.
    await push(marc, op("expenses", {}, { id: e.id, op: "delete", baseVersion: 3 }));
    expect((await marc.req("GET", "/api/reports/pnl?from=2026-12-01&to=2026-12-31")).json.expenses).toBe(0);
    const kinds = env.db.prepare("SELECT kind FROM journal_entries ORDER BY entry_no").all() as { kind: string }[];
    expect(kinds.map((k) => k.kind)).toEqual(["expense", "reversal", "expense", "reversal", "expense", "reversal"]);
    expect((await marc.req("GET", "/api/reports/invariants")).json.problems).toEqual([]);

    // A closed period: the Partner's offline expense dated inside it comes back rejected, not lost silently.
    await marc.req("POST", "/api/ledger/periods/2026-12/status", { status: "closed" });
    const ihsan = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    const late = await push(ihsan.client, op("expenses", { expense_date: "2026-12-05", category_id: cat, cash_account_id: usdId, amount_minor: 500, currency: "USD", description: "Taxi" }));
    expect(late[0]).toMatchObject({ status: "rejected", code: "period_closed" });
    expect(env.db.prepare("SELECT COUNT(*) AS n FROM expenses WHERE description = 'Taxi'").get()).toEqual({ n: 0 });
  });

  it("staff can log expenses but cannot change someone else's", async () => {
    const { marc, usdId, cat } = await setup();
    const e = op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: usdId, amount_minor: 500, currency: "USD", description: "Fuel" });
    await push(marc, e);
    const staff = await onboard(app, env.db, { role: "staff", username: "sami", deviceId: newId() });
    expect((await push(staff.client, op("expenses", { amount_minor: 1 }, { id: e.id, baseVersion: 1 })))[0]).toMatchObject({ status: "rejected", code: "forbidden" });
    expect((await push(staff.client, op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: usdId, amount_minor: 300, currency: "USD", description: "Tea for clients" })))[0]!.status).toBe("applied");
    expect((await staff.client.req("POST", "/api/cash-accounts", { name: "x", method: "cash_usd", currency: "USD" })).status).toBe(403);
    expect((await staff.client.req("GET", "/api/reports/pnl")).status).toBe(403);
  });
});

describe("cash accounts, transfers, summary", () => {
  it("checks method and currency, moves money through transit, and values cash at the chosen rate type", async () => {
    const { marc, sypId, usdId } = await setup();
    expect((await marc.req("POST", "/api/cash-accounts", { name: "x", method: "cash_usd", currency: "SYP" })).json.error).toBe("currency_mismatch");
    // Contribution, then an exchange of 100 USD into SYP.
    await marc.req("POST", "/api/partners/txns", { partner_user_id: (env.db.prepare("SELECT id FROM users WHERE username='marc'").get() as { id: string }).id, kind: "contribution", txn_date: "2026-12-01", cash_account_id: usdId, amount_minor: 100_000 });
    const t = await marc.req("POST", "/api/transfers", { from_cash_account_id: usdId, to_cash_account_id: sypId, amount_minor: 10_000, sent_on: "2026-12-01", via: "exchange office" });
    expect(t.status).toBe(200);
    let s = await marc.req("GET", "/api/money/summary");
    expect(s.json.inTransit.bookUsd).toBe(10_000);
    await marc.req("POST", `/api/transfers/${t.json.transfer.id}/receive`, { received_amount_minor: 110_000_000, received_on: "2026-12-01" });
    s = await marc.req("GET", "/api/money/summary?rateType=parallel");
    expect(s.json.inTransit.bookUsd).toBe(0);
    // No parallel rate stored yet: the SYP balance has no USD value and says so.
    expect(s.json.totalUsdAtRate).toBeNull();
    expect(s.json.missingRateFor).toEqual(["SYP"]);
    await push(marc, op("exchange_rates", quotedRate({ buy: "11500", sell: null, rate_date: "2026-12-01" })));
    s = await marc.req("GET", "/api/money/summary?rateType=parallel");
    const sypRow = s.json.accounts.find((a: { id: string }) => a.id === sypId);
    expect(sypRow).toMatchObject({ amount: 110_000_000, bookUsd: 10_000, usdAtRate: 9565, rate: { rate: "11500", rate_date: "2026-12-01" } });
    expect(s.json.totalUsdAtRate).toBe(90_000 + 9565);
    expect(checkInvariants(env.db)).toEqual([]);
  });
});

describe("manual journal entries and documents", () => {
  it("are Owner only, need an attachment, and only manual entries can be reversed directly", async () => {
    const { marc, usdId } = await setup();
    const fee = (env.db.prepare("SELECT id FROM accounts WHERE system_key = 'transfer_fees'").get() as { id: string }).id;
    const cashAcc = (env.db.prepare("SELECT account_id FROM cash_accounts WHERE id = ?").get(usdId) as { account_id: string }).account_id;
    const lines = [
      { account_id: fee, side: "debit", currency: "USD", amount_minor: 1200 },
      { account_id: cashAcc, side: "credit", currency: "USD", amount_minor: 1200 },
    ];
    expect((await marc.req("POST", "/api/ledger/entries", { entry_date: "2026-12-01", memo: "Bank fee per statement", attachment_doc_id: newId(), lines })).json.error).toBe("document_required");
    // Upload: the file type comes from its bytes; the same id with the same bytes is a duplicate, not an error.
    expect((await upload(marc, new Uint8Array(new TextEncoder().encode("<html>")))).json.error).toBe("file_type");
    const docId = newId();
    expect((await upload(marc, PNG, docId)).json).toEqual({ id: docId, duplicate: false });
    expect((await upload(marc, PNG, docId)).json).toEqual({ id: docId, duplicate: true });
    const got = await app.request(`/api/documents/${docId}`, { headers: { cookie: marc.cookie } });
    expect(got.headers.get("content-type")).toBe("image/png");
    const posted = await marc.req("POST", "/api/ledger/entries", { entry_date: "2026-12-01", memo: "Bank fee per statement", attachment_doc_id: docId, lines });
    expect(posted.status).toBe(200);
    const ihsan = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    expect((await ihsan.client.req("POST", "/api/ledger/entries", { entry_date: "2026-12-01", memo: "Bank fee per statement", attachment_doc_id: docId, lines })).status).toBe(403);
    expect((await ihsan.client.req("POST", `/api/ledger/entries/${posted.json.id}/reverse`, { reason: "Wrong amount" })).status).toBe(403);
    expect((await marc.req("POST", `/api/ledger/entries/${posted.json.id}/reverse`, { reason: "Wrong amount" })).status).toBe(200);
    const contrib = await marc.req("POST", "/api/partners/txns", { partner_user_id: (env.db.prepare("SELECT id FROM users WHERE username='marc'").get() as { id: string }).id, kind: "contribution", txn_date: "2026-12-01", cash_account_id: usdId, amount_minor: 100 });
    const entry = (env.db.prepare("SELECT journal_entry_id FROM partner_equity_txns WHERE id = ?").get(contrib.json.id) as { journal_entry_id: string }).journal_entry_id;
    expect((await marc.req("POST", `/api/ledger/entries/${entry}/reverse`, { reason: "nope" })).json.error).toBe("use_source");
    const accountant = await onboard(app, env.db, { role: "accountant", username: "cpa", deviceId: newId() });
    expect((await accountant.client.req("GET", "/api/reports/balance-sheet?asOf=2026-12-31")).json.balanced).toBe(true);
    expect((await accountant.client.req("POST", "/api/transfers", {})).status).toBe(403);
  });
});

describe("partnership agreement", () => {
  it("shows a red alert until signed, and signing needs the date, the document and the key terms", async () => {
    const { marc } = await setup();
    const codes = async () => ((await marc.req("GET", "/api/alerts")).json.alerts as { code: string }[]).map((a) => a.code);
    expect(await codes()).toContain("agreement_unsigned");
    expect(await codes()).toContain("rate_missing");
    expect((await marc.req("PATCH", "/api/partners/agreement", { status: "signed", signed_on: "2026-12-10" })).json.error).toBe("document_required");
    const docId = newId();
    await upload(marc, PNG, docId);
    expect((await marc.req("PATCH", "/api/partners/agreement", { status: "signed", signed_on: "2026-12-10", document_id: docId })).json.error).toBe("terms_required");
    const terms = { capital_terms: "a", profit_split: "b", roles: "c", decision_rights: "d", dispute_resolution: "e", exit_terms: "f" };
    expect((await marc.req("PATCH", "/api/partners/agreement", { status: "signed", signed_on: "2026-12-10", document_id: docId, ...terms })).status).toBe(200);
    expect(await codes()).not.toContain("agreement_unsigned");
  });
});

describe("Milestone 2 review fixes", () => {
  it("a rate used in the books cannot be relabelled ILLUSTRATIVE, and its expense can still be corrected", async () => {
    const { marc, sypId, cat } = await setup();
    const rate = op("exchange_rates", quotedRate({ sell: null }));
    await push(marc, rate);
    const e = op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: sypId, amount_minor: 1_100_000, currency: "SYP", rate_id: rate.id, description: "Porter" });
    await push(marc, e);
    const r = await push(marc, op("exchange_rates", { source_type: "ILLUSTRATIVE" }, { id: rate.id, baseVersion: 1 }));
    expect(r[0]!.message).toMatch(/already used in the books/);
    // Even if a rate row were somehow made unusable later, reversing what is already posted still works.
    env.db.prepare("UPDATE exchange_rates SET is_demo = 1 WHERE id = ?").run(rate.id);
    expect((await push(marc, op("expenses", {}, { id: e.id, op: "delete", baseVersion: 1 })))[0]!.status).toBe("applied");
    expect(checkInvariants(env.db).filter((p) => !p.includes("DEMO"))).toEqual([]);
  });

  it("only the Owner reverses manual entries, never dated before the original; staff see no P&L in the summary", async () => {
    const { marc, usdId } = await setup();
    const fee = (env.db.prepare("SELECT id FROM accounts WHERE system_key = 'transfer_fees'").get() as { id: string }).id;
    const cashAcc = (env.db.prepare("SELECT account_id FROM cash_accounts WHERE id = ?").get(usdId) as { account_id: string }).account_id;
    const docId = newId();
    await upload(marc, PNG, docId);
    const posted = await marc.req("POST", "/api/ledger/entries", { entry_date: "2026-12-01", memo: "Bank fee per statement", attachment_doc_id: docId, lines: [{ account_id: fee, side: "debit", currency: "USD", amount_minor: 100 }, { account_id: cashAcc, side: "credit", currency: "USD", amount_minor: 100 }] });
    const ihsan = await onboard(app, env.db, { role: "partner", username: "ihsan", deviceId: newId() });
    expect((await ihsan.client.req("POST", `/api/ledger/entries/${posted.json.id}/reverse`, { reason: "Wrong amount" })).status).toBe(403);
    expect((await marc.req("POST", `/api/ledger/entries/${posted.json.id}/reverse`, { reason: "Wrong amount", date: "2026-11-15" })).json.error).toBe("invalid_date");
    const staff = await onboard(app, env.db, { role: "staff", username: "sami", deviceId: newId() });
    expect((await staff.client.req("GET", "/api/money/summary")).json.monthToDate).toBeNull();
    // Staff cannot open the journal attachment (the Owner uploaded it, and it is not a field photo).
    const got = await app.request(`/api/documents/${docId}`, { headers: { cookie: staff.client.cookie } });
    expect(got.status).toBe(404);
  });

  it("inactive cash accounts take no new postings; a tiny cross currency transfer is refused cleanly; a receipt can be undone", async () => {
    const { marc, sypId, usdId, cat } = await setup();
    const lbp = await marc.req("POST", "/api/cash-accounts", { name: "Beirut LBP", method: "cash_lbp", currency: "LBP" });
    const rate = op("exchange_rates", quotedRate({ sell: null }));
    await push(marc, rate);
    const tiny = await marc.req("POST", "/api/transfers", { from_cash_account_id: sypId, to_cash_account_id: lbp.json.cashAccount.id, amount_minor: 1, send_rate_id: rate.id, sent_on: "2026-12-01" });
    expect((await marc.req("POST", `/api/transfers/${tiny.json.transfer.id}/receive`, { received_amount_minor: 1, received_on: "2026-12-01" })).json.error).toBe("implausible_rate");
    const t = await marc.req("POST", "/api/transfers", { from_cash_account_id: usdId, to_cash_account_id: sypId, amount_minor: 1000, sent_on: "2026-12-01" });
    await marc.req("POST", `/api/transfers/${t.json.transfer.id}/receive`, { received_amount_minor: 11_000_000, received_on: "2026-12-01" });
    const undo = await marc.req("POST", `/api/transfers/${t.json.transfer.id}/reverse-receipt`, { reason: "Wrong account" });
    expect(undo.json.transfer.status).toBe("in_transit");
    expect((await marc.req("GET", "/api/money/summary")).json.inTransit.bookUsd).toBe(1000);
    await marc.req("PATCH", `/api/cash-accounts/${usdId}`, { active: false });
    const r = await push(marc, op("expenses", { expense_date: "2026-12-01", category_id: cat, cash_account_id: usdId, amount_minor: 100, currency: "USD", description: "x" }));
    expect(r[0]).toMatchObject({ status: "rejected", code: "inactive_cash_account" });
    expect(checkInvariants(env.db)).toEqual([]);
  });
});
