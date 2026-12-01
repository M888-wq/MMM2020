/**
 * Research Inbox parser (brief 8.20): reads the markdown tables produced by the daily research task.
 * Columns are matched by header words, so small changes to the table layout still work.
 */
export interface ParsedLead {
  index: number;
  name: string;
  leadType: string | null;
  area: string | null;
  contact: string | null;
  evidenceUrl: string | null;
  sourceDate: string | null;
  confidence: string | null;
  notes: string | null;
  raw: Record<string, string>;
  /** Suggested party type from the lead type. */
  suggested: "supplier" | "prospect";
  phones: string[];
}

const COLUMN_RULES: { key: keyof Omit<ParsedLead, "index" | "raw" | "suggested" | "phones">; re: RegExp }[] = [
  { key: "name", re: /^(name|business|company|lead|اسم|الاسم)/i },
  { key: "leadType", re: /(type|category|segment|نوع)/i },
  { key: "area", re: /(area|location|city|district|neighbo|region|منطقة|المنطقة)/i },
  { key: "contact", re: /(contact|channel|phone|whatsapp|tel|هاتف|تواصل)/i },
  { key: "evidenceUrl", re: /(evidence|link|url)/i },
  { key: "sourceDate", re: /(source|date)/i },
  { key: "confidence", re: /(confidence|certainty)/i },
  { key: "notes", re: /(note|comment|ملاحظ)/i },
];

function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

const MAX_LINE = 4000;
// Linear time pattern on a trimmed, length capped line (the old pattern was quadratic on long space runs).
const isSeparator = (line: string) => {
  const t = line.trim();
  return t.length <= MAX_LINE && /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/.test(t);
};

function clean(v: string | undefined): string | null {
  if (!v) return null;
  const t = v
    .replace(/\[([^\][]+)\]\(([^()]+)\)/g, "$1 $2")
    .replace(/[*_`]/g, "")
    .trim();
  return t && !/^(n\/a|na|none|-|unknown)$/i.test(t) ? t : null;
}

export function extractPhones(text: string | null): string[] {
  if (!text) return [];
  return [...text.matchAll(/(\+|00)?\d[\d\s().-]{6,}\d/g)].map((m) => m[0].replace(/[\s().-]/g, "")).filter((d) => d.replace(/\D/g, "").length >= 8);
}

function firstUrl(text: string | null): string | null {
  const m = text ? /https?:\/\/[^\s)|]+/.exec(text) : null;
  return m ? m[0] : null;
}

export function parseResearchMarkdown(md: string): ParsedLead[] {
  // Very long lines are not table rows we can use; skipping them keeps parsing fast on any input.
  const lines = md.split(/\r?\n/).map((l) => (l.length > MAX_LINE ? "" : l));
  const out: ParsedLead[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i]!.includes("|") || !isSeparator(lines[i + 1]!)) continue;
    const headers = cells(lines[i]!);
    const map = new Map<number, string>();
    headers.forEach((h, idx) => {
      if (/ofac|sdn|screening/i.test(h)) return;
      const rule = COLUMN_RULES.find((r) => r.re.test(h) && ![...map.values()].includes(r.key));
      if (rule) map.set(idx, rule.key);
    });
    if (![...map.values()].includes("name")) continue;
    let j = i + 2;
    for (; j < lines.length && lines[j]!.trim().startsWith("|"); j++) {
      const row = cells(lines[j]!);
      const raw: Record<string, string> = {};
      headers.forEach((h, idx) => (raw[h] = row[idx] ?? ""));
      const lead: Partial<ParsedLead> = {};
      map.forEach((key, idx) => ((lead as Record<string, unknown>)[key] = clean(row[idx])));
      if (!lead.name) continue;
      const evidence = lead.evidenceUrl ?? null;
      const type = (lead.leadType ?? "").toLowerCase();
      out.push({
        index: out.length,
        name: lead.name,
        leadType: lead.leadType ?? null,
        area: lead.area ?? null,
        contact: lead.contact ?? null,
        evidenceUrl: firstUrl(evidence) ?? firstUrl(lead.sourceDate ?? null) ?? evidence,
        sourceDate: lead.sourceDate ?? null,
        confidence: lead.confidence ?? null,
        notes: lead.notes ?? null,
        raw,
        suggested: /(supplier|distributor|importer|agent|dealer of|وكيل|موزع|مورد)/i.test(type) ? "supplier" : "prospect",
        phones: extractPhones(lead.contact ?? null),
      });
    }
    i = j - 1;
  }
  return out;
}
