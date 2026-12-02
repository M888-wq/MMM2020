/**
 * Double entry ledger (brief 8.12, DATA_MODEL invariants 1 to 4, 7, 8).
 * - Every entry balances in USD and in each transaction currency.
 * - Posted entries are never changed or deleted (database triggers); corrections are reversals.
 * - Locked periods reject entries (trigger); closed periods accept only the Owner.
 * - A foreign currency line with an amount must use a stored, non ILLUSTRATIVE rate row.
 */
import type { DB } from "../db/connection.js";
import type { UserRow } from "../auth/service.js";
import { newId } from "../lib/ids.js";
import { nowIso } from "../lib/time.js";
import { allocate, BASE, toUsdMinor, type Currency } from "../../../shared/money.js";

export class LedgerError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export type EntryKind = "expense" | "transfer_send" | "transfer_receive" | "transfer_cancel" | "partner_contribution" | "partner_draw" | "manual" | "reversal" | "opening";

export interface LineInput {
  accountId: string;
  side: "debit" | "credit";
  currency: Currency;
  amountMinor: number;
  /** Required for a non USD line with an amount. */
  rateId?: string | null;
  /** Optional explicit USD value (within 1 cent of the converted amount); required for zero amount lines. */
  usdMinor?: number;
  /** Rate text for zero amount adjustment lines without a rate row. */
  rateText?: string;
  partyId?: string | null;
  memo?: string | null;
}

export interface EntryInput {
  entryDate: string;
  memo: string;
  kind: EntryKind;
  sourceTable?: string | null;
  sourceId?: string | null;
  reversesEntryId?: string | null;
  attachmentDocId?: string | null;
  isDemo?: boolean;
  lines: LineInput[];
}

