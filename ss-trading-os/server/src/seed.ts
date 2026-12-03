/**
 * Real, minimal seed data (brief section 15). Runs once per database. No prices, rates, duties or customers.
 * Facts here were STATED by Marc on 2026-11-30; each record says so and asks for confirmation.
 */
import type { DB } from "./db/connection.js";
import { newId } from "./lib/ids.js";
import { nowIso } from "./lib/time.js";
import { nextSeq } from "./sync/service.js";
import { ENTITIES } from "./sync/entities.js";
import { writeAudit } from "./audit.js";

export const SEED_KEY = "seed.m1";

const SUPPLIER_NOTE =
  "Wholesale price request sent 2026-11-29. Reply pending as of 2026-11-30 (STATED by Marc). Update this record when the reply arrives. OFAC screening required before any purchase.";

export const SEED_SUPPLIERS: { legal_name: string; country: string; brands: string[] }[] = [
  { legal_name: "TotalEnergies Lebanon", country: "LB", brands: ["Total"] },
  { legal_name: "Liqui Moly HQ", country: "DE", brands: ["Liqui Moly"] },
  { legal_name: "Sodicar", country: "LB", brands: ["Castrol"] },
  { legal_name: "HYPCO", country: "LB", brands: ["Shell"] },
  { legal_name: "Mekaconsul", country: "LB", brands: ["Motul"] },
  { legal_name: "Amiouni", country: "LB", brands: ["Liqui Moly"] },
  { legal_name: "MEDCO", country: "LB", brands: ["Havoline"] },
  { legal_name: "Rafic Bawab", country: "LB", brands: ["Total", "Shell"] },
];

export const SEED_TASKS: { title: string; owner: "Marc" | "Ihsan" | "Both"; priority: "high" | "normal" }[] = [
  { title: "Follow up the 8 supplier price requests sent 2026-11-29", owner: "Ihsan", priority: "high" },
  { title: "OFAC screening of all 8 suppliers (Compliance, Screen all)", owner: "Marc", priority: "high" },
  { title: "Confirm Syrian registration status and legal structure with a Syrian lawyer", owner: "Marc", priority: "high" },
  { title: "Decide transport method: third party carrier or self carry", owner: "Both", priority: "normal" },
  { title: "Written partnership agreement (capital, profit split, roles, decisions, disputes, exit)", owner: "Both", priority: "high" },
  { title: "First Damascus customer conversations: plan the first garage visits", owner: "Marc", priority: "high" },
];

/** WhatsApp templates (brief 8.2). Variables: {{name}}, {{sender}}, {{company}}. No prices in any template. */
export const SEED_TEMPLATES: { key: string; purpose: string; en: string; ar: string }[] = [
  {
    key: "introduction",
    purpose: "First message to a garage, shop or station",
    en: "Hello {{name}}, this is {{sender}} from {{company}}. We supply authentic engine oils and lubricants from authorized distributors, with the distributor invoice and batch number for every carton. Could I visit you this week for 10 minutes?",
    ar: "مرحبا {{name}}، معك {{sender}} من {{company}}. منأمّن زيوت محركات وشحوم أصلية من الوكلاء المعتمدين، ومع كل كرتونة فاتورة الوكيل ورقم التشغيلة. بتسمحلي زورك هالأسبوع عشر دقايق؟",
  },
  {
    key: "price_list",
    purpose: "Sending the price list (attach it separately)",
    en: "Hello {{name}}, as promised, here is our current price list (attached). Every product comes with proof of origin from the authorized distributor. Tell me which items you need and I will confirm availability. {{sender}}, {{company}}",
    ar: "مرحبا {{name}}، متل ما اتفقنا، هي لائحة أسعارنا الحالية (مرفقة). كل المنتجات معها إثبات مصدر من الوكيل المعتمد. خبّرني شو بيلزمك وبأكدلك التوفر. {{sender}}، {{company}}",
  },
  {
    key: "quote_follow_up",
    purpose: "Following up a quote",
    en: "Hello {{name}}, I wanted to follow up on the quote I sent. Do you have any questions, or should I reserve the items for you? {{sender}}",
    ar: "مرحبا {{name}}، حبيت تابع معك بخصوص عرض السعر يلي بعتلك ياه. عندك أي سؤال، أو بتحب احجزلك البضاعة؟ {{sender}}",
  },
  {
    key: "payment_reminder",
    purpose: "Friendly payment reminder",
    en: "Hello {{name}}, a friendly reminder about the open balance on your account with {{company}}. Please let me know when is a good time to settle it. Thank you. {{sender}}",
    ar: "مرحبا {{name}}، تذكير لطيف بالرصيد المفتوح على حسابك مع {{company}}. خبّرني إيمتى بيناسبك نسكّره. شكراً إلك. {{sender}}",
  },
  {
    key: "thank_you",
    purpose: "Thank you after an order",
    en: "Thank you {{name}} for your order. We appreciate your trust. If anything is not right, message me directly. {{sender}}, {{company}}",
    ar: "شكراً {{name}} على طلبيتك وعلى ثقتك فينا. إذا في أي شي مش مظبوط، راسلني مباشرة. {{sender}}، {{company}}",
  },
  {
    key: "new_stock",
    purpose: "New stock arrived",
    en: "Hello {{name}}, new stock has arrived with full proof of origin. Let me know if you would like me to set some aside for you. {{sender}}, {{company}}",
    ar: "مرحبا {{name}}، وصلتنا بضاعة جديدة مع إثبات مصدر كامل. خبّرني إذا بتحب خلّيلك منها كمية. {{sender}}، {{company}}",
  },
];

