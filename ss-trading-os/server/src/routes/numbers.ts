/**
 * Milestone 2 routes (SPEC 6.3): documents (photos), cash accounts, transfers, partner capital and agreement,
 * ledger, periods, reports, money summary for the Command Center, number settings. Online screens; offline
 * capture of expenses, prices and rates goes through sync.
 */
import type { Context } from "hono";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { DB } from "../db/connection.js";
import type { Policy, RouteDef } from "../app.js";
import type { UserRow } from "../auth/service.js";
import { can, isOwner } from "../../../shared/permissions.js";
import { newId, isUuid } from "../lib/ids.js";
import { nowIso } from "../lib/time.js";
import { writeAudit } from "../audit.js";
import { nextSeq } from "../sync/service.js";
import { CASH_METHODS } from "../../../shared/sync.js";
import { BASE, CURRENCY_CODES, DEFAULT_STALE_DAYS, FOREIGN_CURRENCIES, RATE_TYPES, daysBetween, toUsdMinor, type Currency } from "../../../shared/money.js";
import {
  LedgerError,
  balanceSheet,
  balances,
  checkInvariants,
  getEntry,
  postEntry,
  profitAndLoss,
  reverseEntry,
  setPeriodStatus,
  trialBalance,
} from "../accounting/ledger.js";
import { cancelTransfer, reverseTransferReceipt, createCashAccount, getCashAccount, partnerCapital, receiveTransfer, recordPartnerTxn, reversePartnerTxn, sendTransfer } from "../accounting/posting.js";

type Def = (method: RouteDef["method"], path: string, policy: Policy, handler: (c: Context) => Response | Promise<Response>) => void;

export interface NumbersDeps {
  db: DB;
  def: Def;
  user: (c: Context) => UserRow;
  body: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>;
  requestId: (c: Context) => string;
}

const perm = (resource: Parameters<typeof can>[1], action: Parameters<typeof can>[2]): Policy => ({ kind: "perm", resource, action });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const today = () => nowIso().slice(0, 10);
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

/** Detects the file type from its first bytes; the browser supplied type is not trusted. */
export function sniffMime(buf: Uint8Array): string | null {
  const b = (i: number) => buf[i];
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "image/png";
  if (String.fromCharCode(...buf.slice(0, 4)) === "RIFF" && String.fromCharCode(...buf.slice(8, 12)) === "WEBP") return "image/webp";
  if (String.fromCharCode(...buf.slice(0, 5)) === "%PDF-") return "application/pdf";
  return null;
}

export function getStaleDays(db: DB): number {
  const r = db.prepare("SELECT value_json FROM settings WHERE key = 'numbers.stale_days'").get() as { value_json: string } | undefined;
  const n = r ? Number(JSON.parse(r.value_json)) : DEFAULT_STALE_DAYS;
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_STALE_DAYS;
}

/** Latest usable (not demo, not ILLUSTRATIVE) rate of a type for each foreign currency. */
export function latestRates(db: DB, rateType: string) {
  const out: Record<string, { id: string; rate: string; rate_date: string; source_type: string } | null> = {};
  for (const cur of FOREIGN_CURRENCIES) {
    out[cur] =
      (db
        .prepare(
          "SELECT id, rate, rate_date, source_type FROM exchange_rates WHERE quote = ? AND rate_type = ? AND deleted_at IS NULL AND is_demo = 0 AND source_type <> 'ILLUSTRATIVE' ORDER BY rate_date DESC, created_at DESC LIMIT 1",
        )
        .get(cur, rateType) as { id: string; rate: string; rate_date: string; source_type: string } | undefined) ?? null;
  }
  return out;
}

export function agreementStatus(db: DB): string {
  return (db.prepare("SELECT status FROM partnership_agreement WHERE id = 1").get() as { status: string }).status;
}

/** Alerts for the Command Center: agreement not signed, missing or stale exchange rates. */
export function numbersAlerts(db: DB, role: UserRow["role"]) {
  const out: { code: string; message: string; severity: "warn" | "danger"; params?: Record<string, string> }[] = [];
  if (can(role, "partners", "read") && agreementStatus(db) !== "signed")
    out.push({ code: "agreement_unsigned", message: "Partnership agreement: not signed.", severity: "danger" });
  if (can(role, "rates", "read")) {
    const stale = getStaleDays(db);
    const latest = latestRates(db, "parallel");
    for (const cur of ["SYP", "LBP"]) {
      const r = latest[cur];
      if (!r) out.push({ code: "rate_missing", message: `No parallel market rate for ${cur} yet.`, severity: "warn", params: { currency: cur } });
      else if (daysBetween(r.rate_date, today()) > stale)
        out.push({ code: "rate_stale", message: `The latest parallel ${cur} rate is from ${r.rate_date}.`, severity: "warn", params: { currency: cur, date: r.rate_date } });
    }
  }
  return out;
}

