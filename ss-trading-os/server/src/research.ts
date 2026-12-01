import type { DB } from "./db/connection.js";
import { searchKey, normalizePhone } from "../../shared/text.js";
import type { ParsedLead } from "../../shared/research.js";

export interface DuplicateHit {
  kind: "party" | "lead";
  id: string;
  name: string;
  reason: "same_name" | "similar_name" | "same_phone";
}

/** Possible duplicates of a research lead among parties and leads already in the inbox. */
export function findDuplicates(db: DB, lead: ParsedLead): DuplicateHit[] {
  const key = searchKey(lead.name);
  const phones = lead.phones.map(normalizePhone).filter((p) => p.length >= 8);
  const hits: DuplicateHit[] = [];
  const parties = db.prepare("SELECT id, legal_name, name_key, phone_keys FROM parties WHERE deleted_at IS NULL").all() as {
    id: string;
    legal_name: string;
    name_key: string;
    phone_keys: string;
  }[];
  for (const p of parties) {
    const pPhones = JSON.parse(p.phone_keys) as string[];
    if (phones.some((ph) => pPhones.some((x) => x.endsWith(ph.slice(-8)) && ph.endsWith(x.slice(-8))))) hits.push({ kind: "party", id: p.id, name: p.legal_name, reason: "same_phone" });
    else if (p.name_key === key) hits.push({ kind: "party", id: p.id, name: p.legal_name, reason: "same_name" });
    else if (key.length >= 5 && p.name_key.length >= 5 && (p.name_key.includes(key) || key.includes(p.name_key))) hits.push({ kind: "party", id: p.id, name: p.legal_name, reason: "similar_name" });
  }
  const leads = db.prepare("SELECT id, name FROM research_leads WHERE status = 'new' AND deleted_at IS NULL").all() as { id: string; name: string }[];
  for (const l of leads) if (searchKey(l.name) === key) hits.push({ kind: "lead", id: l.id, name: l.name, reason: "same_name" });
  return hits;
}
