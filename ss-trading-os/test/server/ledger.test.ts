import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fc from "fast-check";
import { testDb } from "../helpers.js";
import type { DB } from "../../server/src/db/connection.js";
import { newId } from "../../server/src/lib/ids.js";
import { nextSeq } from "../../server/src/sync/service.js";
import { ensureChart, accountByKey, EXPENSE_CATEGORIES } from "../../server/src/accounting/coa.js";
import { balanceSheet, checkInvariants, LedgerError, postEntry, profitAndLoss, reverseEntry, setPeriodStatus, trialBalance, balances } from "../../server/src/accounting/ledger.js";
import { cancelTransfer, createCashAccount, partnerCapital, postExpense, receiveTransfer, recordPartnerTxn, reversePartnerTxn, sendTransfer, type ExpenseRow } from "../../server/src/accounting/posting.js";
import { toUsdMinor } from "../../shared/money.js";

let env: ReturnType<typeof testDb>;
let db: DB;
const owner = { id: "", role: "owner" as const };
const partner = { id: "", role: "partner" as const };

function addUser(role: "owner" | "partner", name: string): string {
  const id = newId();
  const t = new Date().toISOString();
  db.prepare("INSERT INTO users (id, username, display_name, role, created_at, updated_at) VALUES (?,?,?,?,?,?)").run(id, name.toLowerCase(), name, role, t, t);
  return id;
}