export interface RateRow {
  id: string;
  quote: string;
  rate: string;
  rate_type: string;
  rate_date: string;
  source_type: string;
  is_demo: number;
  deleted_at: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function monthEnd(period: string): string {
  const [y, m] = period.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${period}-${String(last).padStart(2, "0")}`;
}

/** The fiscal period (calendar month) for a date, created open if it does not exist yet. */
export function ensurePeriod(db: DB, date: string): { id: string; status: "open" | "closed" | "locked" } {
  const id = date.slice(0, 7);
  db.prepare("INSERT OR IGNORE INTO fiscal_periods (id, start_date, end_date, status) VALUES (?, ?, ?, 'open')").run(id, `${id}-01`, monthEnd(id));
  return db.prepare("SELECT id, status FROM fiscal_periods WHERE id = ?").get(id) as { id: string; status: "open" | "closed" | "locked" };
}

export function getRate(db: DB, rateId: string): RateRow | undefined {
  return db.prepare("SELECT id, quote, rate, rate_type, rate_date, source_type, is_demo, deleted_at FROM exchange_rates WHERE id = ?").get(rateId) as RateRow | undefined;
}

/** Checks a rate row can value an amount in `currency` in a real (or demo) entry. */
export function usableRate(db: DB, rateId: string | null | undefined, currency: string, isDemo = false): RateRow {
  if (!rateId) throw new LedgerError("missing_rate", `A ${currency} amount needs an exchange rate. No rate is ever assumed.`);
  const r = getRate(db, rateId);
  if (!r || r.deleted_at) throw new LedgerError("missing_rate", "The exchange rate was not found.");
  if (r.quote !== currency) throw new LedgerError("rate_currency", `That rate is for ${r.quote}, not ${currency}.`);
  if (r.source_type === "ILLUSTRATIVE") throw new LedgerError("illustrative_rate", "An ILLUSTRATIVE rate can never be used in the books.");
  if (r.is_demo && !isDemo) throw new LedgerError("demo_rate", "A DEMO rate can only be used in demo records.");
  return r;
}

function storedRate(db: DB, rateId: string | null | undefined, currency: string): RateRow {
  const r = rateId ? getRate(db, rateId) : undefined;
  if (!r || r.quote !== currency) throw new LedgerError("missing_rate", "The rate used by the original entry was not found.");
  return r;
}

interface PreparedLine extends LineInput {
  rate: string;
  rateType: string | null;
  rateDate: string | null;
  usd: number;
}

/** Validates and posts one balanced entry. Call inside a transaction when combined with other writes. */
export function postEntry(db: DB, user: Pick<UserRow, "id" | "role"> | null, input: EntryInput): { id: string; entryNo: number } {
  if (!DATE.test(input.entryDate)) throw new LedgerError("invalid_date", "Entry date must be YYYY-MM-DD.");
  if (!input.memo?.trim()) throw new LedgerError("memo_required", "Every journal entry needs a memo.");
  if (input.lines.length < 2) throw new LedgerError("too_few_lines", "A journal entry needs at least two lines.");
  const period = ensurePeriod(db, input.entryDate);
  if (period.status === "locked") throw new LedgerError("period_locked", `Period ${period.id} is locked. Post a correction in an open period.`);
  if (period.status === "closed" && user?.role !== "owner") throw new LedgerError("period_closed", `Period ${period.id} is closed. Only the Owner can post into it.`);

  const lines: PreparedLine[] = input.lines.map((l) => {
    if (!Number.isSafeInteger(l.amountMinor) || l.amountMinor < 0) throw new LedgerError("invalid_amount", "Amounts are whole minor units, zero or more.");
    const acc = db.prepare("SELECT id, is_header, active FROM accounts WHERE id = ?").get(l.accountId) as { is_header: number; active: number } | undefined;
    if (!acc) throw new LedgerError("unknown_account", "Account not found.");
    if (acc.is_header) throw new LedgerError("header_account", "Cannot post to a header account.");
    if (!acc.active) throw new LedgerError("inactive_account", "That account is inactive.");
    if (l.currency === BASE) {
      if (l.usdMinor !== undefined && l.usdMinor !== l.amountMinor) throw new LedgerError("usd_mismatch", "A USD line's USD value equals its amount.");
      return { ...l, rateId: null, rate: "1", rateType: null, rateDate: null, usd: l.amountMinor };
    }
    if (l.amountMinor === 0) {
      if (l.usdMinor === undefined) throw new LedgerError("usd_required", "A zero amount adjustment line needs a USD value.");
      if (l.rateId) {
        const r = input.kind === "reversal" ? storedRate(db, l.rateId, l.currency) : usableRate(db, l.rateId, l.currency, input.isDemo);
        return { ...l, rate: r.rate, rateType: r.rate_type, rateDate: r.rate_date, usd: l.usdMinor };
      }
      return { ...l, rateId: null, rate: l.rateText ?? "0", rateType: null, rateDate: null, usd: l.usdMinor };
    }
    // A reversal mirrors values already in the books: it needs the same rate row, not a rate that is still usable.
    const r = input.kind === "reversal" ? storedRate(db, l.rateId, l.currency) : usableRate(db, l.rateId, l.currency, input.isDemo);
    return { ...l, rate: r.rate, rateType: r.rate_type, rateDate: r.rate_date, usd: -1 };
  });

  // Invariant 1a: balanced in each transaction currency.
  const byCur = new Map<string, number>();
  for (const l of lines) byCur.set(l.currency, (byCur.get(l.currency) ?? 0) + (l.side === "debit" ? l.amountMinor : -l.amountMinor));
  for (const [cur, net] of byCur) if (net !== 0) throw new LedgerError("unbalanced_currency", `Debits and credits differ in ${cur} by ${net} minor units.`);

  // USD values. Explicit values must agree with the rate within 1 cent. Otherwise lines that share a currency
  // and rate and balance between them get their USD from one conversion split by amount, so they balance exactly.
  for (const l of lines) {
    if (l.usd !== -1 || l.usdMinor === undefined) continue;
    const conv = toUsdMinor(l.amountMinor, l.rate);
    if (Math.abs(conv - l.usdMinor) > 1) throw new LedgerError("usd_mismatch", `USD value ${l.usdMinor} does not match ${l.amountMinor} ${l.currency} at ${l.rate}.`);
    l.usd = l.usdMinor;
  }
  const groups = new Map<string, PreparedLine[]>();
  for (const l of lines) if (l.usd === -1) groups.set(`${l.currency}|${l.rate}`, [...(groups.get(`${l.currency}|${l.rate}`) ?? []), l]);
  for (const g of groups.values()) {
    const deb = g.filter((l) => l.side === "debit");
    const cred = g.filter((l) => l.side === "credit");
    const D = deb.reduce((s, l) => s + l.amountMinor, 0);
    const C = cred.reduce((s, l) => s + l.amountMinor, 0);
    if (D === C && D > 0) {
      const total = toUsdMinor(D, g[0]!.rate);
      allocate(total, deb.map((l) => l.amountMinor)).forEach((u, i) => (deb[i]!.usd = u));
      allocate(total, cred.map((l) => l.amountMinor)).forEach((u, i) => (cred[i]!.usd = u));
    } else for (const l of g) l.usd = toUsdMinor(l.amountMinor, l.rate);
  }
  // Invariant 1b: balanced in USD.
  const usdNet = lines.reduce((s, l) => s + (l.side === "debit" ? l.usd : -l.usd), 0);
  if (usdNet !== 0) throw new LedgerError("unbalanced_usd", `Debits and credits differ by ${usdNet} USD cents. Add an FX adjustment line.`);

  const id = newId();
  const entryNo = ((db.prepare("SELECT MAX(entry_no) AS n FROM journal_entries").get() as { n: number | null }).n ?? 0) + 1;
  db.prepare(
    `INSERT INTO journal_entries (id, entry_no, entry_date, period_id, memo, kind, source_table, source_id, reverses_entry_id, attachment_doc_id, is_demo, posted_at, posted_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    entryNo,
    input.entryDate,
    period.id,
    input.memo.trim(),
    input.kind,
    input.sourceTable ?? null,
    input.sourceId ?? null,
    input.reversesEntryId ?? null,
    input.attachmentDocId ?? null,
    input.isDemo ? 1 : 0,
    nowIso(),
    user?.id ?? null,
  );
  const ins = db.prepare(
    `INSERT INTO journal_lines (entry_id, line_no, account_id, side, currency, amount_minor, rate, rate_type, rate_date, rate_id, usd_minor, party_id, memo)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  lines.forEach((l, i) =>
    ins.run(id, i + 1, l.accountId, l.side, l.currency, l.amountMinor, l.rate, l.rateType, l.rateDate, l.rateId ?? null, l.usd, l.partyId ?? null, l.memo ?? null),
  );
  return { id, entryNo };
}

export interface EntryRow {
  id: string;
  entry_no: number;
  entry_date: string;
  period_id: string;
  memo: string;
  kind: EntryKind;
  source_table: string | null;
  source_id: string | null;
  reverses_entry_id: string | null;
  attachment_doc_id: string | null;
  is_demo: number;
  posted_at: string;
  posted_by: string | null;
}
export interface LineRow {
  id: number;
  entry_id: string;
  line_no: number;
  account_id: string;
  side: "debit" | "credit";
  currency: Currency;
  amount_minor: number;
  rate: string;
  rate_type: string | null;
  rate_date: string | null;
  rate_id: string | null;
  usd_minor: number;
  party_id: string | null;
  memo: string | null;
}

export function getEntry(db: DB, id: string): (EntryRow & { lines: LineRow[]; reversed_by: string | null }) | undefined {
  const e = db.prepare("SELECT * FROM journal_entries WHERE id = ?").get(id) as EntryRow | undefined;
  if (!e) return undefined;
  const lines = db.prepare("SELECT * FROM journal_lines WHERE entry_id = ? ORDER BY line_no").all(id) as LineRow[];
  const rev = db.prepare("SELECT id FROM journal_entries WHERE reverses_entry_id = ?").get(id) as { id: string } | undefined;
  return { ...e, lines, reversed_by: rev?.id ?? null };
}

/**
 * Posts the mirror image of an entry. Dated `date` (default: the original date if its period is open,
 * else today). The original stays as it was; both remain visible.
 */
export function reverseEntry(db: DB, user: Pick<UserRow, "id" | "role"> | null, entryId: string, opts: { date?: string; memo?: string } = {}): { id: string; entryNo: number } {
  const e = getEntry(db, entryId);
  if (!e) throw new LedgerError("not_found", "Journal entry not found.");
  if (e.reversed_by) throw new LedgerError("already_reversed", "This entry was already reversed.");
  if (e.reverses_entry_id) throw new LedgerError("is_reversal", "This entry is itself a reversal. Post a new entry instead.");
  let date = opts.date;
  if (!date) {
    const p = db.prepare("SELECT status FROM fiscal_periods WHERE id = ?").get(e.period_id) as { status: string };
    date = p.status === "open" ? e.entry_date : nowIso().slice(0, 10);
  }
  return postEntry(db, user, {
    entryDate: date,
    memo: opts.memo ?? `Reversal of entry ${e.entry_no}: ${e.memo}`,
    kind: "reversal",
    sourceTable: e.source_table,
    sourceId: e.source_id,
    reversesEntryId: e.id,
    isDemo: e.is_demo === 1,
    lines: e.lines.map((l) => ({
      accountId: l.account_id,
      side: l.side === "debit" ? "credit" : "debit",
      currency: l.currency,
      amountMinor: l.amount_minor,
      rateId: l.rate_id,
      usdMinor: l.usd_minor,
      rateText: l.rate,
      partyId: l.party_id,
      memo: l.memo,
    })),
  });
}

// ---------- Periods ----------

export function setPeriodStatus(db: DB, user: Pick<UserRow, "id" | "role">, periodId: string, status: "open" | "closed" | "locked"): void {
  if (user.role !== "owner") throw new LedgerError("forbidden", "Only the Owner can close, reopen or lock a period.");
  const p = db.prepare("SELECT status FROM fiscal_periods WHERE id = ?").get(periodId) as { status: string } | undefined;
  if (!p) throw new LedgerError("not_found", "Period not found.");
  if (p.status === "locked") throw new LedgerError("period_locked", "A locked period is final.");
  if (status === "locked" && p.status !== "closed") throw new LedgerError("close_first", "Close the period (and finish the checklist) before locking it.");
  const t = nowIso();
  if (status === "closed") db.prepare("UPDATE fiscal_periods SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?").run(t, user.id, periodId);
  else if (status === "locked") db.prepare("UPDATE fiscal_periods SET status = 'locked', locked_at = ?, locked_by = ? WHERE id = ?").run(t, user.id, periodId);
  else db.prepare("UPDATE fiscal_periods SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = ?").run(periodId);
}

// ---------- Reports (USD, demo rows excluded unless asked) ----------

export interface AccountRow {
  id: string;
  code: string;
  name_en: string;
  name_ar: string;
  type: "asset" | "liability" | "equity" | "revenue" | "cogs" | "expense";
  parent_id: string | null;
  is_header: number;
  system_key: string | null;
  partner_user_id: string | null;
  active: number;
}

export interface BalanceRow extends AccountRow {
  debit_usd: number;
  credit_usd: number;
  /** Natural balance in USD: debit minus credit for assets, cogs and expenses; credit minus debit otherwise. */
  balance_usd: number;
  /** Net amount per transaction currency, same sign convention. */
  by_currency: Record<string, number>;
}

const DEBIT_NORMAL = new Set(["asset", "cogs", "expense"]);

export function balances(db: DB, opts: { from?: string; to?: string; includeDemo?: boolean } = {}): BalanceRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (!opts.includeDemo) where.push("e.is_demo = 0");
  if (opts.from) {
      where.push("e.entry_date >= ?");
      args.push(opts.from);
    }
  if (opts.to) {
      where.push("e.entry_date <= ?");
      args.push(opts.to);
    }
  const sums = db
    .prepare(
      `SELECT l.account_id, l.currency,
              SUM(CASE WHEN l.side = 'debit' THEN l.usd_minor ELSE 0 END) AS d_usd,
              SUM(CASE WHEN l.side = 'credit' THEN l.usd_minor ELSE 0 END) AS c_usd,
              SUM(CASE WHEN l.side = 'debit' THEN l.amount_minor ELSE -l.amount_minor END) AS net_amt
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       GROUP BY l.account_id, l.currency`,
    )
    .all(...args) as { account_id: string; currency: string; d_usd: number; c_usd: number; net_amt: number }[];
  const accounts = db.prepare("SELECT id, code, name_en, name_ar, type, parent_id, is_header, system_key, partner_user_id, active FROM accounts ORDER BY code").all() as AccountRow[];
  return accounts.map((a) => {
    const mine = sums.filter((s) => s.account_id === a.id);
    const d = mine.reduce((s, r) => s + r.d_usd, 0);
    const c = mine.reduce((s, r) => s + r.c_usd, 0);
    const sign = DEBIT_NORMAL.has(a.type) ? 1 : -1;
    const by: Record<string, number> = {};
    for (const r of mine) if (r.net_amt !== 0) by[r.currency] = sign * r.net_amt;
    return { ...a, debit_usd: d, credit_usd: c, balance_usd: sign * (d - c), by_currency: by };
  });
}

export function trialBalance(db: DB, asOf?: string, includeDemo = false) {
  const rows = balances(db, { to: asOf, includeDemo }).filter((r) => r.debit_usd || r.credit_usd);
  const debit = rows.reduce((s, r) => s + r.debit_usd, 0);
  const credit = rows.reduce((s, r) => s + r.credit_usd, 0);
  return { rows, debit, credit, balanced: debit === credit };
}

export function profitAndLoss(db: DB, from: string, to: string, includeDemo = false) {
  const rows = balances(db, { from, to, includeDemo }).filter((r) => ["revenue", "cogs", "expense"].includes(r.type) && !r.is_header && (r.debit_usd || r.credit_usd));
  const revenue = rows.filter((r) => r.type === "revenue").reduce((s, r) => s + r.balance_usd, 0);
  const cogs = rows.filter((r) => r.type === "cogs").reduce((s, r) => s + r.balance_usd, 0);
  const expenses = rows.filter((r) => r.type === "expense").reduce((s, r) => s + r.balance_usd, 0);
  return { from, to, rows, revenue, cogs, grossProfit: revenue - cogs, expenses, netIncome: revenue - cogs - expenses };
}

export function balanceSheet(db: DB, asOf: string, includeDemo = false) {
  const all = balances(db, { to: asOf, includeDemo });
  const pick = (t: string) => all.filter((r) => r.type === t && !r.is_header && (r.debit_usd || r.credit_usd));
  const sum = (rs: BalanceRow[]) => rs.reduce((s, r) => s + r.balance_usd, 0);
  const assets = pick("asset");
  const liabilities = pick("liability");
  const equity = pick("equity");
  // No closing entries in the Lean Release: earnings to date are shown as their own equity line.
  const earnings = sum(all.filter((r) => r.type === "revenue")) - sum(all.filter((r) => r.type === "cogs")) - sum(all.filter((r) => r.type === "expense"));
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity) + earnings;
  return { asOf, assets, liabilities, equity, earnings, totalAssets, totalLiabilities, totalEquity, balanced: totalAssets === totalLiabilities + totalEquity };
}

/** Checks the ledger invariants over the whole database. Empty array means all hold. */
export function checkInvariants(db: DB): string[] {
  const problems: string[] = [];
  const unbalanced = db
    .prepare(
      `SELECT e.entry_no, l.currency,
              SUM(CASE WHEN side='debit' THEN amount_minor ELSE -amount_minor END) AS net_amt
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
       GROUP BY e.id, l.currency HAVING net_amt <> 0`,
    )
    .all() as { entry_no: number; currency: string; net_amt: number }[];
  for (const u of unbalanced) problems.push(`Entry ${u.entry_no} is unbalanced in ${u.currency} by ${u.net_amt}.`);
  const usd = db
    .prepare(
      `SELECT e.entry_no, SUM(CASE WHEN side='debit' THEN usd_minor ELSE -usd_minor END) AS net
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id GROUP BY e.id HAVING net <> 0`,
    )
    .all() as { entry_no: number; net: number }[];
  for (const u of usd) problems.push(`Entry ${u.entry_no} is unbalanced in USD by ${u.net}.`);
  const short = db.prepare("SELECT e.entry_no FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id = e.id GROUP BY e.id HAVING COUNT(l.id) < 2").all() as { entry_no: number }[];
  for (const s of short) problems.push(`Entry ${s.entry_no} has fewer than two lines.`);
  const tb = trialBalance(db, undefined, true);
  if (!tb.balanced) problems.push(`Trial balance is off by ${tb.debit - tb.credit} USD cents.`);
  const illus = db
    .prepare("SELECT COUNT(*) AS n FROM journal_lines l JOIN exchange_rates r ON r.id = l.rate_id WHERE r.source_type = 'ILLUSTRATIVE'")
    .get() as { n: number };
  if (illus.n) problems.push(`${illus.n} journal lines use an ILLUSTRATIVE rate.`);
  const demoLeak = db
    .prepare("SELECT COUNT(*) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN exchange_rates r ON r.id = l.rate_id WHERE r.is_demo = 1 AND e.is_demo = 0")
    .get() as { n: number };
  if (demoLeak.n) problems.push(`${demoLeak.n} real journal lines use a DEMO rate.`);
  const gaps = db.prepare("SELECT COUNT(*) AS n, MAX(entry_no) AS m FROM journal_entries").get() as { n: number; m: number | null };
  if ((gaps.m ?? 0) !== gaps.n) problems.push("Journal entry numbers have a gap.");
  return problems;
}
