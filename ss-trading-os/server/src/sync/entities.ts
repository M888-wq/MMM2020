import { z } from "zod";
import { searchKey, normalizePhone } from "../../../shared/text.js";
import { ADVISOR_KINDS, CHANNELS, PARTY_TYPES, SALES_STAGES, SUPPLIER_STAGES, VISIT_OUTCOMES, type WritableEntity, type SyncEntity } from "../../../shared/sync.js";
import type { Resource } from "../../../shared/permissions.js";
import type { UserRow } from "../auth/service.js";
import type { DB } from "../db/connection.js";
import { MARKETS, PRICE_LEVELS, PRODUCT_CATEGORIES } from "../../../shared/sync.js";
import { CURRENCY_CODES, FOREIGN_CURRENCIES, RATE_TYPES, SOURCE_TYPES, midRate, normalizeRate, parseRate, provenanceProblems, type Provenance } from "../../../shared/money.js";
import { syncExpensePosting, type ExpenseRow } from "../accounting/posting.js";

const str = (max: number) => z.string().trim().max(max);
const optStr = (max: number) => str(max).nullable().optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const iso = z.string().datetime({ offset: true });
const id = z.string().uuid();
const bool01 = z.union([z.boolean(), z.literal(0), z.literal(1)]).transform((v) => (v === true || v === 1 ? 1 : 0));

export interface EntitySpec {
  table: string;
  resource: Resource;
  /** Full schema for creating; updates use the partial version. */
  create: z.ZodObject<z.ZodRawShape>;
  /** Columns written from the parsed data (in this order). */
  columns: string[];
  json: string[];
  /** Server computed columns, recalculated on every write from the merged row. */
  computed?: (row: Record<string, unknown>) => Record<string, unknown>;
  /** Extra rule: may this user change this existing row? Returns an error message or null. */
  canModify?: (existing: Record<string, unknown>, user: UserRow) => string | null;
  /** Default values on create. */
  defaults?: (user: UserRow) => Record<string, unknown>;
  /** Rule over the merged row before it is written. Returns an error message or null. */
  guard?: (db: DB, merged: Record<string, unknown>, existing: Record<string, unknown> | undefined, user: UserRow) => string | null;
  /** Rule before a delete. Returns an error message or null. */
  guardDelete?: (db: DB, existing: Record<string, unknown>) => string | null;
  /** Runs in the same transaction after the write (for example posting to the ledger). May throw a LedgerError. */
  after?: (db: DB, user: UserRow, id: string, before: Record<string, unknown> | undefined, deleted: boolean) => void;
}

const rateStr = z
  .string()
  .trim()
  .max(24)
  .refine((v) => parseRate(v) !== null, "must be a positive number with at most 8 decimals");
const amountMinor = z.number().int().positive().max(1e13);
const provenanceShape = {
  source_type: z.enum(SOURCE_TYPES),
  source_url: z.string().trim().url().max(500).nullable().optional(),
  source_date: date.nullable().optional(),
  source_who: optStr(200),
  source_note: optStr(1000),
};
function provenanceGuard(merged: Record<string, unknown>): string | null {
  const missing = provenanceProblems(merged as unknown as Provenance);
  return missing.length ? `Provenance incomplete for ${merged.source_type}: ${missing.join(", ")} required.` : null;
}
/** Only the creator may change a record unless the role can approve (Owner, Partner). */
const ownOrSenior = (existing: Record<string, unknown>, user: UserRow) =>
  existing.created_by === user.id || user.role === "owner" || user.role === "partner" ? null : "Only the person who entered this (or the Owner or Partner) can change it.";

const brandShape = {
  name: str(120).min(1),
  name_ar: optStr(120),
  origin_country: optStr(80),
  is_reference_competitor: bool01.optional(),
  notes: optStr(2000),
};

const productShape = {
  brand_id: id.nullable().optional(),
  name: str(200).min(1),
  name_ar: optStr(200),
  sku: optStr(80),
  category: z.enum(PRODUCT_CATEGORIES).optional(),
  viscosity: optStr(40),
  spec: optStr(300),
  pack_size: optStr(40),
  unit: optStr(40),
  units_per_carton: z.number().int().positive().max(10000).nullable().optional(),
  barcode: optStr(64),
  hs_code: optStr(20),
  notes: optStr(2000),
  active: bool01.optional(),
};

const marketPriceShape = {
  product_id: id.nullable().optional(),
  item_text: optStr(200),
  market: z.enum(MARKETS),
  price_level: z.enum(PRICE_LEVELS),
  amount_minor: amountMinor,
  currency: z.enum(CURRENCY_CODES as [string, ...string[]]),
  unit: str(40).min(1),
  outlet_party_id: id.nullable().optional(),
  outlet_text: optStr(200),
  photo_doc_id: id.nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  confidence: z.enum(["low", "medium", "high"]).optional(),
  observed_on: date,
  ...provenanceShape,
  notes: optStr(2000),
};

