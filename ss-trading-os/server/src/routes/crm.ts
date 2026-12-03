import type { Context, Hono } from "hono";
import { z } from "zod";
import type { DB } from "../db/connection.js";
import type { Policy, RouteDef } from "../app.js";
import type { UserRow } from "../auth/service.js";
import { can } from "../../../shared/permissions.js";
import { newId } from "../lib/ids.js";
import { nowIso } from "../lib/time.js";
import { writeAudit } from "../audit.js";
import { applyOp, nextSeq } from "../sync/service.js";
import { parseResearchMarkdown } from "../../../shared/research.js";
import { findDuplicates } from "../research.js";
import {
  ComplianceError,
  OFAC_SEARCH_URL,
  complianceAlerts,
  decideScreening,
  fetchFromOfac,
  importSdn,
  latestImport,
  partiesNeedingScreening,
  screenParty,
} from "../compliance/sdn.js";

type Def = (method: RouteDef["method"], path: string, policy: Policy, handler: (c: Context) => Response | Promise<Response>) => void;

export interface CrmDeps {
  db: DB;
  def: Def;
  user: (c: Context) => UserRow;
  body: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>;
  requestId: (c: Context) => string;
  fetchImpl?: typeof fetch;
}

const perm = (resource: Parameters<typeof can>[1], action: Parameters<typeof can>[2]): Policy => ({ kind: "perm", resource, action });


