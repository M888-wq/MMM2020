import type { DB } from "../db/connection.js";
import type { UserRow } from "../auth/service.js";
import { writeAudit } from "../audit.js";
import { newId } from "../lib/ids.js";
import { addMs, nowIso } from "../lib/time.js";
import { sha256 } from "../lib/crypto.js";
import { nextSeq, partyScreeningStatus } from "../sync/service.js";
import { findCandidates, idfWeights, nameTokens, nameVariants, parseOfacCsv, type ListName, type WeightFn } from "../../../shared/screening.js";

export const OFAC_BASE = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports";
export const OFAC_SEARCH_URL = "https://sanctionssearch.ofac.treas.gov/";
export const RESCREEN_DAYS = 90;
export const LIST_MAX_AGE_DAYS = 14;

export class ComplianceError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: 400 | 404 | 409 | 502 = 400,
  ) {
    super(message);
  }
}

export interface SdnImportRow {
  id: string;
  source: string;
  publish_date: string | null;
  file_hash: string;
  entries: number;
  names: number;
  imported_at: string;
  imported_by: string | null;
}

/** When the list was last confirmed current (new or unchanged). Staleness is measured from here. */
function markChecked(db: DB): void {
  const t = nowIso();
  db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('sdn.last_checked', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at").run(JSON.stringify(t), t);
}

export function lastChecked(db: DB): string | null {
  const r = db.prepare("SELECT value_json FROM settings WHERE key = 'sdn.last_checked'").get() as { value_json: string } | undefined;
  return r ? (JSON.parse(r.value_json) as string) : null;
}

export function latestImport(db: DB): SdnImportRow | undefined {
  return db.prepare("SELECT * FROM sdn_imports ORDER BY imported_at DESC LIMIT 1").get() as SdnImportRow | undefined;
}

/**
 * Imports SDN.CSV (primary names) and ALT.CSV (aliases). Individuals ("LAST, First") are stored in both orders.
 * An identical file is recorded as unchanged. A changed list flags every party for re screening.
 */
export function importSdn(
  db: DB,
  input: { sdnCsv: string; altCsv: string; source: string; publishDate: string | null; userId: string | null },
): { import: SdnImportRow; unchanged: boolean } {
  const hash = sha256(input.sdnCsv + "\n--alt--\n" + input.altCsv);
  const prev = latestImport(db);
  if (prev && prev.file_hash === hash) {
    markChecked(db);
    return { import: prev, unchanged: true };
  }

  const sdnRows = parseOfacCsv(input.sdnCsv);
  const altRows = parseOfacCsv(input.altCsv);
  if (sdnRows.length < 1000) throw new ComplianceError("sdn_too_small", `SDN file has only ${sdnRows.length} rows. It does not look like the full OFAC list.`);
  const primary = new Map<number, { name: string; type: string | null; programs: string | null }>();
  for (const r of sdnRows) {
    const ent = Number(r[0]);
    if (!Number.isInteger(ent) || !r[1]) continue;
    primary.set(ent, { name: r[1], type: r[2] ?? null, programs: r[3] ?? null });
  }
  if (primary.size < 1000) throw new ComplianceError("sdn_bad_format", "SDN file format not recognised (expected OFAC SDN.CSV).");
  const badTypes = [...primary.values()].filter((p) => p.type !== null && !["individual", "vessel", "aircraft"].includes(p.type)).length;
  if (badTypes > primary.size * 0.01) throw new ComplianceError("sdn_bad_format", "SDN file has unexpected entity types. Is it really SDN.CSV?");
  // Aliases matter for matching: refuse an empty or wrong ALT file instead of silently losing them.
  const altMapped = altRows.filter((r) => primary.has(Number(r[0])) && r[3] && ["aka", "fka", "nka"].includes((r[2] ?? "").toLowerCase())).length;
  if (altRows.length < primary.size * 0.3 || altMapped < altRows.length * 0.9)
    throw new ComplianceError("alt_bad_format", "ALT.CSV is missing, too small or not the OFAC alias file. Upload SDN.CSV and ALT.CSV from the same OFAC publication.");
  if (input.publishDate && prev?.publish_date && input.publishDate < prev.publish_date)
    throw new ComplianceError("sdn_older", `This list (${input.publishDate}) is older than the current one (${prev.publish_date}).`, 409);

  const id = newId();
  const t = nowIso();
  let names = 0;
  db.transaction(() => {
    db.prepare("INSERT INTO sdn_imports (id, source, publish_date, file_hash, entries, names, imported_at, imported_by) VALUES (?,?,?,?,?,0,?,?)").run(
      id,
      input.source,
      input.publishDate,
      hash,
      primary.size,
      t,
      input.userId,
    );
    const ins = db.prepare("INSERT INTO sdn_names (import_id, ent_num, name, kind, sdn_type, programs, tokens) VALUES (?,?,?,?,?,?,?)");
    const add = (ent: number, name: string, kind: string, type: string | null, programs: string | null) => {
      const variants = type === "individual" ? nameVariants(name) : [name];
      for (const v of new Set(variants)) {
        const tokens = nameTokens(v);
        if (!tokens.length) continue;
        ins.run(id, ent, v, kind, type, programs, tokens.join(" "));
        names++;
      }
    };
    for (const [ent, p] of primary) add(ent, p.name, "primary", p.type, p.programs);
    for (const r of altRows) {
      const ent = Number(r[0]);
      const p = primary.get(ent);
      if (!p || !r[3]) continue;
      add(ent, r[3], (r[2] ?? "aka").toLowerCase(), p.type, p.programs);
    }
    db.prepare("UPDATE sdn_imports SET names = ? WHERE id = ?").run(names, id);
    // Keep names for the two latest imports only; import rows stay for the history of each screening.
    db.prepare("DELETE FROM sdn_names WHERE import_id NOT IN (SELECT id FROM sdn_imports ORDER BY imported_at DESC LIMIT 2)").run();
    if (prev) {
      // The list changed: every party is due for re screening now.
      const latest = db.prepare("SELECT id FROM screenings s WHERE deleted_at IS NULL AND screened_at = (SELECT MAX(screened_at) FROM screenings WHERE party_id = s.party_id AND deleted_at IS NULL)").all() as { id: string }[];
      const upd = db.prepare("UPDATE screenings SET next_due = ?, server_seq = ?, version = version + 1, updated_at = ? WHERE id = ? AND next_due > ?");
      for (const s of latest) upd.run(t, nextSeq(db), t, s.id, t);
    }
    writeAudit(db, { userId: input.userId, action: "sdn.import", entity: "sdn_imports", entityId: id, after: { source: input.source, publishDate: input.publishDate, entries: primary.size, names } });
  })();
  listCache.clear();
  markChecked(db);
  return { import: latestImport(db)!, unchanged: false };
}

/** Downloads the current list from OFAC. The publication date is read from the storage path OFAC redirects to. */
export async function fetchFromOfac(fetchImpl: typeof fetch = fetch): Promise<{ sdnCsv: string; altCsv: string; source: string; publishDate: string | null }> {
  const get = async (file: string) => {
    let res: Response;
    try {
      res = await fetchImpl(`${OFAC_BASE}/${file}`, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
    } catch (e) {
      throw new ComplianceError("ofac_unreachable", `Could not reach OFAC (${String(e)}). Use "Upload files" with SDN.CSV and ALT.CSV downloaded on another connection.`, 502);
    }
    if (!res.ok) throw new ComplianceError("ofac_error", `OFAC returned HTTP ${res.status} for ${file}.`, 502);
    return { text: await res.text(), url: res.url };
  };
  const sdn = await get("SDN.CSV");
  const alt = await get("ALT.CSV");
  const m = /\/(\d{4}-\d{2}-\d{2})\//.exec(sdn.url);
  return { sdnCsv: sdn.text, altCsv: alt.text, source: `${OFAC_BASE}/SDN.CSV`, publishDate: m ? m[1]! : null };
}

const listCache = new Map<string, { list: ListName[]; weight: WeightFn }>();

function loadList(db: DB, importId: string): { list: ListName[]; weight: WeightFn } {
  const cached = listCache.get(importId);
  if (cached) return cached;
  const rows = db.prepare("SELECT ent_num, name, kind, sdn_type, programs, tokens FROM sdn_names WHERE import_id = ?").all(importId) as {
    ent_num: number;
    name: string;
    kind: string;
    sdn_type: string | null;
    programs: string | null;
    tokens: string;
  }[];
  const list = rows.map((r) => ({ entNum: r.ent_num, name: r.name, kind: r.kind, sdnType: r.sdn_type, programs: r.programs, tokens: r.tokens.split(" ") }));
  const entry = { list, weight: idfWeights(list) };
  listCache.set(importId, entry);
  return entry;
}

/** Names checked for a party: its legal, trade and Arabic names, plus the names of its contact people. */
export function screeningQueries(db: DB, partyId: string): string[] {
  const p = db.prepare("SELECT legal_name, trade_name, name_ar FROM parties WHERE id = ? AND deleted_at IS NULL").get(partyId) as
    | { legal_name: string; trade_name: string | null; name_ar: string | null }
    | undefined;
  if (!p) throw new ComplianceError("not_found", "Party not found.", 404);
  const contacts = db.prepare("SELECT name, name_ar FROM contacts WHERE party_id = ? AND deleted_at IS NULL").all(partyId) as { name: string; name_ar: string | null }[];
  // Earlier names too: a rename must never hide a name that was on record before.
  const earlier = (db.prepare("SELECT query_used FROM screenings WHERE party_id = ? AND deleted_at IS NULL").all(partyId) as { query_used: string }[]).flatMap(
    (r) => JSON.parse(r.query_used) as string[],
  );
  const all = [p.legal_name, p.trade_name, p.name_ar, ...contacts.flatMap((c) => [c.name, c.name_ar]), ...earlier];
  return [...new Set(all.filter((x): x is string => Boolean(x && x.trim())).map((x) => x.trim()))];
}

export function screenParty(db: DB, partyId: string, user: UserRow | null, requestId: string | null = null) {
  const imp = latestImport(db);
  if (!imp) throw new ComplianceError("no_list", "No OFAC list imported yet. Import the list first (Compliance, OFAC list).", 409);
  const queries = screeningQueries(db, partyId);
  const { list, weight } = loadList(db, imp.id);
  const candidates = findCandidates(queries, list, undefined, 10, weight);
  const t = nowIso();
  const id = newId();
  const result = candidates.length ? "possible_match" : "no_match";
  db.transaction(() => {
    db.prepare(
      `INSERT INTO screenings (id, party_id, list_name, import_id, query_used, result, candidates, screened_at, next_due, version, server_seq, created_at, created_by, updated_at, updated_by)
       VALUES (?, ?, 'OFAC SDN', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    ).run(id, partyId, imp.id, JSON.stringify(queries), result, JSON.stringify(candidates), t, addMs(t, RESCREEN_DAYS * 86_400_000), nextSeq(db), t, user?.id ?? null, t, user?.id ?? null);
    writeAudit(db, { userId: user?.id ?? null, action: "screening.run", entity: "screenings", entityId: id, after: { partyId, result, candidates: candidates.length, listPublishDate: imp.publish_date }, requestId });
  })();
  return { id, result, candidates, queries, importId: imp.id, publishDate: imp.publish_date };
}

/**
 * A person decides on a possible match. Clearing needs a written reason and confirmation that the official
 * OFAC search was checked by hand. Nothing is ever cleared automatically.
 */
export function decideScreening(
  db: DB,
  screeningId: string,
  input: { decision: "cleared" | "confirmed"; reason: string; manualCheckDone: boolean; evidenceNote?: string | null },
  user: UserRow,
  requestId: string | null = null,
): void {
  const s = db.prepare("SELECT * FROM screenings WHERE id = ? AND deleted_at IS NULL").get(screeningId) as
    | { id: string; result: string; decision: string | null; party_id: string }
    | undefined;
  if (!s) throw new ComplianceError("not_found", "Screening not found.", 404);
  if (s.result !== "possible_match") throw new ComplianceError("not_reviewable", "Only possible matches need a decision.", 409);
  if (s.decision) throw new ComplianceError("already_decided", "This screening was already decided. Run a new screening instead.", 409);
  const reason = input.reason.trim();
  if (reason.length < 10) throw new ComplianceError("reason_required", "Write the reason (at least 10 characters).");
  if (input.decision === "cleared" && !input.manualCheckDone)
    throw new ComplianceError("manual_check_required", "Check the name in the official OFAC Sanctions List Search before clearing.");
  const t = nowIso();
  db.transaction(() => {
    db.prepare(
      "UPDATE screenings SET decision = ?, decision_reason = ?, decided_by = ?, decided_at = ?, manual_check_done = ?, evidence_note = ?, version = version + 1, server_seq = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    ).run(input.decision, reason, user.id, t, input.manualCheckDone ? 1 : 0, input.evidenceNote ?? null, nextSeq(db), t, user.id, screeningId);
    writeAudit(db, { userId: user.id, action: `screening.${input.decision}`, entity: "screenings", entityId: screeningId, after: { reason, manualCheckDone: input.manualCheckDone, partyId: s.party_id }, requestId });
  })();
}

/** Parties without a current screening (never screened, or due). Prospects are included: screening early is cheap. */
export function partiesNeedingScreening(db: DB): { id: string; legal_name: string; status: "unscreened" | "due" }[] {
  const t = nowIso();
  return (
    db
      .prepare(
        `SELECT p.id, p.legal_name,
           (SELECT next_due FROM screenings s WHERE s.party_id = p.id AND s.deleted_at IS NULL ORDER BY screened_at DESC LIMIT 1) AS next_due
         FROM parties p WHERE p.deleted_at IS NULL AND p.status != 'archived'`,
      )
      .all() as { id: string; legal_name: string; next_due: string | null }[]
  )
    .filter((p) => (!p.next_due || p.next_due <= t) && partyScreeningStatus(db, p.id) !== "blocked")
    .map((p) => ({ id: p.id, legal_name: p.legal_name, status: p.next_due ? ("due" as const) : ("unscreened" as const) }));
}

export function complianceAlerts(db: DB): { code: string; message: string; severity: "warn" | "danger"; params?: Record<string, string> }[] {
  const out: { code: string; message: string; severity: "warn" | "danger"; params?: Record<string, string> }[] = [];
  const imp = latestImport(db);
  if (!imp) out.push({ code: "sdn_missing", message: "No OFAC list imported yet.", severity: "danger" });
  else if (Date.parse(lastChecked(db) ?? imp.imported_at) < Date.now() - LIST_MAX_AGE_DAYS * 86_400_000)
    out.push({ code: "sdn_stale", message: "The OFAC list is more than 14 days old.", severity: "warn", params: { date: (lastChecked(db) ?? imp.imported_at).slice(0, 10) } });
  const lastError = db.prepare("SELECT value_json FROM settings WHERE key = 'sdn.last_error'").get() as { value_json: string } | undefined;
  if (lastError) {
    const e = JSON.parse(lastError.value_json) as { at: string; message: string } | null;
    if (e) out.push({ code: "sdn_fetch_failed", message: `OFAC list download failed: ${e.message}`, severity: "warn", params: { error: e.message } });
  }
  const need = partiesNeedingScreening(db).length;
  if (need > 0) out.push({ code: "parties_unscreened", message: `${need} parties need OFAC screening.`, severity: "warn", params: { count: String(need) } });
  const review = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM screenings s WHERE s.result = 'possible_match' AND s.decision IS NULL AND s.deleted_at IS NULL AND s.screened_at = (SELECT MAX(screened_at) FROM screenings WHERE party_id = s.party_id AND deleted_at IS NULL)",
      )
      .get() as { n: number }
  ).n;
  if (review > 0) out.push({ code: "screenings_review", message: `${review} possible sanctions matches need a decision.`, severity: "danger", params: { count: String(review) } });
  return out;
}

/** Weekly: download a fresh list when the current one is older than 7 days. Failures are kept as an alert. */
export function startSdnScheduler(db: DB, log: (m: string) => void, fetchImpl: typeof fetch = fetch): () => void {
  const tick = async () => {
    const checked = lastChecked(db);
    if (checked && Date.parse(checked) > Date.now() - 7 * 86_400_000) return;
    try {
      const f = await fetchFromOfac(fetchImpl);
      const r = importSdn(db, { ...f, userId: null });
      db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('sdn.last_error', 'null', ?) ON CONFLICT(key) DO UPDATE SET value_json='null', updated_at=excluded.updated_at").run(nowIso());
      log(`OFAC list ${r.unchanged ? "unchanged" : "imported"} (${r.import.publish_date ?? "date unknown"})`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('sdn.last_error', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at").run(
        JSON.stringify({ at: nowIso(), message }),
        nowIso(),
      );
      log(`OFAC list download failed: ${message}`);
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), 6 * 3600 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

export { OFAC_SEARCH_URL as ofacSearchUrl };