const exchangeRateShape = {
  rate_date: date,
  quote: z.enum(FOREIGN_CURRENCIES as [string, ...string[]]),
  rate_type: z.enum(RATE_TYPES),
  buy: rateStr.nullable().optional(),
  sell: rateStr.nullable().optional(),
  ...provenanceShape,
  notes: optStr(1000),
};

const expenseShape = {
  expense_date: date,
  category_id: id,
  cash_account_id: id,
  amount_minor: amountMinor,
  currency: z.enum(CURRENCY_CODES as [string, ...string[]]),
  rate_id: id.nullable().optional(),
  payee_party_id: id.nullable().optional(),
  payee_text: optStr(200),
  receipt_doc_id: id.nullable().optional(),
  description: str(500).min(1),
};

const RATE_LOCKED_FIELDS = ["rate_date", "quote", "rate_type", "buy", "sell", "source_type", "source_url", "source_date", "source_who", "source_note"];
function rateInUse(db: DB, rateId: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM journal_lines WHERE rate_id = ? LIMIT 1").get(rateId) ||
      db.prepare("SELECT 1 FROM expenses WHERE rate_id = ? AND deleted_at IS NULL LIMIT 1").get(rateId) ||
      db.prepare("SELECT 1 FROM transfers WHERE send_rate_id = ? OR receive_rate_id = ? LIMIT 1").get(rateId, rateId),
  );
}

const taskShape = {
  title: str(500).min(1),
  notes: optStr(5000),
  status: z.enum(["open", "done", "cancelled"]).optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  due_date: date.nullable().optional(),
  owner_user_id: z.string().nullable().optional(),
  linked_table: optStr(64),
  linked_id: optStr(64),
};

const phoneList = z.array(str(40).min(3)).max(10);

const partyShape = {
  legal_name: str(300).min(1),
  trade_name: optStr(300),
  name_ar: optStr(300),
  types: z.array(z.enum(PARTY_TYPES)).min(1).max(PARTY_TYPES.length),
  advisor_kind: z.enum(ADVISOR_KINDS).nullable().optional(),
  country: optStr(80),
  city: optStr(80),
  area: optStr(120),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  phones: phoneList.optional(),
  whatsapp: optStr(40),
  email: z.string().trim().email().max(200).nullable().optional(),
  website: optStr(300),
  preferred_language: z.enum(["ar", "en"]).nullable().optional(),
  preferred_channel: z.enum(["whatsapp", "call", "visit", "email"]).nullable().optional(),
  how_met: optStr(500),
  referred_by_party_id: id.nullable().optional(),
  owner_user_id: z.string().nullable().optional(),
  tags: z.array(str(40).min(1)).max(20).optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  status: z.enum(["active", "inactive", "archived"]).optional(),
  sales_stage: z.enum(SALES_STAGES).nullable().optional(),
  supplier_stage: z.enum(SUPPLIER_STAGES).nullable().optional(),
  lost_reason: optStr(500),
  notes: optStr(5000),
};

const contactShape = {
  party_id: id,
  name: str(200).min(1),
  name_ar: optStr(200),
  role: optStr(120),
  phones: phoneList.optional(),
  whatsapp: optStr(40),
  is_decision_maker: bool01.optional(),
  notes: optStr(2000),
};

const interactionShape = {
  party_id: id,
  contact_id: id.nullable().optional(),
  channel: z.enum(CHANNELS),
  occurred_at: iso,
  summary: str(4000).min(1),
  outcome: optStr(500),
  next_step: optStr(500),
  next_step_due: date.nullable().optional(),
  template_key: optStr(64),
};

const visitShape = {
  party_id: id,
  planned_for: date.nullable().optional(),
  status: z.enum(["planned", "done", "skipped"]).optional(),
  checked_in_at: iso.nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  outcome: z.enum(VISIT_OUTCOMES).nullable().optional(),
  samples_given: optStr(500),
  notes: optStr(4000),
  interaction_id: id.nullable().optional(),
};

const commentShape = {
  record_table: z.enum(["parties", "tasks", "interactions", "visits", "registrations", "screenings"]),
  record_id: z.string().min(1).max(64),
  body: str(4000).min(1),
  mentions: z.array(z.string().max(64)).max(10).optional(),
  is_handoff: bool01.optional(),
};

