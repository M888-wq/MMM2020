import { z } from "zod";
import { searchKey, normalizePhone } from "../../../shared/text.js";
import { ADVISOR_KINDS, CHANNELS, PARTY_TYPES, SALES_STAGES, SUPPLIER_STAGES, VISIT_OUTCOMES, type WritableEntity, type SyncEntity } from "../../../shared/sync.js";
import type { Resource } from "../../../shared/permissions.js";
import type { UserRow } from "../auth/service.js";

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
