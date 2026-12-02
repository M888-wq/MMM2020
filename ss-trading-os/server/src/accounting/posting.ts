/**
 * Operational actions that post to the ledger automatically (brief 8.12): expenses, transfers between our own
 * cash accounts, and partner contributions and draws. Each runs inside the caller's transaction.
 */
import type { DB } from "../db/connection.js";
import type { UserRow } from "../auth/service.js";
import { newId } from "../lib/ids.js";
import { nowIso } from "../lib/time.js";
import { nextSeq } from "../sync/service.js";
import { writeAudit } from "../audit.js";
import { BASE, impliedRate, toUsdMinor, type Currency } from "../../../shared/money.js";
import { accountByKey, nextChildCode } from "./coa.js";
import { LedgerError, getEntry, postEntry, reverseEntry, usableRate, type LineInput } from "./ledger.js";

type U = Pick<UserRow, "id" | "role">;

export interface CashAccountRow {
  id: string;
  name: string;
  name_ar: string | null;
  method: string;
  currency: Currency;
  account_id: string;
  holder_user_id: string | null;
  active: number;
  is_demo: number;
  deleted_at: string | null;
}

export function getCashAccount(db: DB, id: string, opts: { forNewPosting?: boolean } = {}): CashAccountRow {
  const c = db.prepare("SELECT * FROM cash_accounts WHERE id = ?").get(id) as CashAccountRow | undefined;
  if (!c || c.deleted_at) throw new LedgerError("unknown_cash_account", "Cash account not found.");
  if (opts.forNewPosting && !c.active) throw new LedgerError("inactive_cash_account", `Cash account "${c.name}" is inactive.`);
  return c;
}

export function createCashAccount(
  db: DB,
  user: U,
  input: { name: string; name_ar?: string | null; method: string; currency: Currency; holder_user_id?: string | null; notes?: string | null },
): CashAccountRow {
  const t = nowIso();
  const header = accountByKey(db, "cash_header");
  const code = nextChildCode(db, header.code, 1101);
  if (Number(code) > 1189) throw new LedgerError("too_many_accounts", "No free account code left under Cash and wallets.");
  const accountId = newId();
  db.prepare("INSERT INTO accounts (id, code, name_en, name_ar, type, parent_id, created_at, created_by, updated_at, updated_by) VALUES (?,?,?,?, 'asset', (SELECT id FROM accounts WHERE code = ?),?,?,?,?)").run(
    accountId,
    code,
    `Cash: ${input.name} (${input.currency})`,
    `نقد: ${input.name_ar || input.name} (${input.currency})`,
    header.code,
    t,
    user.id,
    t,
    user.id,
  );
  const id = newId();
  db.prepare(
    "INSERT INTO cash_accounts (id, name, name_ar, method, currency, account_id, holder_user_id, notes, server_seq, created_at, created_by, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(id, input.name, input.name_ar ?? null, input.method, input.currency, accountId, input.holder_user_id ?? null, input.notes ?? null, nextSeq(db), t, user.id, t, user.id);
  writeAudit(db, { userId: user.id, action: "create", entity: "cash_accounts", entityId: id, after: input });
  return getCashAccount(db, id);
}

// ---------- Expenses ----------

export interface ExpenseRow {
  id: string;
  expense_date: string;
  category_id: string;
  cash_account_id: string;
  amount_minor: number;
  currency: Currency;
  rate_id: string | null;
  payee_party_id: string | null;
  payee_text: string | null;
  description: string;
  journal_entry_id: string | null;
  is_demo: number;
}

export const EXPENSE_POSTING_FIELDS = ["expense_date", "category_id", "cash_account_id", "amount_minor", "currency", "rate_id", "payee_party_id", "description"] as const;

/** Posts an expense: debit the category's expense account, credit the cash account, at the chosen rate. */
export function postExpense(db: DB, user: U, e: ExpenseRow): string {
  const cat = db.prepare("SELECT account_id, active, deleted_at FROM expense_categories WHERE id = ?").get(e.category_id) as
    | { account_id: string; active: number; deleted_at: string | null }
    | undefined;
  if (!cat || cat.deleted_at || !cat.active) throw new LedgerError("unknown_category", "Expense category not found.");
  const cash = getCashAccount(db, e.cash_account_id, { forNewPosting: true });
  if (cash.currency !== e.currency) throw new LedgerError("currency_mismatch", `The cash account holds ${cash.currency}; the expense is in ${e.currency}.`);
  if (e.currency !== BASE) usableRate(db, e.rate_id, e.currency, e.is_demo === 1);
  const rateId = e.currency === BASE ? null : e.rate_id;
  const { id } = postEntry(db, user, {
    entryDate: e.expense_date,
    memo: `Expense: ${e.description}`,
    kind: "expense",
    sourceTable: "expenses",
    sourceId: e.id,
    isDemo: e.is_demo === 1,
    lines: [
      { accountId: cat.account_id, side: "debit", currency: e.currency, amountMinor: e.amount_minor, rateId, partyId: e.payee_party_id },
      { accountId: cash.account_id, side: "credit", currency: e.currency, amountMinor: e.amount_minor, rateId },
    ],
  });
  return id;
}

/** After a synced expense write: post it, or reverse and repost when an amount, date, account or rate changed. */
export function syncExpensePosting(db: DB, user: U, id: string, before: ExpenseRow | undefined, deleted: boolean): void {
  const now = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id) as ExpenseRow;
  if (deleted) {
    if (now.journal_entry_id) reverseEntry(db, user, now.journal_entry_id, { memo: `Expense deleted: ${now.description}` });
    return;
  }
  const changed = !before || EXPENSE_POSTING_FIELDS.some((f) => before[f] !== now[f]) || !now.journal_entry_id;
  if (!changed) return;
  if (now.journal_entry_id) reverseEntry(db, user, now.journal_entry_id, { memo: `Expense changed, old posting reversed: ${now.description}` });
  const entryId = postExpense(db, user, now);
  // journal_entry_id is server owned; set it without a new version so the edit stays one change for the client.
  db.prepare("UPDATE expenses SET journal_entry_id = ? WHERE id = ?").run(entryId, id);
}