function addRate(quote: string, rate: string, opts: { type?: string; date?: string; source?: string; demo?: number } = {}): string {
  const id = newId();
  const t = new Date().toISOString();
  const source = opts.source ?? "QUOTED";
  db.prepare(
    `INSERT INTO exchange_rates (id, rate_date, quote, rate_type, buy, rate, source_type, source_who, source_date, source_note, source_url, server_seq, created_at, updated_at, is_demo)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, opts.date ?? "2026-12-01", quote, opts.type ?? "parallel", rate, rate, source, "Exchange office, Damascus", "2026-12-01", "test", "https://example.org", nextSeq(db), t, t, opts.demo ?? 0);
  return id;
}

function category(key: string): string {
  return (db.prepare("SELECT id FROM expense_categories WHERE key = ?").get(key) as { id: string }).id;
}

function expense(over: Partial<ExpenseRow>): ExpenseRow {
  const e: ExpenseRow = {
    id: newId(),
    expense_date: "2026-12-01",
    category_id: category("border_fees"),
    cash_account_id: "",
    amount_minor: 100,
    currency: "USD",
    rate_id: null,
    payee_party_id: null,
    payee_text: null,
    description: "test",
    journal_entry_id: null,
    is_demo: 0,
    ...over,
  };
  const t = new Date().toISOString();
  db.prepare(
    "INSERT INTO expenses (id, expense_date, category_id, cash_account_id, amount_minor, currency, rate_id, description, server_seq, created_at, updated_at, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(e.id, e.expense_date, e.category_id, e.cash_account_id, e.amount_minor, e.currency, e.rate_id, e.description, nextSeq(db), t, t, e.is_demo);
  return e;
}

beforeEach(() => {
  env = testDb();
  db = env.db;
  ensureChart(db);
  owner.id = addUser("owner", "Marc");
  partner.id = addUser("partner", "Ihsan");
});
afterEach(() => env.cleanup());

describe("chart of accounts", () => {
  it("is seeded once with the system accounts the engine needs", () => {
    ensureChart(db);
    for (const k of ["cash_header", "money_in_transit", "fx_clearing", "fx_gain_loss", "transfer_fees", "partner_capital_header", "partner_draws_header", "retained_earnings"]) expect(accountByKey(db, k).id).toBeTruthy();
    expect((db.prepare("SELECT COUNT(*) AS n FROM expense_categories").get() as { n: number }).n).toBe(EXPENSE_CATEGORIES.length);
  });

  it("has no expense category or account for bribes or facilitation payments (SPEC R8)", () => {
    const names = db.prepare("SELECT name_en || ' ' || name_ar || ' ' || code AS n FROM accounts UNION ALL SELECT key || ' ' || name_en || ' ' || name_ar FROM expense_categories").all() as { n: string }[];
    for (const { n } of names) expect(n).not.toMatch(/brib|facilitat|kickback|grease|arrangement|رشو|رشاو|إكرامي|تسهيل|برطيل|تظبيط|ترتيب/i);
  });
});

describe("posting rules", () => {
  it("refuses unbalanced entries, header accounts, missing memo and missing rates", () => {
    const cash = createCashAccount(db, owner, { name: "Marc USD", method: "cash_usd", currency: "USD" });
    const fee = accountByKey(db, "transfer_fees").id;
    const err = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as LedgerError).code;
      }
      return "no error";
    };
    expect(err(() => postEntry(db, owner, { entryDate: "2026-12-01", memo: "x", kind: "manual", lines: [{ accountId: fee, side: "debit", currency: "USD", amountMinor: 100 }, { accountId: cash.account_id, side: "credit", currency: "USD", amountMinor: 99 }] }))).toBe("unbalanced_currency");
    expect(err(() => postEntry(db, owner, { entryDate: "2026-12-01", memo: " ", kind: "manual", lines: [] }))).toBe("memo_required");
    expect(err(() => postEntry(db, owner, { entryDate: "2026-12-01", memo: "x", kind: "manual", lines: [{ accountId: accountByKey(db, "cash_header").id, side: "debit", currency: "USD", amountMinor: 1 }, { accountId: fee, side: "credit", currency: "USD", amountMinor: 1 }] }))).toBe("header_account");
    expect(err(() => postEntry(db, owner, { entryDate: "2026-12-01", memo: "x", kind: "manual", lines: [{ accountId: fee, side: "debit", currency: "SYP", amountMinor: 1000 }, { accountId: cash.account_id, side: "credit", currency: "SYP", amountMinor: 1000 }] }))).toBe("missing_rate");
    const illus = addRate("SYP", "11000", { source: "ILLUSTRATIVE" });
    expect(err(() => postEntry(db, owner, { entryDate: "2026-12-01", memo: "x", kind: "manual", lines: [{ accountId: fee, side: "debit", currency: "SYP", amountMinor: 1000, rateId: illus }, { accountId: cash.account_id, side: "credit", currency: "SYP", amountMinor: 1000, rateId: illus }] }))).toBe("illustrative_rate");
    const lbp = addRate("LBP", "89500");
    expect(err(() => postEntry(db, owner, { entryDate: "2026-12-01", memo: "x", kind: "manual", lines: [{ accountId: fee, side: "debit", currency: "SYP", amountMinor: 1000, rateId: lbp }, { accountId: cash.account_id, side: "credit", currency: "SYP", amountMinor: 1000, rateId: lbp }] }))).toBe("rate_currency");
    expect(checkInvariants(db)).toEqual([]);
  });

  it("acceptance: an expense paid in SYP at the parallel rate shows in USD reports with its rate label", () => {
    const syp = createCashAccount(db, owner, { name: "Damascus cash", method: "cash_syp", currency: "SYP" });
    const rate = addRate("SYP", "11000", { type: "parallel", date: "2026-12-01" });
    // 550,000.00 SYP border fee at 11,000 SYP per USD = 50.00 USD
    const e = expense({ cash_account_id: syp.id, currency: "SYP", amount_minor: 55_000_000, rate_id: rate, description: "Border fee, Jdeidet Yabous" });
    const entryId = postExpense(db, owner, e);
    const lines = db.prepare("SELECT * FROM journal_lines WHERE entry_id = ?").all(entryId) as { currency: string; amount_minor: number; usd_minor: number; rate: string; rate_type: string; rate_date: string }[];
    for (const l of lines) expect(l).toMatchObject({ currency: "SYP", amount_minor: 55_000_000, usd_minor: 5000, rate: "11000", rate_type: "parallel", rate_date: "2026-12-01" });
    const pl = profitAndLoss(db, "2026-12-01", "2026-12-31");
    expect(pl.expenses).toBe(5000);
    expect(pl.rows.find((r) => r.code === "6110")).toMatchObject({ balance_usd: 5000, by_currency: { SYP: 55_000_000 } });
    const bs = balanceSheet(db, "2026-12-31");
    expect(bs.balanced).toBe(true);
    expect(bs.assets.find((a) => a.id === syp.account_id)).toMatchObject({ balance_usd: -5000, by_currency: { SYP: -55_000_000 } });
    expect(checkInvariants(db)).toEqual([]);
  });

  it("posted entries can never be changed or deleted, only reversed", () => {
    const cash = createCashAccount(db, owner, { name: "USD", method: "cash_usd", currency: "USD" });
    const e = postExpense(db, owner, expense({ cash_account_id: cash.id, amount_minor: 2500 }));
    expect(() => db.prepare("UPDATE journal_entries SET memo = 'x' WHERE id = ?").run(e)).toThrow(/never changed/);
    expect(() => db.prepare("DELETE FROM journal_lines WHERE entry_id = ?").run(e)).toThrow(/never deleted/);
    expect(() => db.prepare("UPDATE journal_lines SET usd_minor = 1 WHERE entry_id = ?").run(e)).toThrow(/never changed/);
    const r = reverseEntry(db, owner, e);
    expect(() => reverseEntry(db, owner, e)).toThrow(LedgerError);
    expect(() => reverseEntry(db, owner, r.id)).toThrow(/itself a reversal/);
    expect(trialBalance(db).rows.every((row) => row.balance_usd === 0)).toBe(true);
    expect(checkInvariants(db)).toEqual([]);
  });

  it("locked periods reject entries; closed periods accept only the Owner; locking is final", () => {
    const cash = createCashAccount(db, owner, { name: "USD", method: "cash_usd", currency: "USD" });
    const first = postExpense(db, owner, expense({ cash_account_id: cash.id, expense_date: "2026-11-15" }));
    expect(() => setPeriodStatus(db, partner, "2026-11", "closed")).toThrow(/Only the Owner/);
    expect(() => setPeriodStatus(db, owner, "2026-11", "locked")).toThrow(/Close the period/);
    setPeriodStatus(db, owner, "2026-11", "closed");
    expect(() => postExpense(db, partner, expense({ cash_account_id: cash.id, expense_date: "2026-11-20" }))).toThrow(/closed/);
    postExpense(db, owner, expense({ cash_account_id: cash.id, expense_date: "2026-11-20" }));
    setPeriodStatus(db, owner, "2026-11", "locked");
    expect(() => postExpense(db, owner, expense({ cash_account_id: cash.id, expense_date: "2026-11-21" }))).toThrow(/locked/);
    expect(() => setPeriodStatus(db, owner, "2026-11", "open")).toThrow(/final/);
    // The database itself refuses, even if the server check were bypassed.
    expect(() => db.prepare("UPDATE fiscal_periods SET status = 'open' WHERE id = '2026-11'").run()).toThrow(/locked/);
    expect(() =>
      db.prepare("INSERT INTO journal_entries (id, entry_no, entry_date, period_id, memo, kind, posted_at) VALUES (?, 99, '2026-11-02', '2026-11', 'x', 'manual', 'now')").run(newId()),
    ).toThrow(/locked/);
    // A reversal of an entry in a locked period lands in an open period.
    const r = reverseEntry(db, owner, first, { date: "2026-12-02" });
    expect((db.prepare("SELECT period_id FROM journal_entries WHERE id = ?").get(r.id) as { period_id: string }).period_id).toBe("2026-12");
    expect(checkInvariants(db)).toEqual([]);
  });

  it("demo and ILLUSTRATIVE never reach real totals", () => {
    const cash = createCashAccount(db, owner, { name: "USD", method: "cash_usd", currency: "USD" });
    postExpense(db, owner, expense({ cash_account_id: cash.id, amount_minor: 700 }));
    const demo = expense({ cash_account_id: cash.id, amount_minor: 999_00, is_demo: 1 });
    postExpense(db, owner, demo);
    expect(profitAndLoss(db, "2026-12-01", "2026-12-31").expenses).toBe(700);
    expect(profitAndLoss(db, "2026-12-01", "2026-12-31", true).expenses).toBe(700 + 99900);
    const demoRate = addRate("SYP", "11000", { demo: 1 });
    const syp = createCashAccount(db, owner, { name: "SYP", method: "cash_syp", currency: "SYP" });
    expect(() => postExpense(db, owner, expense({ cash_account_id: syp.id, currency: "SYP", amount_minor: 1000, rate_id: demoRate }))).toThrow(/DEMO/);
  });
});

describe("transfers", () => {
  it("same currency with a fee: transit clears and the shortfall is a fee", () => {
    const a = createCashAccount(db, owner, { name: "Beirut USD", method: "cash_usd", currency: "USD" });
    const b = createCashAccount(db, owner, { name: "Damascus USD", method: "cash_usd", currency: "USD" });
    const t = sendTransfer(db, owner, { from_cash_account_id: a.id, to_cash_account_id: b.id, amount_minor: 100_000, sent_on: "2026-12-01", via: "hawala" });
    let bal = balances(db);
    expect(bal.find((r) => r.system_key === "money_in_transit")!.balance_usd).toBe(100_000);
    receiveTransfer(db, owner, t.id, { received_amount_minor: 98_500, received_on: "2026-12-02" });
    bal = balances(db);
    expect(bal.find((r) => r.system_key === "money_in_transit")!.balance_usd).toBe(0);
    expect(bal.find((r) => r.system_key === "transfer_fees")!.balance_usd).toBe(1500);
    expect(bal.find((r) => r.id === b.account_id)!.balance_usd).toBe(98_500);
    expect(checkInvariants(db)).toEqual([]);
  });

  it("USD to SYP exchange: clearing nets to zero in USD and the gain or loss is realized", () => {
    const usd = createCashAccount(db, owner, { name: "USD", method: "cash_usd", currency: "USD" });
    const syp = createCashAccount(db, owner, { name: "SYP", method: "cash_syp", currency: "SYP" });
    // Implied rate (no market rate given): no gain or loss, rate stored as our_transaction.
    const t1 = sendTransfer(db, owner, { from_cash_account_id: usd.id, to_cash_account_id: syp.id, amount_minor: 10_000, sent_on: "2026-12-01", via: "exchange office" });
    receiveTransfer(db, owner, t1.id, { received_amount_minor: 110_000_000, received_on: "2026-12-01" });
    const own = db.prepare("SELECT rate, rate_type, source_type FROM exchange_rates WHERE rate_type = 'our_transaction'").get();
    expect(own).toEqual({ rate: "11000", rate_type: "our_transaction", source_type: "QUOTED" });
    // With a market rate: the difference is a realized FX result.
    const market = addRate("SYP", "11500");
    const t2 = sendTransfer(db, owner, { from_cash_account_id: usd.id, to_cash_account_id: syp.id, amount_minor: 10_000, sent_on: "2026-12-02" });
    receiveTransfer(db, owner, t2.id, { received_amount_minor: 110_000_000, received_on: "2026-12-02", receive_rate_id: market });
    const bal = balances(db);
    expect(bal.find((r) => r.system_key === "fx_clearing")!.balance_usd).toBe(0);
    expect(bal.find((r) => r.system_key === "money_in_transit")!.balance_usd).toBe(0);
    const loss = 10_000 - toUsdMinor(110_000_000, "11500");
    expect(bal.find((r) => r.system_key === "fx_gain_loss")!.balance_usd).toBe(loss);
    expect(checkInvariants(db)).toEqual([]);
  });

  it("SYP to USD and cancellation keep the books balanced", () => {
    const usd = createCashAccount(db, owner, { name: "USD", method: "cash_usd", currency: "USD" });
    const syp = createCashAccount(db, owner, { name: "SYP", method: "cash_syp", currency: "SYP" });
    const r = addRate("SYP", "11000");
    const t1 = sendTransfer(db, owner, { from_cash_account_id: syp.id, to_cash_account_id: usd.id, amount_minor: 11_000_000, send_rate_id: r, sent_on: "2026-12-01" });
    receiveTransfer(db, owner, t1.id, { received_amount_minor: 990, received_on: "2026-12-03" });
    expect(balances(db).find((x) => x.system_key === "fx_gain_loss")!.balance_usd).toBe(10);
    const t2 = sendTransfer(db, owner, { from_cash_account_id: usd.id, to_cash_account_id: syp.id, amount_minor: 500, sent_on: "2026-12-04" });
    cancelTransfer(db, owner, t2.id, "Courier did not travel");
    expect(() => receiveTransfer(db, owner, t2.id, { received_amount_minor: 1, received_on: "2026-12-05" })).toThrow(/not in transit/);
    expect(balances(db).find((x) => x.system_key === "money_in_transit")!.balance_usd).toBe(0);
    expect(checkInvariants(db)).toEqual([]);
  });
});

describe("partner capital", () => {
  it("tracks contributions and draws per partner, and reversals", () => {
    const usd = createCashAccount(db, owner, { name: "USD", method: "cash_usd", currency: "USD" });
    const syp = createCashAccount(db, owner, { name: "SYP", method: "cash_syp", currency: "SYP" });
    const rate = addRate("SYP", "11000");
    recordPartnerTxn(db, owner, { partner_user_id: owner.id, kind: "contribution", txn_date: "2026-12-01", cash_account_id: usd.id, amount_minor: 250_000 });
    recordPartnerTxn(db, owner, { partner_user_id: partner.id, kind: "contribution", txn_date: "2026-12-01", cash_account_id: syp.id, amount_minor: 2_750_000_000, rate_id: rate });
    const draw = recordPartnerTxn(db, owner, { partner_user_id: partner.id, kind: "draw", txn_date: "2026-12-02", cash_account_id: usd.id, amount_minor: 10_000 });
    let pc = partnerCapital(db);
    expect(pc.find((p) => p.userId === owner.id)).toMatchObject({ contributions: 250_000, draws: 0, balance: 250_000 });
    expect(pc.find((p) => p.userId === partner.id)).toMatchObject({ contributions: 250_000, draws: 10_000, balance: 240_000 });
    reversePartnerTxn(db, owner, draw, "Entered twice");
    pc = partnerCapital(db);
    expect(pc.find((p) => p.userId === partner.id)!.draws).toBe(0);
    expect(balanceSheet(db, "2026-12-31").balanced).toBe(true);
    expect(checkInvariants(db)).toEqual([]);
  });
});

describe("property: random sequences of operations keep every invariant", () => {
  it("trial balance, per entry balance and the balance sheet equation always hold", () => {
    const usd = createCashAccount(db, owner, { name: "USD", method: "cash_usd", currency: "USD" });
    const syp = createCashAccount(db, owner, { name: "SYP", method: "cash_syp", currency: "SYP" });
    const lbp = createCashAccount(db, owner, { name: "LBP", method: "cash_lbp", currency: "LBP" });
    const rates = { SYP: addRate("SYP", "11037.25"), LBP: addRate("LBP", "89500") };
    const accts = { USD: usd, SYP: syp, LBP: lbp } as const;
    const cats = EXPENSE_CATEGORIES.map((c) => category(c.key));
    const opArb = fc.oneof(
      fc.record({ k: fc.constant("expense" as const), cur: fc.constantFrom("USD", "SYP", "LBP"), amt: fc.integer({ min: 1, max: 5e9 }), cat: fc.constantFrom(...cats), day: fc.integer({ min: 1, max: 28 }) }),
      fc.record({ k: fc.constant("contrib" as const), cur: fc.constantFrom("USD", "SYP", "LBP"), amt: fc.integer({ min: 1, max: 5e9 }), who: fc.constantFrom("o", "p"), day: fc.integer({ min: 1, max: 28 }) }),
      fc.record({ k: fc.constant("transfer" as const), from: fc.constantFrom("USD", "SYP", "LBP"), to: fc.constantFrom("USD", "SYP", "LBP"), amt: fc.integer({ min: 2, max: 5e9 }), back: fc.integer({ min: 1, max: 5e9 }), day: fc.integer({ min: 1, max: 28 }), cancel: fc.boolean() }),
      fc.record({ k: fc.constant("reverse" as const), pick: fc.nat() }),
    );
    fc.assert(
      fc.property(fc.array(opArb, { minLength: 1, maxLength: 25 }), (ops) => {
        const sp = db.prepare("SAVEPOINT prop");
        sp.run();
        try {
          for (const o of ops) {
            const date = `2026-12-${String("day" in o ? o.day : 1).padStart(2, "0")}`;
            if (o.k === "expense") {
              const c = accts[o.cur as keyof typeof accts];
              postExpense(db, owner, expense({ cash_account_id: c.id, currency: o.cur as "USD", amount_minor: o.amt, rate_id: o.cur === "USD" ? null : rates[o.cur as "SYP"], category_id: o.cat, expense_date: date }));
            } else if (o.k === "contrib") {
              const c = accts[o.cur as keyof typeof accts];
              recordPartnerTxn(db, owner, { partner_user_id: o.who === "o" ? owner.id : partner.id, kind: "contribution", txn_date: date, cash_account_id: c.id, amount_minor: o.amt, rate_id: o.cur === "USD" ? null : rates[o.cur as "SYP"] });
            } else if (o.k === "transfer") {
              const from = accts[o.from as keyof typeof accts];
              const to = accts[o.to as keyof typeof accts];
              if (from.id === to.id) continue;
              const t = sendTransfer(db, owner, { from_cash_account_id: from.id, to_cash_account_id: to.id, amount_minor: o.amt, sent_on: date, send_rate_id: o.from === "USD" ? null : rates[o.from as "SYP"] });
              if (o.cancel) cancelTransfer(db, owner, t.id, "test");
              else {
                const recv = o.from === o.to ? Math.min(o.amt, o.back) : o.back;
                // An implied rate needs a USD value of at least one cent on both sides.
                if (o.from !== o.to && o.to !== "USD" && toUsdMinor(o.amt, o.from === "USD" ? "1" : o.from === "SYP" ? "11037.25" : "89500") === 0) cancelTransfer(db, owner, t.id, "too small");
                else
                  try {
                    receiveTransfer(db, owner, t.id, { received_amount_minor: recv, received_on: date });
                  } catch (e) {
                    if ((e as LedgerError).code !== "implausible_rate") throw e;
                    cancelTransfer(db, owner, t.id, "implausible amounts");
                  }
              }
            } else {
              const all = db.prepare("SELECT e.id FROM journal_entries e WHERE e.kind = 'expense' AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reverses_entry_id = e.id)").all() as { id: string }[];
              if (all.length) reverseEntry(db, owner, all[o.pick % all.length]!.id);
            }
          }
          expect(checkInvariants(db)).toEqual([]);
          expect(trialBalance(db).balanced).toBe(true);
          expect(balanceSheet(db, "2026-12-31").balanced).toBe(true);
          expect(balances(db).find((r) => r.system_key === "fx_clearing")!.balance_usd).toBe(0);
        } finally {
          db.prepare("ROLLBACK TO prop").run();
          db.prepare("RELEASE prop").run();
        }
      }),
      { numRuns: 60 },
    );
  });
});
