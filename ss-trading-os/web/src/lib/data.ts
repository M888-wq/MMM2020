import { useApp, useLive } from "../state/app.js";
import { screeningStatus, type CommentRecord, type ContactRecord, type InteractionRecord, type PartyRecord, type ScreeningRecord, type ScreeningStatus, type TaskRecord, type TemplateRecord, type VisitRecord } from "../../../shared/sync.js";

/** Display name: Arabic name first in the Arabic UI when there is one. */
export function partyName(p: Pick<PartyRecord, "legal_name" | "trade_name" | "name_ar"> | undefined, lang: "ar" | "en"): string {
  if (!p) return "";
  if (lang === "ar" && p.name_ar) return p.name_ar;
  return p.trade_name || p.legal_name;
}

export function useParties(): PartyRecord[] {
  const { localDb } = useApp();
  return useLive(() => localDb.parties.toArray(), [], [] as PartyRecord[]);
}

export function useParty(id: string | undefined): PartyRecord | undefined | null {
  const { localDb } = useApp();
  return useLive(async () => (id ? ((await localDb.parties.get(id)) ?? null) : null), [id], undefined as PartyRecord | undefined | null);
}

/** Latest screening per party, and the derived status used for badges. */
export function useScreeningIndex(): Map<string, { latest: ScreeningRecord; status: ScreeningStatus; all: ScreeningRecord[] }> {
  const { localDb } = useApp();
  const rows = useLive(() => localDb.screenings.toArray(), [], [] as ScreeningRecord[]);
  const map = new Map<string, { latest: ScreeningRecord; status: ScreeningStatus; all: ScreeningRecord[] }>();
  for (const s of [...rows].sort((a, b) => b.screened_at.localeCompare(a.screened_at))) {
    const cur = map.get(s.party_id);
    if (cur) cur.all.push(s);
    else map.set(s.party_id, { latest: s, status: "unscreened", all: [s] });
  }
  for (const v of map.values()) {
    const ever = v.all.some((s) => s.decision === "confirmed" || s.result === "confirmed_match");
    v.status = screeningStatus(v.latest, undefined, ever);
  }
  return map;
}

export function useContacts(partyId: string): ContactRecord[] {
  const { localDb } = useApp();
  return useLive(() => localDb.contacts.where("party_id").equals(partyId).toArray(), [partyId], [] as ContactRecord[]);
}

export interface TimelineItem {
  kind: "interaction" | "visit" | "task" | "comment" | "screening";
  at: string;
  id: string;
  record: InteractionRecord | VisitRecord | TaskRecord | CommentRecord | ScreeningRecord;
}

export function useTimeline(partyId: string): TimelineItem[] {
  const { localDb } = useApp();
  return useLive(
    async () => {
      const [i, v, t, c, s] = await Promise.all([
        localDb.interactions.where("party_id").equals(partyId).toArray(),
        localDb.visits.where("party_id").equals(partyId).toArray(),
        localDb.tasks.filter((x) => x.linked_table === "parties" && x.linked_id === partyId).toArray(),
        localDb.comments.where("[record_table+record_id]").equals(["parties", partyId]).toArray(),
        localDb.screenings.where("party_id").equals(partyId).toArray(),
      ]);
      const items: TimelineItem[] = [
        ...i.map((r) => ({ kind: "interaction" as const, at: r.occurred_at, id: r.id, record: r })),
        ...v.filter((r) => !r.interaction_id).map((r) => ({ kind: "visit" as const, at: r.checked_in_at ?? r.planned_for ?? r.created_at, id: r.id, record: r })),
        ...t.map((r) => ({ kind: "task" as const, at: r.created_at, id: r.id, record: r })),
        ...c.map((r) => ({ kind: "comment" as const, at: r.created_at, id: r.id, record: r })),
        ...s.map((r) => ({ kind: "screening" as const, at: r.screened_at, id: r.id, record: r })),
      ];
      return items.sort((a, b) => b.at.localeCompare(a.at));
    },
    [partyId],
    [] as TimelineItem[],
  );
}

export function useTemplates(): TemplateRecord[] {
  const { localDb } = useApp();
  return useLive(() => localDb.whatsapp_templates.toArray(), [], [] as TemplateRecord[]);
}

/** Last contact date per party (from interactions), for list sorting and the "last contact" column. */
export function useLastContact(): Map<string, string> {
  const { localDb } = useApp();
  const rows = useLive(() => localDb.interactions.toArray(), [], [] as InteractionRecord[]);
  const map = new Map<string, string>();
  for (const r of rows) if (!map.has(r.party_id) || map.get(r.party_id)! < r.occurred_at) map.set(r.party_id, r.occurred_at);
  return map;
}

export const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