export const ENTITIES: Record<WritableEntity, EntitySpec> = {
  brands: {
    table: "brands",
    resource: "catalog",
    create: z.object(brandShape).strict(),
    columns: Object.keys(brandShape),
    json: [],
    defaults: () => ({ is_reference_competitor: 0 }),
  },
  products: {
    table: "products",
    resource: "catalog",
    create: z.object(productShape).strict(),
    columns: Object.keys(productShape),
    json: [],
    defaults: () => ({ category: "engine_oil", active: 1 }),
  },
  market_prices: {
    table: "market_prices",
    resource: "catalog",
    create: z.object(marketPriceShape).strict(),
    columns: Object.keys(marketPriceShape),
    json: [],
    defaults: () => ({ confidence: "medium" }),
    canModify: ownOrSenior,
    guard: (_db, m) => {
      if (!m.product_id && !(typeof m.item_text === "string" && m.item_text.trim())) return "Choose a product or type what the item is.";
      return provenanceGuard(m);
    },
  },
  exchange_rates: {
    table: "exchange_rates",
    resource: "rates",
    create: z.object(exchangeRateShape).strict(),
    columns: Object.keys(exchangeRateShape),
    json: [],
    canModify: ownOrSenior,
    computed: (r) => {
      const buy = normalizeRate(r.buy as string | null);
      const sell = normalizeRate(r.sell as string | null);
      return { buy, sell, rate: midRate(buy, sell) };
    },
    guard: (db, m, existing) => {
      if (!m.buy && !m.sell) return "Enter a buy rate, a sell rate, or both.";
      const changed = (f: string) => (f === "buy" || f === "sell" ? normalizeRate(m[f] as string | null) !== normalizeRate(existing?.[f] as string | null) : m[f] !== existing?.[f]);
      if (existing && RATE_LOCKED_FIELDS.some(changed) && rateInUse(db, existing.id as string))
        return "This rate is already used in the books. Enter a new rate instead of changing it.";
      return provenanceGuard(m);
    },
    guardDelete: (db, existing) => (rateInUse(db, existing.id as string) ? "This rate is used in the books and cannot be deleted." : null),
  },
  expenses: {
    table: "expenses",
    resource: "expenses",
    create: z.object(expenseShape).strict(),
    columns: Object.keys(expenseShape),
    json: [],
    canModify: ownOrSenior,
    guard: (_db, m) => (m.currency !== "USD" && !m.rate_id ? `A ${m.currency as string} expense needs an exchange rate. No rate is ever assumed.` : null),
    after: (db, user, id, before, deleted) => syncExpensePosting(db, user, id, before as unknown as ExpenseRow | undefined, deleted),
  },
  tasks: {
    table: "tasks",
    resource: "tasks",
    create: z.object(taskShape).strict(),
    columns: Object.keys(taskShape),
    json: [],
    defaults: (u) => ({ status: "open", priority: "normal", owner_user_id: u.id }),
  },
  parties: {
    table: "parties",
    resource: "parties",
    create: z.object(partyShape).strict(),
    columns: Object.keys(partyShape),
    json: ["types", "phones", "tags"],
    defaults: (u) => ({ phones: [], tags: [], status: "active", owner_user_id: u.id }),
    computed: (r) => ({
      name_key: searchKey([r.legal_name, r.trade_name, r.name_ar].filter(Boolean).join(" ")),
      phone_keys: JSON.stringify(
        [...new Set([...(asArray(r.phones) as string[]), r.whatsapp as string | null].filter((p): p is string => Boolean(p)).map(normalizePhone).filter(Boolean))],
      ),
    }),
  },
  contacts: {
    table: "contacts",
    resource: "parties",
    create: z.object(contactShape).strict(),
    columns: Object.keys(contactShape),
    json: ["phones"],
    defaults: () => ({ phones: [], is_decision_maker: 0 }),
  },
  interactions: {
    table: "interactions",
    resource: "interactions",
    create: z.object(interactionShape).strict(),
    columns: Object.keys(interactionShape),
    json: [],
  },
  visits: {
    table: "visits",
    resource: "interactions",
    create: z.object(visitShape).strict(),
    columns: Object.keys(visitShape),
    json: [],
    defaults: () => ({ status: "planned" }),
  },
  comments: {
    table: "comments",
    resource: "interactions",
    create: z.object(commentShape).strict(),
    columns: Object.keys(commentShape),
    json: ["mentions"],
    defaults: () => ({ mentions: [], is_handoff: 0 }),
    canModify: (existing, user) => (existing.created_by === user.id ? null : "Only the author can change a comment."),
  },
};

/** Which permission a pull of each entity needs. */
export const PULL_RESOURCE: Record<SyncEntity, Resource> = {
  tasks: "tasks",
  parties: "parties",
  contacts: "parties",
  interactions: "interactions",
  visits: "interactions",
  comments: "interactions",
  whatsapp_templates: "templates",
  screenings: "screenings",
  brands: "catalog",
  products: "catalog",
  market_prices: "catalog",
  exchange_rates: "rates",
  expenses: "expenses",
  cash_accounts: "cash",
  expense_categories: "expenses",
};

export function asArray(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  return [];
}