export function runSeedIfNeeded(db: DB): boolean {
  if (db.prepare("SELECT 1 FROM settings WHERE key = ?").get(SEED_KEY)) return false;
  const t = nowIso();
  const userByName = (n: string) =>
    (db.prepare("SELECT id FROM users WHERE display_name LIKE ? AND deleted_at IS NULL LIMIT 1").get(`%${n}%`) as { id: string } | undefined)?.id ?? null;
  db.transaction(() => {
    const partyCols = ENTITIES.parties;
    for (const s of SEED_SUPPLIERS) {
      const row: Record<string, unknown> = {
        legal_name: s.legal_name,
        types: ["supplier"],
        country: s.country,
        phones: [],
        tags: s.brands,
        status: "active",
        supplier_stage: "contacted",
        notes: SUPPLIER_NOTE,
        owner_user_id: userByName("Ihsan"),
      };
      const computed = partyCols.computed!(row);
      db.prepare(
        `INSERT INTO parties (id, legal_name, types, country, phones, tags, status, supplier_stage, notes, owner_user_id, name_key, phone_keys, version, server_seq, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
      ).run(newId(), s.legal_name, JSON.stringify(row.types), s.country, "[]", JSON.stringify(s.brands), "active", "contacted", SUPPLIER_NOTE, row.owner_user_id, computed.name_key, computed.phone_keys, nextSeq(db), t, t);
    }
    for (const task of SEED_TASKS) {
      const owner = task.owner === "Both" ? null : userByName(task.owner);
      db.prepare(
        "INSERT INTO tasks (id, title, notes, status, priority, owner_user_id, version, server_seq, created_at, updated_at) VALUES (?,?,?,'open',?,?,1,?,?,?)",
      ).run(newId(), task.title, `Owner: ${task.owner === "Both" ? "Marc and Ihsan" : task.owner}. Open item from the build brief (2026-12-01).`, task.priority, owner, nextSeq(db), t, t);
    }
    for (const tpl of SEED_TEMPLATES) {
      for (const lang of ["en", "ar"] as const) {
        db.prepare("INSERT INTO whatsapp_templates (id, key, language, purpose, body, version, server_seq, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?,?)").run(
          newId(),
          tpl.key,
          lang,
          tpl.purpose,
          tpl[lang],
          nextSeq(db),
          t,
          t,
        );
      }
    }
    const reg = db.prepare(
      "INSERT INTO registrations (id, kind, authority, status, advisor_must_confirm, notes, created_at, updated_at) VALUES (?,?,?,?,1,?,?,?)",
    );
    reg.run(
      newId(),
      "Commercial register with \"import and export\" in the stated purpose",
      "Ministry of Economy (Syria)",
      "not_started",
      "Status unconfirmed (STATED by Marc). Per Al Arabiya (2026-03-29), import and export must be written explicitly in the commercial register's purpose, and an individual register granted to foreigners does not include import activity. A Syrian lawyer must confirm the right structure.",
      t,
      t,
    );
    reg.run(newId(), "Legal structure of SS Trading LLC in Syria", null, "not_started", "Unconfirmed. Needs a Syrian lawyer.", t, t);
    db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(SEED_KEY, JSON.stringify({ at: t }), t);
    writeAudit(db, { action: "seed.m1", after: { suppliers: SEED_SUPPLIERS.length, tasks: SEED_TASKS.length, templates: SEED_TEMPLATES.length * 2 } });
  })();
  return true;
}

export const SEED_KEY_M2 = "seed.m2";

/**
 * Brands named by Marc (supplier list of 2026-11-29 and the product angle: "trusted, cheaper alternatives to
 * Mobil 1"). Names only: no products, prices, specs or origins are seeded (SPEC R1).
 */
export const SEED_BRANDS: { name: string; reference?: boolean }[] = [
  { name: "TotalEnergies" },
  { name: "Liqui Moly" },
  { name: "Castrol" },
  { name: "Shell" },
  { name: "Motul" },
  { name: "Havoline" },
  { name: "Mobil 1", reference: true },
];

export function runNumbersSeedIfNeeded(db: DB): boolean {
  if (db.prepare("SELECT 1 FROM settings WHERE key = ?").get(SEED_KEY_M2)) return false;
  const t = nowIso();
  db.transaction(() => {
    for (const b of SEED_BRANDS) {
      const id = newId();
      db.prepare("INSERT INTO brands (id, name, is_reference_competitor, notes, server_seq, created_at, updated_at) VALUES (?,?,?,?,?,?,?)").run(
        id,
        b.name,
        b.reference ? 1 : 0,
        b.reference ? "Reference competitor at the premium end (STATED by Marc, 2026-11-30)." : "Brand from the 2026-11-29 supplier outreach (STATED by Marc).",
        nextSeq(db),
        t,
        t,
      );
    }
    db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(SEED_KEY_M2, JSON.stringify({ at: t }), t);
    writeAudit(db, { action: "seed", entity: "brands", after: { count: SEED_BRANDS.length } });
  })();
  return true;
}
