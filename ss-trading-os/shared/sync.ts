import type { Currency, RateType, SourceType } from "./money.js";

/** Wire format shared by the PWA outbox and the server sync endpoint (ADR-006). */

/** Entities the app can create and edit offline. */
export const WRITABLE_ENTITIES = ["tasks", "parties", "contacts", "interactions", "visits", "comments", "brands", "products", "market_prices", "exchange_rates", "expenses"] as const;
/** Entities the app receives offline but only changes through online screens. */
export const READONLY_ENTITIES = ["whatsapp_templates", "screenings", "cash_accounts", "expense_categories"] as const;
export const SYNC_ENTITIES = [...WRITABLE_ENTITIES, ...READONLY_ENTITIES] as const;

export type WritableEntity = (typeof WRITABLE_ENTITIES)[number];
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

/** Columns stored as JSON text on the server and as arrays in the app. */
export const JSON_FIELDS: Partial<Record<SyncEntity, string[]>> = {
  parties: ["types", "phones", "tags", "phone_keys"],
  contacts: ["phones"],
  comments: ["mentions"],
  screenings: ["query_used", "candidates"],
};

export interface SyncOp {
  /** Unique per change. Retrying the same op never applies it twice. */
  idempotencyKey: string;
  entity: WritableEntity;
  op: "upsert" | "delete";
  /** Record id, a UUIDv7 generated on the client. */
  id: string;
  /** The version the client last saw; null when creating. */
  baseVersion: number | null;
  data?: Record<string, unknown>;
  clientTs: string;
}

export type SyncOpResult =
  | { idempotencyKey: string; status: "applied"; id: string; version: number; overwrote: boolean }
  | { idempotencyKey: string; status: "duplicate"; id: string; version: number }
  | { idempotencyKey: string; status: "rejected"; id: string; code: string; message: string };

export interface PushRequest {
  ops: SyncOp[];
}
export interface PushResponse {
  results: SyncOpResult[];
}

export interface BaseRecord {
  id: string;
  version: number;
  server_seq: number;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
  deleted_at: string | null;
  is_demo: number;
}

export interface TaskRecord extends BaseRecord {
  title: string;
  notes: string | null;
  status: "open" | "done" | "cancelled";
  priority: "low" | "normal" | "high";
  due_date: string | null;
  owner_user_id: string | null;
  linked_table: string | null;
  linked_id: string | null;
}

export const PARTY_TYPES = ["supplier", "customer", "prospect", "carrier", "contractor", "employee", "advisor", "payment_intermediary", "official_body", "competitor"] as const;
export type PartyType = (typeof PARTY_TYPES)[number];
export const SALES_STAGES = ["lead", "contacted", "visited", "sample_given", "quote_sent", "first_order", "repeat_customer", "lost"] as const;
export const SUPPLIER_STAGES = ["identified", "contacted", "price_list_received", "authorization_verified", "screened", "approved", "active", "rejected"] as const;
/** Supplier stages that need a clear OFAC screening and an Owner or Partner (enforced by the server, shown by the board). */
export const STAGES_NEEDING_CLEAR_SCREENING: ReadonlySet<string> = new Set(["screened", "approved", "active"]);
export const CHANNELS = ["call", "whatsapp", "visit", "email", "meeting", "note"] as const;
export const VISIT_OUTCOMES = ["interested", "follow_up", "sample_given", "order", "not_interested", "not_available"] as const;
export const ADVISOR_KINDS = ["lawyer", "customs_broker", "sanctions_attorney", "cpa", "other"] as const;

export interface PartyRecord extends BaseRecord {
  legal_name: string;
  trade_name: string | null;
  name_ar: string | null;
  types: PartyType[];
  advisor_kind: (typeof ADVISOR_KINDS)[number] | null;
  country: string | null;
  city: string | null;
  area: string | null;
  lat: number | null;
  lng: number | null;
  phones: string[];
  whatsapp: string | null;
  email: string | null;
  website: string | null;
  preferred_language: "ar" | "en" | null;
  preferred_channel: "whatsapp" | "call" | "visit" | "email" | null;
  how_met: string | null;
  referred_by_party_id: string | null;
  owner_user_id: string | null;
  tags: string[];
  rating: number | null;
  status: "active" | "inactive" | "archived";
  sales_stage: (typeof SALES_STAGES)[number] | null;
  supplier_stage: (typeof SUPPLIER_STAGES)[number] | null;
  lost_reason: string | null;
  notes: string | null;
  name_key: string;
  phone_keys: string[];
}

export interface ContactRecord extends BaseRecord {
  party_id: string;
  name: string;
  name_ar: string | null;
  role: string | null;
  phones: string[];
  whatsapp: string | null;
  is_decision_maker: number;
  notes: string | null;
}

export interface InteractionRecord extends BaseRecord {
  party_id: string;
  contact_id: string | null;
  channel: (typeof CHANNELS)[number];
  occurred_at: string;
  summary: string;
  outcome: string | null;
  next_step: string | null;
  next_step_due: string | null;
  template_key: string | null;
}

export interface VisitRecord extends BaseRecord {
  party_id: string;
  planned_for: string | null;
  status: "planned" | "done" | "skipped";
  checked_in_at: string | null;
  lat: number | null;
  lng: number | null;
  outcome: (typeof VISIT_OUTCOMES)[number] | null;
  samples_given: string | null;
  notes: string | null;
  interaction_id: string | null;
}