export function registerCrmRoutes(d: CrmDeps, _app?: Hono) {
  const { db, def } = d;

  // ---------- OFAC list and screening ----------
  def("GET", "/api/compliance/sdn", perm("screenings", "read"), (c) => {
    const lastError = db.prepare("SELECT value_json FROM settings WHERE key = 'sdn.last_error'").get() as { value_json: string } | undefined;
    return c.json({
      latest: latestImport(db) ?? null,
      lastError: lastError ? JSON.parse(lastError.value_json) : null,
      ofacSearchUrl: OFAC_SEARCH_URL,
      needingScreening: partiesNeedingScreening(db),
    });
  });

  def("POST", "/api/compliance/sdn/fetch", perm("compliance", "create"), async (c) => {
    const f = await fetchFromOfac(d.fetchImpl);
    const r = importSdn(db, { ...f, userId: d.user(c).id });
    db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('sdn.last_error', 'null', ?) ON CONFLICT(key) DO UPDATE SET value_json='null', updated_at=excluded.updated_at").run(nowIso());
    return c.json({ unchanged: r.unchanged, latest: r.import });
  });

  def("POST", "/api/compliance/sdn/upload", perm("compliance", "create"), async (c) => {
    const form = await c.req.parseBody();
    const sdn = form["sdn"];
    const alt = form["alt"];
    if (!(sdn instanceof File) || !(alt instanceof File)) throw new ComplianceError("files_required", "Upload both SDN.CSV and ALT.CSV.");
    const publishDate = typeof form["publishDate"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(form["publishDate"]) ? form["publishDate"] : null;
    // OFAC files are plain ASCII with some Latin 1 characters in names.
    const decode = async (f: File) => new TextDecoder("latin1").decode(await f.arrayBuffer());
    const r = importSdn(db, { sdnCsv: await decode(sdn), altCsv: await decode(alt), source: `file upload: ${sdn.name}, ${alt.name}`, publishDate, userId: d.user(c).id });
    return c.json({ unchanged: r.unchanged, latest: r.import });
  });

  def("POST", "/api/parties/:id/screen", perm("screenings", "create"), (c) => {
    const r = screenParty(db, c.req.param("id") ?? "", d.user(c), d.requestId(c));
    return c.json(r);
  });

  def("POST", "/api/compliance/screen-due", perm("screenings", "create"), (c) => {
    const due = partiesNeedingScreening(db);
    const results = due.map((p) => {
      const r = screenParty(db, p.id, d.user(c), d.requestId(c));
      return { partyId: p.id, name: p.legal_name, result: r.result, candidates: r.candidates.length };
    });
    return c.json({ screened: results.length, results });
  });

  def("POST", "/api/screenings/:id/decision", perm("screenings", "update"), async (c) => {
    const b = await d.body(
      c,
      z.object({
        decision: z.enum(["cleared", "confirmed"]),
        reason: z.string().max(2000),
        manualCheckDone: z.boolean(),
        evidenceNote: z.string().max(2000).nullable().optional(),
      }),
    );
    decideScreening(db, c.req.param("id") ?? "", b, d.user(c), d.requestId(c));
    return c.json({ ok: true });
  });

  // ---------- registrations and advisor confirmations ----------
  const regSchema = z.object({
    kind: z.string().trim().min(1).max(300),
    authority: z.string().trim().max(200).nullable().optional(),
    number: z.string().trim().max(100).nullable().optional(),
    status: z.enum(["not_started", "in_progress", "submitted", "active", "expired", "rejected"]).optional(),
    issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    responsible_user_id: z.string().nullable().optional(),
    advisor_party_id: z.string().uuid().nullable().optional(),
    advisor_must_confirm: z.boolean().optional(),
    notes: z.string().max(4000).nullable().optional(),
  });
  /** Links must point at real records; a bad id is a 400, not a database error. */
  const checkRegLinks = (b: { responsible_user_id?: string | null; advisor_party_id?: string | null }) => {
    if (b.responsible_user_id && !db.prepare("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL").get(b.responsible_user_id))
      throw new ComplianceError("invalid", "Responsible person not found.");
    if (b.advisor_party_id && !db.prepare("SELECT 1 FROM parties WHERE id = ? AND deleted_at IS NULL").get(b.advisor_party_id)) throw new ComplianceError("invalid", "Advisor not found.");
  };
  const regCols = ["kind", "authority", "number", "status", "issue_date", "expiry_date", "responsible_user_id", "advisor_party_id", "advisor_must_confirm", "notes"];

  def("GET", "/api/registrations", perm("compliance", "read"), (c) =>
    c.json({ registrations: db.prepare("SELECT * FROM registrations WHERE deleted_at IS NULL ORDER BY created_at").all() }),
  );

  def("POST", "/api/registrations", perm("compliance", "create"), async (c) => {
    const b = await d.body(c, regSchema);
    checkRegLinks(b);
    const id = newId();
    const t = nowIso();
    const u = d.user(c);
    const vals = regCols.map((k) => {
      const v = (b as Record<string, unknown>)[k];
      return k === "advisor_must_confirm" ? (v === false ? 0 : 1) : k === "status" ? (v ?? "not_started") : (v ?? null);
    });
    db.transaction(() => {
      db.prepare(`INSERT INTO registrations (id, ${regCols.join(", ")}, created_at, created_by, updated_at, updated_by) VALUES (?, ${regCols.map(() => "?").join(", ")}, ?, ?, ?, ?)`).run(id, ...vals, t, u.id, t, u.id);
      writeAudit(db, { userId: u.id, action: "create", entity: "registrations", entityId: id, after: b, requestId: d.requestId(c) });
    })();
    return c.json({ id });
  });

  def("PATCH", "/api/registrations/:id", perm("compliance", "update"), async (c) => {
    const b = await d.body(c, regSchema.partial());
    checkRegLinks(b);
    const id = c.req.param("id") ?? "";
    const before = db.prepare("SELECT * FROM registrations WHERE id = ? AND deleted_at IS NULL").get(id);
    if (!before) return c.json({ error: "not_found", message: "Not found." }, 404);
    const keys = Object.keys(b).filter((k) => regCols.includes(k));
    if (!keys.length) return c.json({ ok: true });
    const u = d.user(c);
    db.transaction(() => {
      db.prepare(`UPDATE registrations SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ?, updated_by = ? WHERE id = ?`).run(
        ...keys.map((k) => {
          const v = (b as Record<string, unknown>)[k];
          return typeof v === "boolean" ? (v ? 1 : 0) : (v ?? null);
        }),
        nowIso(),
        u.id,
        id,
      );
      writeAudit(db, { userId: u.id, action: "update", entity: "registrations", entityId: id, before, after: b, requestId: d.requestId(c) });
    })();
    return c.json({ ok: true });
  });

  const confSchema = z.object({
    advisor_party_id: z.string().uuid(),
    subject: z.string().trim().min(3).max(300),
    statement: z.string().trim().min(3).max(4000),
    confirmed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    linked_table: z.string().max(64).nullable().optional(),
    linked_id: z.string().max(64).nullable().optional(),
    evidence_note: z.string().max(2000).nullable().optional(),
  });

  def("GET", "/api/advisor-confirmations", perm("compliance", "read"), (c) =>
    c.json({
      confirmations: db
        .prepare("SELECT a.*, p.legal_name AS advisor_name, p.advisor_kind FROM advisor_confirmations a JOIN parties p ON p.id = a.advisor_party_id WHERE a.deleted_at IS NULL ORDER BY a.confirmed_on DESC")
        .all(),
    }),
  );

  def("POST", "/api/advisor-confirmations", perm("compliance", "create"), async (c) => {
    const b = await d.body(c, confSchema);
    const adv = db.prepare("SELECT types FROM parties WHERE id = ? AND deleted_at IS NULL").get(b.advisor_party_id) as { types: string } | undefined;
    if (!adv || !(JSON.parse(adv.types) as string[]).includes("advisor"))
      return c.json({ error: "not_advisor", message: "Choose a party of type advisor." }, 400);
    const id = newId();
    const t = nowIso();
    const u = d.user(c);
    db.transaction(() => {
      db.prepare(
        "INSERT INTO advisor_confirmations (id, advisor_party_id, subject, statement, confirmed_on, linked_table, linked_id, evidence_note, created_at, created_by, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      ).run(id, b.advisor_party_id, b.subject, b.statement, b.confirmed_on, b.linked_table ?? null, b.linked_id ?? null, b.evidence_note ?? null, t, u.id, t, u.id);
      writeAudit(db, { userId: u.id, action: "create", entity: "advisor_confirmations", entityId: id, after: b, requestId: d.requestId(c) });
    })();
    return c.json({ id });
  });

  // ---------- WhatsApp templates ----------
  def("PATCH", "/api/templates/:id", perm("templates", "update"), async (c) => {
    const b = await d.body(c, z.object({ body: z.string().trim().min(1).max(2000) }));
    const id = c.req.param("id") ?? "";
    const before = db.prepare("SELECT * FROM whatsapp_templates WHERE id = ?").get(id);
    if (!before) return c.json({ error: "not_found", message: "Not found." }, 404);
    const u = d.user(c);
    db.transaction(() => {
      db.prepare("UPDATE whatsapp_templates SET body = ?, version = version + 1, server_seq = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(b.body, nextSeq(db), nowIso(), u.id, id);
      writeAudit(db, { userId: u.id, action: "update", entity: "whatsapp_templates", entityId: id, before, after: b, requestId: d.requestId(c) });
    })();
    return c.json({ ok: true });
  });

  // ---------- Research Inbox ----------
  const mdSchema = z.object({ markdown: z.string().min(1).max(200_000) });

  def("POST", "/api/research/preview", perm("research", "read"), async (c) => {
    const b = await d.body(c, mdSchema);
    const leads = parseResearchMarkdown(b.markdown);
    return c.json({ leads: leads.map((l) => ({ ...l, duplicates: findDuplicates(db, l) })) });
  });

  def("POST", "/api/research/import", perm("research", "create"), async (c) => {
    const b = await d.body(
      c,
      mdSchema.extend({
        decisions: z.array(z.object({ index: z.number().int().min(0), action: z.enum(["convert", "keep", "reject"]), type: z.enum(["supplier", "prospect"]).optional() })).max(500),
      }),
    );
    const leads = parseResearchMarkdown(b.markdown);
    const u = d.user(c);
    const batch = newId();
    const t = nowIso();
    const created: { index: number; partyId: string; name: string }[] = [];
    const errors: { index: number; message: string }[] = [];
    for (const dec of b.decisions) {
      const lead = leads[dec.index];
      if (!lead) continue;
      const leadId = newId();
      let partyId: string | null = null;
      if (dec.action === "convert") {
        const type = dec.type ?? lead.suggested;
        const notes = [
          lead.leadType && `Type: ${lead.leadType}`,
          lead.contact && `Contact: ${lead.contact}`,
          lead.evidenceUrl && `Evidence: ${lead.evidenceUrl}`,
          lead.sourceDate && `Source: ${lead.sourceDate}`,
          lead.confidence && `Confidence: ${lead.confidence}`,
          lead.notes,
          `Imported from the Research Inbox on ${t.slice(0, 10)}. OFAC screening: pending.`,
        ]
          .filter(Boolean)
          .join("\n");
        const website = lead.contact && /^https?:\/\//.test(lead.contact) ? lead.contact : null;
        partyId = newId();
        const r = applyOp(
          db,
          u,
          null,
          {
            idempotencyKey: newId(),
            entity: "parties",
            op: "upsert",
            id: partyId,
            baseVersion: null,
            clientTs: t,
            data: {
              legal_name: lead.name.slice(0, 300),
              types: [type],
              area: lead.area?.slice(0, 120) ?? null,
              phones: lead.phones.slice(0, 5),
              website,
              how_met: "Research Inbox",
              notes: notes.slice(0, 5000),
              ...(type === "supplier" ? { supplier_stage: "identified" } : { sales_stage: "lead" }),
            },
          },
          d.requestId(c),
        );
        if (r.status !== "applied") {
          errors.push({ index: dec.index, message: r.status === "rejected" ? r.message : "not applied" });
          partyId = null;
        } else created.push({ index: dec.index, partyId, name: lead.name });
      }
      db.prepare(
        `INSERT INTO research_leads (id, batch_id, raw_json, name, lead_type, area, contact_channel, evidence_url, source_date, confidence, notes, status, duplicate_of_party_id, converted_party_id, created_at, created_by, updated_at, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        leadId,
        batch,
        JSON.stringify(lead.raw),
        lead.name,
        lead.leadType,
        lead.area,
        lead.contact,
        lead.evidenceUrl,
        lead.sourceDate,
        lead.confidence,
        lead.notes,
        partyId ? "converted" : dec.action === "reject" ? "rejected" : "new",
        findDuplicates(db, lead).find((h) => h.kind === "party" && h.id !== partyId)?.id ?? null,
        partyId,
        t,
        u.id,
        t,
        u.id,
      );
    }
    writeAudit(db, { userId: u.id, action: "research.import", entity: "research_leads", entityId: batch, after: { rows: b.decisions.length, converted: created.length }, requestId: d.requestId(c) });
    return c.json({ batch, created, errors });
  });

  def("GET", "/api/research/leads", perm("research", "read"), (c) =>
    c.json({ leads: db.prepare("SELECT * FROM research_leads WHERE status = 'new' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 500").all() }),
  );

  // ---------- partner feed, mentions and handoffs ----------
  // Each feed entity is shown only to roles that may read it (no compliance or research text for staff).
  const FEED_RESOURCE: Record<string, Parameters<typeof can>[1]> = {
    parties: "parties",
    contacts: "parties",
    interactions: "interactions",
    visits: "interactions",
    comments: "interactions",
    tasks: "tasks",
    screenings: "screenings",
    sdn_imports: "screenings",
    registrations: "compliance",
    advisor_confirmations: "compliance",
    research_leads: "research",
  };

  def("GET", "/api/feed", perm("interactions", "read"), (c) => {
    const u = d.user(c);
    const since = c.req.query("since") ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
    const visible = Object.entries(FEED_RESOURCE)
      .filter(([, res]) => can(u.role, res, "read"))
      .map(([e]) => e);
    if (!visible.length) return c.json({ items: [] });
    const rows = db
      .prepare(
        `SELECT a.seq, a.at, a.action, a.entity, a.entity_id, a.after_json, u.display_name AS who
         FROM audit_log a JOIN users u ON u.id = a.user_id
         WHERE a.user_id != ? AND a.at > ? AND a.entity IN (${visible.map(() => "?").join(",")})
         ORDER BY a.seq DESC LIMIT 100`,
      )
      .all(u.id, since, ...visible) as { seq: number; at: string; action: string; entity: string; entity_id: string | null; after_json: string | null; who: string }[];
    const label = (r: (typeof rows)[number]): { text: string | null; partyId: string | null } => {
      const after = r.after_json ? (JSON.parse(r.after_json) as Record<string, unknown>) : {};
      if (r.entity === "parties") {
        const p = db.prepare("SELECT legal_name FROM parties WHERE id = ?").get(r.entity_id) as { legal_name: string } | undefined;
        return { text: p?.legal_name ?? null, partyId: r.entity_id };
      }
      const partyId = (after.party_id as string | undefined) ?? (after.partyId as string | undefined) ?? null;
      const p = partyId ? (db.prepare("SELECT legal_name FROM parties WHERE id = ?").get(partyId) as { legal_name: string } | undefined) : undefined;
      const text = (after.title as string) ?? (after.summary as string) ?? (after.body as string) ?? (after.subject as string) ?? null;
      return { text: [p?.legal_name, text].filter(Boolean).join(": ").slice(0, 160) || null, partyId };
    };
    return c.json({ items: rows.map((r) => ({ seq: r.seq, at: r.at, who: r.who, action: r.action, entity: r.entity, entityId: r.entity_id, ...label(r) })) });
  });

  def("GET", "/api/inbox", { kind: "self" }, (c) => {
    const u = d.user(c);
    // Comments are business records: roles that cannot read them (advisor, accountant) get nothing.
    if (!can(u.role, "interactions", "read")) return c.json({ items: [] });
    const rows = db
      .prepare(
        `SELECT c.id, c.record_table, c.record_id, c.body, c.is_handoff, c.created_at, us.display_name AS author,
           (SELECT read_at FROM comment_reads r WHERE r.comment_id = c.id AND r.user_id = ?) AS read_at
         FROM comments c JOIN users us ON us.id = c.created_by
         WHERE c.deleted_at IS NULL AND c.created_by != ? AND (c.is_handoff = 1 OR EXISTS (SELECT 1 FROM json_each(c.mentions) WHERE value = ?))
         ORDER BY c.created_at DESC LIMIT 100`,
      )
      .all(u.id, u.id, u.id);
    return c.json({ items: rows });
  });

  def("POST", "/api/comments/:id/read", { kind: "self" }, (c) => {
    const u = d.user(c);
    const id = c.req.param("id") ?? "";
    const cm = db.prepare("SELECT created_by, is_handoff, mentions FROM comments WHERE id = ? AND deleted_at IS NULL").get(id) as
      | { created_by: string; is_handoff: number; mentions: string }
      | undefined;
    const recipient = cm && cm.created_by !== u.id && can(u.role, "interactions", "read") && (cm.is_handoff === 1 || (JSON.parse(cm.mentions) as string[]).includes(u.id));
    if (!recipient) return c.json({ error: "not_found", message: "Not found." }, 404);
    db.prepare("INSERT OR IGNORE INTO comment_reads (comment_id, user_id, read_at) VALUES (?,?,?)").run(id, u.id, nowIso());
    return c.json({ ok: true });
  });

  def("GET", "/api/comments/reads", perm("interactions", "read"), (c) => {
    const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean).slice(0, 200);
    if (!ids.length) return c.json({ reads: [] });
    const rows = db
      .prepare(
        `SELECT r.comment_id, r.read_at, u.display_name AS reader FROM comment_reads r JOIN users u ON u.id = r.user_id JOIN comments cm ON cm.id = r.comment_id
         WHERE cm.created_by = ? AND r.comment_id IN (${ids.map(() => "?").join(",")})`,
      )
      .all(d.user(c).id, ...ids);
    return c.json({ reads: rows });
  });
}

export { complianceAlerts };