// ---------- Transfers between our own cash accounts ----------

export interface TransferRow {
  id: string;
  from_cash_account_id: string;
  to_cash_account_id: string;
  amount_minor: number;
  currency: Currency;
  send_rate_id: string | null;
  sent_on: string;
  received_amount_minor: number | null;
  received_currency: Currency | null;
  receive_rate_id: string | null;
  received_on: string | null;
  status: "in_transit" | "received" | "cancelled";
  via: string | null;
  note: string | null;
  send_entry_id: string | null;
  receive_entry_id: string | null;
  is_demo: number;
}

export function getTransfer(db: DB, id: string): TransferRow {
  const t = db.prepare("SELECT * FROM transfers WHERE id = ?").get(id) as TransferRow | undefined;
  if (!t) throw new LedgerError("not_found", "Transfer not found.");
  return t;
}

/** Money leaves a cash account and sits in "Money in transit" until someone confirms it arrived. */
export function sendTransfer(
  db: DB,
  user: U,
  input: { from_cash_account_id: string; to_cash_account_id: string; amount_minor: number; send_rate_id?: string | null; sent_on: string; via?: string | null; note?: string | null },
): TransferRow {
  const from = getCashAccount(db, input.from_cash_account_id, { forNewPosting: true });
  getCashAccount(db, input.to_cash_account_id, { forNewPosting: true });
  if (input.from_cash_account_id === input.to_cash_account_id) throw new LedgerError("same_account", "Choose two different cash accounts.");
  const rateId = from.currency === BASE ? null : (input.send_rate_id ?? null);
  if (from.currency !== BASE) usableRate(db, rateId, from.currency);
  const id = newId();
  const transit = accountByKey(db, "money_in_transit");
  const { id: entryId } = postEntry(db, user, {
    entryDate: input.sent_on,
    memo: `Transfer sent from ${from.name}${input.via ? ` via ${input.via}` : ""}`,
    kind: "transfer_send",
    sourceTable: "transfers",
    sourceId: id,
    lines: [
      { accountId: transit.id, side: "debit", currency: from.currency, amountMinor: input.amount_minor, rateId },
      { accountId: from.account_id, side: "credit", currency: from.currency, amountMinor: input.amount_minor, rateId },
    ],
  });
  const t = nowIso();
  db.prepare(
    `INSERT INTO transfers (id, from_cash_account_id, to_cash_account_id, amount_minor, currency, send_rate_id, sent_on, via, note, send_entry_id, created_at, created_by, updated_at, updated_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, from.id, input.to_cash_account_id, input.amount_minor, from.currency, rateId, input.sent_on, input.via ?? null, input.note ?? null, entryId, t, user.id, t, user.id);
  writeAudit(db, { userId: user.id, action: "create", entity: "transfers", entityId: id, after: input });
  return getTransfer(db, id);
}

/**
 * Confirms arrival. Same currency: a shortfall is booked as a transfer fee. Different currency: the exchange
 * goes through the clearing account; the received value uses the given rate (or the rate implied by the two
 * amounts, stored as an "our transaction" rate row), and any difference from the carrying value is a realized
 * FX gain or loss.
 */
export function receiveTransfer(
  db: DB,
  user: U,
  id: string,
  input: { received_amount_minor: number; received_on: string; receive_rate_id?: string | null; source_who?: string | null },
): TransferRow {
  const tr = getTransfer(db, id);
  if (tr.status !== "in_transit") throw new LedgerError("not_in_transit", "This transfer is not in transit.");
  if (input.received_on < tr.sent_on) throw new LedgerError("invalid_date", "Received date is before the sent date.");
  const to = getCashAccount(db, tr.to_cash_account_id, { forNewPosting: true });
  const send = getEntry(db, tr.send_entry_id!)!;
  const usdSent = send.lines[0]!.usd_minor;
  if (usdSent <= 0 && to.currency !== tr.currency) throw new LedgerError("implausible_rate", "The amount sent is worth less than one cent; it cannot be exchanged.");
  const transit = accountByKey(db, "money_in_transit");
  const sendRate = tr.send_rate_id;
  const B = input.received_amount_minor;
  const A = tr.amount_minor;
  let lines: LineInput[];
  let receiveRateId: string | null = null;

  if (to.currency === tr.currency) {
    if (B > A) throw new LedgerError("received_more", "Received more than was sent. Record the extra as a separate entry.");
    const fee = A - B;
    // Same currency and same rate row as the send: the engine splits the USD value of A exactly, so transit clears.
    lines = [
      { accountId: to.account_id, side: "debit", currency: tr.currency, amountMinor: B, rateId: sendRate },
      ...(fee > 0 ? [{ accountId: accountByKey(db, "transfer_fees").id, side: "debit" as const, currency: tr.currency, amountMinor: fee, rateId: sendRate }] : []),
      { accountId: transit.id, side: "credit", currency: tr.currency, amountMinor: A, rateId: sendRate },
    ];
  } else {
    let usdReceived: number;
    if (to.currency === BASE) usdReceived = B;
    else {
      if (input.receive_rate_id) {
        const r = usableRate(db, input.receive_rate_id, to.currency);
        receiveRateId = r.id;
        usdReceived = toUsdMinor(B, r.rate);
      } else {
        receiveRateId = recordOwnRate(db, user, to.currency, B, usdSent, input.received_on, input.source_who ?? null, id);
        usdReceived = usdSent;
      }
    }
    const clearing = accountByKey(db, "fx_clearing");
    const recvRate = to.currency === BASE ? null : receiveRateId;
    lines = [
      { accountId: to.account_id, side: "debit", currency: to.currency, amountMinor: B, rateId: recvRate, ...(to.currency === BASE ? {} : { usdMinor: usdReceived }) },
      { accountId: clearing.id, side: "credit", currency: to.currency, amountMinor: B, rateId: recvRate, ...(to.currency === BASE ? {} : { usdMinor: usdReceived }) },
      { accountId: clearing.id, side: "debit", currency: tr.currency, amountMinor: A, rateId: sendRate, ...(tr.currency === BASE ? {} : { usdMinor: usdSent }) },
      { accountId: transit.id, side: "credit", currency: tr.currency, amountMinor: A, rateId: sendRate, ...(tr.currency === BASE ? {} : { usdMinor: usdSent }) },
    ];
    const diff = usdSent - usdReceived;
    if (diff !== 0) {
      // Zero amount lines in the non USD currency carry the realized gain or loss in USD only.
      const adjCur = tr.currency !== BASE ? tr.currency : to.currency;
      const adjRate = adjCur === tr.currency ? sendRate : recvRate;
      const fx = accountByKey(db, "fx_gain_loss").id;
      const loss = diff > 0;
      lines.push(
        { accountId: loss ? fx : clearing.id, side: "debit", currency: adjCur, amountMinor: 0, usdMinor: Math.abs(diff), rateId: adjRate },
        { accountId: loss ? clearing.id : fx, side: "credit", currency: adjCur, amountMinor: 0, usdMinor: Math.abs(diff), rateId: adjRate },
      );
    }
  }
  const { id: entryId } = postEntry(db, user, {
    entryDate: input.received_on,
    memo: `Transfer received into ${to.name}`,
    kind: "transfer_receive",
    sourceTable: "transfers",
    sourceId: id,
    lines,
  });
  db.prepare(
    "UPDATE transfers SET status = 'received', received_amount_minor = ?, received_currency = ?, receive_rate_id = ?, received_on = ?, receive_entry_id = ?, updated_at = ?, updated_by = ? WHERE id = ?",
  ).run(B, to.currency, receiveRateId, input.received_on, entryId, nowIso(), user.id, id);
  writeAudit(db, { userId: user.id, action: "transfer.receive", entity: "transfers", entityId: id, after: input });
  return getTransfer(db, id);
}

/** Undo a confirmed receipt (wrong amount or account): reverse it and put the transfer back in transit. */
export function reverseTransferReceipt(db: DB, user: U, id: string, reason: string): TransferRow {
  const tr = getTransfer(db, id);
  if (tr.status !== "received" || !tr.receive_entry_id) throw new LedgerError("not_received", "Only a received transfer can be put back in transit.");
  reverseEntry(db, user, tr.receive_entry_id, { memo: `Transfer receipt undone: ${reason.trim()}` });
  db.prepare(
    "UPDATE transfers SET status = 'in_transit', received_amount_minor = NULL, received_currency = NULL, receive_rate_id = NULL, received_on = NULL, receive_entry_id = NULL, updated_at = ?, updated_by = ? WHERE id = ?",
  ).run(nowIso(), user.id, id);
  writeAudit(db, { userId: user.id, action: "transfer.receive_reversed", entity: "transfers", entityId: id, after: { reason } });
  return getTransfer(db, id);
}

export function cancelTransfer(db: DB, user: U, id: string, reason: string): TransferRow {
  const tr = getTransfer(db, id);
  if (tr.status !== "in_transit") throw new LedgerError("not_in_transit", "Only a transfer in transit can be cancelled.");
  if (!reason.trim()) throw new LedgerError("reason_required", "Say why the transfer is cancelled.");
  reverseEntry(db, user, tr.send_entry_id!, { memo: `Transfer cancelled: ${reason.trim()}` });
  db.prepare("UPDATE transfers SET status = 'cancelled', note = trim(coalesce(note, '') || ' Cancelled: ' || ?), updated_at = ?, updated_by = ? WHERE id = ?").run(reason.trim(), nowIso(), user.id, id);
  writeAudit(db, { userId: user.id, action: "transfer.cancel", entity: "transfers", entityId: id, after: { reason } });
  return getTransfer(db, id);
}

/** Stores the rate of one of our own exchanges as an "our transaction" rate row (invariant 8). */
function recordOwnRate(db: DB, user: U, currency: Currency, amountMinor: number, usdMinor: number, date: string, who: string | null, transferId: string): string {
  const id = newId();
  const t = nowIso();
  const rate = impliedRate(amountMinor, usdMinor);
  if (rate === "0" || Math.abs(toUsdMinor(amountMinor, rate) - usdMinor) > 1)
    throw new LedgerError("implausible_rate", "The amounts sent and received imply an impossible exchange rate. Check both amounts.");
  db.prepare(
    `INSERT INTO exchange_rates (id, rate_date, quote, rate_type, buy, rate, source_type, source_who, source_date, source_note, server_seq, created_at, created_by, updated_at, updated_by)
     VALUES (?,?,?, 'our_transaction', ?, ?, 'QUOTED', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, date, currency, rate, rate, who?.trim() || "Own transfer (amounts sent and received)", date, `Implied by transfer ${transferId}`, nextSeq(db), t, user.id, t, user.id);
  return id;
}

// ---------- Partner capital ----------

export function ensurePartnerAccounts(db: DB, partnerUserId: string): { capital: string; draws: string } {
  const user = db.prepare("SELECT id, display_name, role FROM users WHERE id = ?").get(partnerUserId) as { id: string; display_name: string; role: string } | undefined;
  if (!user || !["owner", "partner"].includes(user.role)) throw new LedgerError("not_a_partner", "Capital accounts are for the Owner and Partner only.");
  const t = nowIso();
  const make = (kind: "capital" | "draws") => {
    const key = `partner_${kind}:${partnerUserId}`;
    const found = db.prepare("SELECT id FROM accounts WHERE system_key = ?").get(key) as { id: string } | undefined;
    if (found) return found.id;
    const header = accountByKey(db, `partner_${kind}_header`);
    const code = nextChildCode(db, header.code, kind === "capital" ? 3101 : 3201);
    const id = newId();
    db.prepare(
      "INSERT INTO accounts (id, code, name_en, name_ar, type, parent_id, system_key, partner_user_id, created_at, updated_at) VALUES (?,?,?,?, 'equity', ?,?,?,?,?)",
    ).run(
      id,
      code,
      `${kind === "capital" ? "Partner capital" : "Partner draws"}: ${user.display_name}`,
      `${kind === "capital" ? "رأس مال الشريك" : "مسحوبات الشريك"}: ${user.display_name}`,
      header.id,
      key,
      partnerUserId,
      t,
      t,
    );
    return id;
  };
  return { capital: make("capital"), draws: make("draws") };
}

export function recordPartnerTxn(
  db: DB,
  user: U,
  input: { partner_user_id: string; kind: "contribution" | "draw"; txn_date: string; cash_account_id: string; amount_minor: number; rate_id?: string | null; note?: string | null },
): string {
  const accts = ensurePartnerAccounts(db, input.partner_user_id);
  const cash = getCashAccount(db, input.cash_account_id, { forNewPosting: true });
  const rateId = cash.currency === BASE ? null : (input.rate_id ?? null);
  if (cash.currency !== BASE) usableRate(db, rateId, cash.currency);
  const id = newId();
  const contribution = input.kind === "contribution";
  const { id: entryId } = postEntry(db, user, {
    entryDate: input.txn_date,
    memo: `${contribution ? "Capital contribution" : "Partner draw"}${input.note ? `: ${input.note}` : ""}`,
    kind: contribution ? "partner_contribution" : "partner_draw",
    sourceTable: "partner_equity_txns",
    sourceId: id,
    lines: contribution
      ? [
          { accountId: cash.account_id, side: "debit", currency: cash.currency, amountMinor: input.amount_minor, rateId },
          { accountId: accts.capital, side: "credit", currency: cash.currency, amountMinor: input.amount_minor, rateId },
        ]
      : [
          { accountId: accts.draws, side: "debit", currency: cash.currency, amountMinor: input.amount_minor, rateId },
          { accountId: cash.account_id, side: "credit", currency: cash.currency, amountMinor: input.amount_minor, rateId },
        ],
  });
  db.prepare(
    `INSERT INTO partner_equity_txns (id, partner_user_id, kind, txn_date, cash_account_id, amount_minor, currency, rate_id, note, journal_entry_id, created_at, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, input.partner_user_id, input.kind, input.txn_date, cash.id, input.amount_minor, cash.currency, rateId, input.note ?? null, entryId, nowIso(), user.id);
  writeAudit(db, { userId: user.id, action: "create", entity: "partner_equity_txns", entityId: id, after: input });
  return id;
}

export function reversePartnerTxn(db: DB, user: U, id: string, reason: string): void {
  const row = db.prepare("SELECT journal_entry_id, reversed_entry_id FROM partner_equity_txns WHERE id = ?").get(id) as { journal_entry_id: string; reversed_entry_id: string | null } | undefined;
  if (!row) throw new LedgerError("not_found", "Not found.");
  if (row.reversed_entry_id) throw new LedgerError("already_reversed", "Already reversed.");
  if (!reason.trim()) throw new LedgerError("reason_required", "Say why it is reversed.");
  const r = reverseEntry(db, user, row.journal_entry_id, { memo: `Partner transaction reversed: ${reason.trim()}` });
  db.prepare("UPDATE partner_equity_txns SET reversed_entry_id = ? WHERE id = ?").run(r.id, id);
  writeAudit(db, { userId: user.id, action: "reverse", entity: "partner_equity_txns", entityId: id, after: { reason } });
}

/** Contributions, draws and balance per partner, in USD (book value at the rates used). */
export function partnerCapital(db: DB, includeDemo = false) {
  const partners = db.prepare("SELECT id, display_name, role FROM users WHERE role IN ('owner','partner') AND status = 'active' ORDER BY created_at").all() as {
    id: string;
    display_name: string;
    role: string;
  }[];
  return partners.map((p) => {
    const sum = (key: string) => {
      const r = db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN l.side='credit' THEN l.usd_minor ELSE -l.usd_minor END),0) AS cr
           FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
           WHERE a.system_key = ? ${includeDemo ? "" : "AND e.is_demo = 0"}`,
        )
        .get(key) as { cr: number };
      return r.cr;
    };
    const contributions = sum(`partner_capital:${p.id}`);
    const draws = 0 - sum(`partner_draws:${p.id}`) || 0;
    return { userId: p.id, name: p.display_name, role: p.role, contributions, draws, balance: contributions - draws };
  });
}