export interface CommentRecord extends BaseRecord {
  record_table: string;
  record_id: string;
  body: string;
  mentions: string[];
  is_handoff: number;
}

export interface TemplateRecord extends BaseRecord {
  key: string;
  language: "ar" | "en";
  purpose: string;
  body: string;
}

export interface ScreeningCandidate {
  entNum: number;
  matchedName: string;
  kind: string;
  sdnType: string | null;
  programs: string | null;
  query: string;
  score: number;
}

export interface ScreeningRecord extends BaseRecord {
  party_id: string;
  list_name: string;
  import_id: string;
  query_used: string[];
  result: "no_match" | "possible_match" | "confirmed_match";
  candidates: ScreeningCandidate[];
  decision: "cleared" | "confirmed" | null;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  manual_check_done: number;
  evidence_note: string | null;
  screened_at: string;
  next_due: string;
}

// ---------- Milestone 2: catalog, market, rates, money ----------

export interface ProvenanceFields {
  source_type: SourceType;
  source_url: string | null;
  source_date: string | null;
  source_who: string | null;
  source_note: string | null;
}

export interface BrandRecord extends BaseRecord {
  name: string;
  name_ar: string | null;
  origin_country: string | null;
  is_reference_competitor: number;
  notes: string | null;
}

export const PRODUCT_CATEGORIES = ["engine_oil", "gear_oil", "hydraulic_oil", "grease", "coolant", "brake_fluid", "filter", "battery", "part", "other"] as const;
export interface ProductRecord extends BaseRecord {
  brand_id: string | null;
  name: string;
  name_ar: string | null;
  sku: string | null;
  category: (typeof PRODUCT_CATEGORIES)[number];
  viscosity: string | null;
  spec: string | null;
  pack_size: string | null;
  unit: string | null;
  units_per_carton: number | null;
  barcode: string | null;
  hs_code: string | null;
  notes: string | null;
  active: number;
}

export const MARKETS = ["beirut", "bekaa", "lebanon_other", "damascus_area", "syria_other"] as const;
export const PRICE_LEVELS = ["distributor", "wholesale", "retail", "garage"] as const;
export interface MarketPriceRecord extends BaseRecord, ProvenanceFields {
  product_id: string | null;
  item_text: string | null;
  market: (typeof MARKETS)[number];
  price_level: (typeof PRICE_LEVELS)[number];
  amount_minor: number;
  currency: Currency;
  unit: string;
  outlet_party_id: string | null;
  outlet_text: string | null;
  photo_doc_id: string | null;
  lat: number | null;
  lng: number | null;
  confidence: "low" | "medium" | "high";
  observed_on: string;
  notes: string | null;
}

export interface ExchangeRateRecord extends BaseRecord, ProvenanceFields {
  rate_date: string;
  base: "USD";
  quote: Exclude<Currency, "USD">;
  rate_type: RateType;
  buy: string | null;
  sell: string | null;
  rate: string;
  notes: string | null;
}

export const CASH_METHODS = ["cash_usd", "cash_syp", "cash_lbp", "sham_cash", "bank", "card", "hawala_exchange", "other"] as const;
export interface CashAccountRecord extends BaseRecord {
  name: string;
  name_ar: string | null;
  method: (typeof CASH_METHODS)[number];
  currency: Currency;
  account_id: string;
  holder_user_id: string | null;
  active: number;
  notes: string | null;
}

export interface ExpenseCategoryRecord extends BaseRecord {
  key: string;
  name_en: string;
  name_ar: string;
  account_id: string;
  active: number;
}

export interface ExpenseRecord extends BaseRecord {
  expense_date: string;
  category_id: string;
  cash_account_id: string;
  amount_minor: number;
  currency: Currency;
  rate_id: string | null;
  payee_party_id: string | null;
  payee_text: string | null;
  receipt_doc_id: string | null;
  description: string;
  journal_entry_id: string | null;
}

export interface RecordMap {
  tasks: TaskRecord;
  parties: PartyRecord;
  contacts: ContactRecord;
  interactions: InteractionRecord;
  visits: VisitRecord;
  comments: CommentRecord;
  whatsapp_templates: TemplateRecord;
  screenings: ScreeningRecord;
  brands: BrandRecord;
  products: ProductRecord;
  market_prices: MarketPriceRecord;
  exchange_rates: ExchangeRateRecord;
  expenses: ExpenseRecord;
  cash_accounts: CashAccountRecord;
  expense_categories: ExpenseCategoryRecord;
}

export interface PullResponse {
  cursor: number;
  hasMore: boolean;
  changes: { [K in SyncEntity]?: RecordMap[K][] };
}

export const MAX_OPS_PER_PUSH = 200;

/** Screening status of a party as shown on badges and used by gates (SPEC 6.2). */
export type ScreeningStatus = "unscreened" | "clear" | "review" | "blocked" | "due";

/**
 * `everConfirmed`: any screening of this party ever ended as a confirmed match. That block stays,
 * whatever later screenings say (for example after a rename), until a person records an un-block.
 */
export function screeningStatus(
  latest: Pick<ScreeningRecord, "result" | "decision" | "next_due"> | undefined,
  now = new Date().toISOString(),
  everConfirmed = false,
): ScreeningStatus {
  if (everConfirmed) return "blocked";
  if (!latest) return "unscreened";
  if (latest.result === "confirmed_match" || latest.decision === "confirmed") return "blocked";
  if (latest.result === "possible_match" && !latest.decision) return "review";
  if (latest.next_due <= now) return "due";
  return "clear";
}