export function registerNumbersRoutes(d: NumbersDeps) {
  const { db, def } = d;
  const tx = <T>(fn: () => T): T => db.transaction(fn)();

  // ---------- documents (photos of receipts and shelves) ----------
  def("POST", "/api/documents", perm("documents", "create"), async (c) => {
    const form = await c.req.parseBody();
    const file = form["file"];
    if (!(file instanceof File)) throw new LedgerError("file_required", "Attach a file.");
    const id = typeof form["id"] === "string" && isUuid(form["id"]) ? form["id"] : newId();
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_DOCUMENT_BYTES) throw new LedgerError("file_size", "Files must be under 8 MB.");
    const mime = sniffMime(buf);
    if (!mime) throw new LedgerError("file_type", "Only JPEG, PNG, WebP photos and PDF files are accepted.");
    const sha = createHash("sha256").update(buf).digest("hex");
    const existing = db.prepare("SELECT sha256 FROM documents WHERE id = ?").get(id) as { sha256: string } | undefined;
    if (existing) {
      if (existing.sha256 !== sha) throw new LedgerError("conflict", "A different file already uses this id.");
      return c.json({ id, duplicate: true });
    }
    const linkedTable = typeof form["linked_table"] === "string" && /^[a-z_]{1,40}$/.test(form["linked_table"]) ? form["linked_table"] : null;
    const linkedId = typeof form["linked_id"] === "string" && isUuid(form["linked_id"]) ? form["linked_id"] : null;
    const u = d.user(c);
    tx(() => {
      db.prepare("INSERT INTO documents (id, sha256, mime, size_bytes, original_name, data, linked_table, linked_id, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)").run(
        id,
        sha,
        mime,
        buf.length,
        file.name.slice(0, 200),
        Buffer.from(buf),
        linkedTable,
        linkedId,
        nowIso(),
        u.id,
      );
      writeAudit(db, { userId: u.id, action: "create", entity: "documents", entityId: id, after: { mime, size: buf.length, sha256: sha, linkedTable, linkedId }, requestId: d.requestId(c) });
    });
    return c.json({ id, duplicate: false });
  });

  def("GET", "/api/documents/:id", perm("documents", "read"), (c) => {
    const id = c.req.param("id") ?? "";
    const doc = db.prepare("SELECT mime, data, deleted_at, created_by FROM documents WHERE id = ?").get(id) as { mime: string; data: Buffer; deleted_at: string | null; created_by: string | null } | undefined;
    if (!doc || doc.deleted_at) return c.json({ error: "not_found", message: "Document not found." }, 404);
    const u = d.user(c);
    // Staff see only what they uploaded and the field photos of their work (receipts, price photos), not
    // the agreement or journal attachments.
    if (u.role === "staff" && doc.created_by !== u.id) {
      const field =
        db.prepare("SELECT 1 FROM expenses WHERE receipt_doc_id = ? AND deleted_at IS NULL").get(id) || db.prepare("SELECT 1 FROM market_prices WHERE photo_doc_id = ? AND deleted_at IS NULL").get(id);
      if (!field) return c.json({ error: "not_found", message: "Document not found." }, 404);
    }
    return new Response(new Uint8Array(doc.data), {
      headers: {
        "content-type": doc.mime,
        "cache-control": "private, max-age=86400",
        "content-disposition": doc.mime === "application/pdf" ? "attachment" : "inline",
        "x-content-type-options": "nosniff",
      },
    });
  });

  // ---------- settings ----------
  def("GET", "/api/settings/numbers", { kind: "self" }, (c) => c.json({ staleDays: getStaleDays(db) }));
  def("PATCH", "/api/settings/numbers", perm("settings", "update"), async (c) => {
    const b = await d.body(c, z.object({ staleDays: z.number().int().min(1).max(365) }));
    const u = d.user(c);
    tx(() => {
      db.prepare("INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES ('numbers.stale_days', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by").run(
        JSON.stringify(b.staleDays),
        nowIso(),
        u.id,
      );
      writeAudit(db, { userId: u.id, action: "update", entity: "settings", entityId: "numbers.stale_days", after: b, requestId: d.requestId(c) });
    });
    return c.json({ staleDays: b.staleDays });
  });

  // ---------- cash accounts ----------
  const METHOD_CURRENCY: Partial<Record<string, Currency[]>> = { cash_usd: ["USD"], cash_syp: ["SYP", "SYP_OLD"], cash_lbp: ["LBP"] };
  def("POST", "/api/cash-accounts", perm("cash", "create"), async (c) => {
    const b = await d.body(
      c,
      z.object({
        name: z.string().trim().min(1).max(120),
        name_ar: z.string().trim().max(120).nullable().optional(),
        method: z.enum(CASH_METHODS),
        currency: z.enum(CURRENCY_CODES as [Currency, ...Currency[]]),
        holder_user_id: z.string().nullable().optional(),
        notes: z.string().max(2000).nullable().optional(),
      }),
    );
    const allowed = METHOD_CURRENCY[b.method];
    if (allowed && !allowed.includes(b.currency)) throw new LedgerError("currency_mismatch", `A ${b.method} account holds ${allowed.join(" or ")}.`);
    if (b.holder_user_id && !db.prepare("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL").get(b.holder_user_id)) throw new LedgerError("invalid", "Holder not found.");
    const row = tx(() => createCashAccount(db, d.user(c), b));
    return c.json({ cashAccount: row });
  });

  def("PATCH", "/api/cash-accounts/:id", perm("cash", "update"), async (c) => {
    const b = await d.body(
      c,
      z.object({
        name: z.string().trim().min(1).max(120).optional(),
        name_ar: z.string().trim().max(120).nullable().optional(),
        holder_user_id: z.string().nullable().optional(),
        active: z.boolean().optional(),
        notes: z.string().max(2000).nullable().optional(),
      }),
    );
    const id = c.req.param("id") ?? "";
    const before = getCashAccount(db, id);
    const u = d.user(c);
    tx(() => {
      const next = {
        name: b.name ?? before.name,
        name_ar: b.name_ar === undefined ? before.name_ar : b.name_ar,
        holder_user_id: b.holder_user_id === undefined ? before.holder_user_id : b.holder_user_id,
        active: b.active === undefined ? before.active : b.active ? 1 : 0,
        notes: b.notes === undefined ? (before as unknown as { notes: string | null }).notes : b.notes,
      };
      db.prepare("UPDATE cash_accounts SET name=?, name_ar=?, holder_user_id=?, active=?, notes=?, version = version + 1, server_seq = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(
        next.name,
        next.name_ar,
        next.holder_user_id,
        next.active,
        next.notes,
        nextSeq(db),
        nowIso(),
        u.id,
        id,
      );
      writeAudit(db, { userId: u.id, action: "update", entity: "cash_accounts", entityId: id, before, after: b, requestId: d.requestId(c) });
    });
    return c.json({ cashAccount: getCashAccount(db, id) });
  });

  /** Cash by account and currency, valued in USD at the latest rate of the chosen type (rate date shown). */
  def("GET", "/api/money/summary", perm("cash", "read"), (c) => {
    const rateType = RATE_TYPES.includes(c.req.query("rateType") as never) ? (c.req.query("rateType") as string) : "parallel";
    const bal = balances(db);
    const byAcc = new Map(bal.map((b) => [b.id, b]));
    const rates = latestRates(db, rateType);
    const stale = getStaleDays(db);
    const accounts = (db.prepare("SELECT * FROM cash_accounts WHERE deleted_at IS NULL AND is_demo = 0 ORDER BY name").all() as { id: string; name: string; name_ar: string | null; method: string; currency: Currency; account_id: string; active: number }[]).map(
      (a) => {
        const b = byAcc.get(a.account_id);
        const amount = b?.by_currency[a.currency] ?? 0;
        let usdAtRate: number | null = amount;
        let rate: (typeof rates)[string] = null;
        if (a.currency !== BASE) {
          rate = rates[a.currency] ?? null;
          usdAtRate = rate ? Math.sign(amount) * toUsdMinor(Math.abs(amount), rate.rate) : null;
        }
        return { ...a, amount, bookUsd: b?.balance_usd ?? 0, usdAtRate, rate, rateStale: rate ? daysBetween(rate.rate_date, today()) > stale : null };
      },
    );
    const transit = bal.find((b) => b.system_key === "money_in_transit");
    const month = today().slice(0, 7);
    const pl = profitAndLoss(db, `${month}-01`, today());
    return c.json({
      rateType,
      staleDays: stale,
      rates,
      accounts,
      totalUsdAtRate: accounts.some((a) => a.usdAtRate === null) ? null : accounts.reduce((s, a) => s + (a.usdAtRate ?? 0), 0),
      missingRateFor: [...new Set(accounts.filter((a) => a.usdAtRate === null).map((a) => a.currency))],
      inTransit: { bookUsd: transit?.balance_usd ?? 0, byCurrency: transit?.by_currency ?? {} },
      // Profit and loss figures are for roles that may read the books.
      monthToDate: can(d.user(c).role, "ledger", "read") ? { from: `${month}-01`, to: today(), expenses: pl.expenses, revenue: pl.revenue, net: pl.netIncome } : null,
      agreement: agreementStatus(db),
    });
  });

  // ---------- transfers ----------
  def("GET", "/api/transfers", perm("cash", "read"), (c) => c.json({ transfers: db.prepare("SELECT * FROM transfers WHERE is_demo = 0 ORDER BY sent_on DESC, created_at DESC LIMIT 200").all() }));

  def("POST", "/api/transfers", perm("cash", "create"), async (c) => {
    const b = await d.body(
      c,
      z.object({
        from_cash_account_id: z.string().uuid(),
        to_cash_account_id: z.string().uuid(),
        amount_minor: z.number().int().positive().max(1e13),
        send_rate_id: z.string().uuid().nullable().optional(),
        sent_on: date,
        via: z.string().trim().max(120).nullable().optional(),
        note: z.string().max(1000).nullable().optional(),
      }),
    );
    return c.json({ transfer: tx(() => sendTransfer(db, d.user(c), b)) });
  });

  def("POST", "/api/transfers/:id/receive", perm("cash", "create"), async (c) => {
    const b = await d.body(
      c,
      z.object({ received_amount_minor: z.number().int().positive().max(1e13), received_on: date, receive_rate_id: z.string().uuid().nullable().optional(), source_who: z.string().max(200).nullable().optional() }),
    );
    return c.json({ transfer: tx(() => receiveTransfer(db, d.user(c), c.req.param("id") ?? "", b)) });
  });

  def("POST", "/api/transfers/:id/reverse-receipt", perm("cash", "update"), async (c) => {
    const u = d.user(c);
    if (!isOwner(u.role)) throw new LedgerError("forbidden", "Only the Owner can undo a confirmed receipt.");
    const b = await d.body(c, z.object({ reason: z.string().trim().min(3).max(500) }));
    return c.json({ transfer: tx(() => reverseTransferReceipt(db, u, c.req.param("id") ?? "", b.reason)) });
  });

  def("POST", "/api/transfers/:id/cancel", perm("cash", "create"), async (c) => {
    const b = await d.body(c, z.object({ reason: z.string().trim().min(3).max(500) }));
    return c.json({ transfer: tx(() => cancelTransfer(db, d.user(c), c.req.param("id") ?? "", b.reason)) });
  });

  // ---------- partners ----------
  def("GET", "/api/partners", perm("partners", "read"), (c) =>
    c.json({
      capital: partnerCapital(db),
      txns: db
        .prepare("SELECT t.*, u.display_name AS partner_name FROM partner_equity_txns t JOIN users u ON u.id = t.partner_user_id WHERE t.is_demo = 0 ORDER BY t.txn_date DESC, t.created_at DESC")
        .all(),
      agreement: db.prepare("SELECT * FROM partnership_agreement WHERE id = 1").get(),
    }),
  );

  def("POST", "/api/partners/txns", perm("partners", "create"), async (c) => {
    const b = await d.body(
      c,
      z.object({
        partner_user_id: z.string().min(1),
        kind: z.enum(["contribution", "draw"]),
        txn_date: date,
        cash_account_id: z.string().uuid(),
        amount_minor: z.number().int().positive().max(1e13),
        rate_id: z.string().uuid().nullable().optional(),
        note: z.string().max(1000).nullable().optional(),
      }),
    );
    return c.json({ id: tx(() => recordPartnerTxn(db, d.user(c), b)) });
  });

  def("POST", "/api/partners/txns/:id/reverse", perm("partners", "update"), async (c) => {
    const b = await d.body(c, z.object({ reason: z.string().trim().min(3).max(500) }));
    tx(() => reversePartnerTxn(db, d.user(c), c.req.param("id") ?? "", b.reason));
    return c.json({ ok: true });
  });

  def("PATCH", "/api/partners/agreement", perm("partners", "update"), async (c) => {
    const text = z.string().max(4000).nullable().optional();
    const b = await d.body(
      c,
      z.object({
        status: z.enum(["none", "draft", "lawyer_review", "signed"]).optional(),
        signed_on: date.nullable().optional(),
        document_id: z.string().uuid().nullable().optional(),
        lawyer: z.string().max(200).nullable().optional(),
        capital_terms: text,
        profit_split: text,
        roles: text,
        decision_rights: text,
        dispute_resolution: text,
        exit_terms: text,
      }),
    );
    const before = db.prepare("SELECT * FROM partnership_agreement WHERE id = 1").get() as Record<string, unknown>;
    const next = { ...before };
    for (const [k, v] of Object.entries(b)) if (v !== undefined) next[k] = v;
    if (next.status === "signed") {
      if (!next.signed_on) throw new LedgerError("signed_on_required", "Enter the date the agreement was signed.");
      if (!next.document_id) throw new LedgerError("document_required", "Attach the signed agreement before marking it signed.");
      for (const k of ["capital_terms", "profit_split", "roles", "decision_rights", "dispute_resolution", "exit_terms"])
        if (!String(next[k] ?? "").trim()) throw new LedgerError("terms_required", "Record the key terms (capital, profit split, roles, decision rights, disputes, exit) before marking it signed.");
    }
    if (next.document_id && !db.prepare("SELECT 1 FROM documents WHERE id = ?").get(next.document_id)) throw new LedgerError("invalid", "Upload the document first.");
    const u = d.user(c);
    tx(() => {
      db.prepare(
        "UPDATE partnership_agreement SET status=?, signed_on=?, document_id=?, lawyer=?, capital_terms=?, profit_split=?, roles=?, decision_rights=?, dispute_resolution=?, exit_terms=?, updated_at=?, updated_by=? WHERE id = 1",
      ).run(
        next.status,
        next.signed_on ?? null,
        next.document_id ?? null,
        next.lawyer ?? null,
        next.capital_terms ?? null,
        next.profit_split ?? null,
        next.roles ?? null,
        next.decision_rights ?? null,
        next.dispute_resolution ?? null,
        next.exit_terms ?? null,
        nowIso(),
        u.id,
      );
      writeAudit(db, { userId: u.id, action: "update", entity: "partnership_agreement", entityId: "1", before, after: b, requestId: d.requestId(c) });
    });
    return c.json({ agreement: db.prepare("SELECT * FROM partnership_agreement WHERE id = 1").get() });
  });

  // ---------- ledger ----------
  def("GET", "/api/ledger/accounts", perm("ledger", "read"), (c) => c.json({ accounts: balances(db, { to: c.req.query("asOf") || undefined }) }));

  def("GET", "/api/ledger/entries", perm("ledger", "read"), (c) => {
    const from = c.req.query("from");
    const to = c.req.query("to");
    const account = c.req.query("account");
    const where = ["1 = 1"];
    const args: unknown[] = [];
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      where.push("e.entry_date >= ?");
      args.push(from);
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      where.push("e.entry_date <= ?");
      args.push(to);
    }
    if (account) {
      where.push("EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND l.account_id = ?)");
      args.push(account);
    }
    const entries = db.prepare(`SELECT e.*, (SELECT id FROM journal_entries r WHERE r.reverses_entry_id = e.id) AS reversed_by FROM journal_entries e WHERE ${where.join(" AND ")} ORDER BY e.entry_no DESC LIMIT 300`).all(...args) as {
      id: string;
    }[];
    const lines = db.prepare("SELECT l.*, a.code, a.name_en, a.name_ar FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = ? ORDER BY l.line_no");
    return c.json({ entries: entries.map((e) => ({ ...e, lines: lines.all(e.id) })) });
  });

  def("GET", "/api/ledger/entries/:id", perm("ledger", "read"), (c) => {
    const e = getEntry(db, c.req.param("id") ?? "");
    if (!e) return c.json({ error: "not_found", message: "Entry not found." }, 404);
    return c.json({ entry: e });
  });

  def("POST", "/api/ledger/entries", perm("ledger", "create"), async (c) => {
    const u = d.user(c);
    if (!isOwner(u.role)) throw new LedgerError("forbidden", "Only the Owner can post manual journal entries.");
    const b = await d.body(
      c,
      z.object({
        entry_date: date,
        memo: z.string().trim().min(5).max(1000),
        attachment_doc_id: z.string().uuid(),
        lines: z
          .array(
            z.object({
              account_id: z.string().uuid(),
              side: z.enum(["debit", "credit"]),
              currency: z.enum(CURRENCY_CODES as [Currency, ...Currency[]]),
              amount_minor: z.number().int().min(0).max(1e13),
              rate_id: z.string().uuid().nullable().optional(),
              party_id: z.string().uuid().nullable().optional(),
              memo: z.string().max(500).nullable().optional(),
            }),
          )
          .min(2)
          .max(50),
      }),
    );
    if (!db.prepare("SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NULL").get(b.attachment_doc_id)) throw new LedgerError("document_required", "A manual entry needs an attachment. Upload it first.");
    const r = tx(() => {
      const posted = postEntry(db, u, {
        entryDate: b.entry_date,
        memo: b.memo,
        kind: "manual",
        attachmentDocId: b.attachment_doc_id,
        lines: b.lines.map((l) => ({ accountId: l.account_id, side: l.side, currency: l.currency, amountMinor: l.amount_minor, rateId: l.rate_id ?? null, partyId: l.party_id ?? null, memo: l.memo ?? null })),
      });
      writeAudit(db, { userId: u.id, action: "journal.manual", entity: "journal_entries", entityId: posted.id, after: b, requestId: d.requestId(c) });
      return posted;
    });
    return c.json(r);
  });

  def("POST", "/api/ledger/entries/:id/reverse", perm("ledger", "create"), async (c) => {
    const b = await d.body(c, z.object({ reason: z.string().trim().min(3).max(500), date: date.optional() }));
    const e = getEntry(db, c.req.param("id") ?? "");
    if (!e) throw new LedgerError("not_found", "Entry not found.");
    // Entries made by an action (expense, transfer, partner) are corrected from that record so the two stay in step.
    if (e.kind !== "manual" && e.kind !== "opening") throw new LedgerError("use_source", "Correct this from its source record (the expense, transfer or partner transaction).");
    const u = d.user(c);
    if (!isOwner(u.role)) throw new LedgerError("forbidden", "Only the Owner can reverse a manual journal entry.");
    if (b.date && b.date < e.entry_date) throw new LedgerError("invalid_date", "A reversal cannot be dated before the entry it reverses.");
    const r = tx(() => {
      const posted = reverseEntry(db, u, e.id, { date: b.date, memo: `Reversal of entry ${e.entry_no}: ${b.reason}` });
      writeAudit(db, { userId: u.id, action: "journal.reverse", entity: "journal_entries", entityId: e.id, after: { reason: b.reason, reversal: posted.id }, requestId: d.requestId(c) });
      return posted;
    });
    return c.json(r);
  });

  def("GET", "/api/ledger/periods", perm("ledger", "read"), (c) => c.json({ periods: db.prepare("SELECT * FROM fiscal_periods ORDER BY id DESC").all() }));

  def("POST", "/api/ledger/periods/:id/status", perm("ledger", "update"), async (c) => {
    const b = await d.body(c, z.object({ status: z.enum(["open", "closed", "locked"]) }));
    const u = d.user(c);
    tx(() => {
      setPeriodStatus(db, u, c.req.param("id") ?? "", b.status);
      writeAudit(db, { userId: u.id, action: `period.${b.status}`, entity: "fiscal_periods", entityId: c.req.param("id") ?? "", requestId: d.requestId(c) });
    });
    return c.json({ ok: true });
  });

  // ---------- reports (USD; demo excluded) ----------
  def("GET", "/api/reports/trial-balance", perm("ledger", "read"), (c) => c.json(trialBalance(db, c.req.query("asOf") || undefined)));
  def("GET", "/api/reports/pnl", perm("ledger", "read"), (c) => {
    const from = c.req.query("from") ?? `${today().slice(0, 7)}-01`;
    const to = c.req.query("to") ?? today();
    if (!date.safeParse(from).success || !date.safeParse(to).success) throw new LedgerError("invalid_date", "Dates must be YYYY-MM-DD.");
    return c.json(profitAndLoss(db, from, to));
  });
  def("GET", "/api/reports/balance-sheet", perm("ledger", "read"), (c) => {
    const asOf = c.req.query("asOf") ?? today();
    if (!date.safeParse(asOf).success) throw new LedgerError("invalid_date", "Date must be YYYY-MM-DD.");
    return c.json(balanceSheet(db, asOf));
  });
  def("GET", "/api/reports/invariants", perm("ledger", "read"), (c) => c.json({ problems: checkInvariants(db) }));
}
