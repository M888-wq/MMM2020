/**
 * Sanctions name matching (ADR-019). A screening AID, not a legal decision:
 * every possible match goes to a person, and nothing is cleared automatically.
 */
import { searchKey } from "./text.js";

/** Rough Arabic to Latin transliteration, so Arabic names can be compared with the Latin SDN list. */
const AR_TO_LATIN: Record<string, string> = {
  "ا": "a", "أ": "a", "إ": "i", "آ": "a", "ب": "b", "ت": "t", "ث": "th", "ج": "j",
  "ح": "h", "خ": "kh", "د": "d", "ذ": "dh", "ر": "r", "ز": "z", "س": "s", "ش": "sh",
  "ص": "s", "ض": "d", "ط": "t", "ظ": "z", "ع": "", "غ": "gh", "ف": "f", "ق": "q",
  "ك": "k", "ل": "l", "م": "m", "ن": "n", "ه": "h", "و": "w", "ي": "y", "ة": "a",
  "ى": "a", "ء": "", "ؤ": "", "ئ": "",
};

export function transliterateArabic(input: string): string {
  return Array.from(input.normalize("NFKC"))
    .map((ch) => (ch in AR_TO_LATIN ? AR_TO_LATIN[ch] : ch))
    .join("");
}

/** Words that say nothing about identity; dropped before comparing. */
const STOPWORD_LIST = [
  "co", "company", "companies", "corp", "corporation", "inc", "llc", "ltd", "limited", "sarl", "sal", "sa", "s", "a", "l",
  "group", "trading", "trade", "for", "and", "the", "of", "est", "establishment", "general", "international", "intl",
  "holding", "holdings", "lebanon", "liban", "syria", "sharika", "sharikat", "mu", "muassasat",
];
// Stored in the same normalized form as name tokens (for example "llc" becomes "lc").
const STOPWORDS = new Set(STOPWORD_LIST.map((w) => searchKey(w)));

export function nameTokens(name: string): string[] {
  return searchKey(transliterateArabic(name))
    .split(" ")
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** Jaro Winkler similarity in [0, 1]. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aM = new Array<boolean>(a.length).fill(false);
  const bM = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, b.length);
    for (let j = lo; j < hi; j++) {
      if (bM[j] || a[i] !== b[j]) continue;
      aM[i] = bM[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let k = 0;
  let transpositions = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aM[i]) continue;
    while (!bM[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  const m = matches;
  const jaro = (m / a.length + m / b.length + (m - transpositions / 2) / m) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/**
 * Token set similarity: every token of the shorter name must find a close token in the longer one.
 * A one word name against a long name is penalised, so "Total" alone does not flag every "TOTAL ..." entity strongly.
 */
export function nameScore(queryTokens: string[], candidateTokens: string[]): number {
  if (!queryTokens.length || !candidateTokens.length) return 0;
  const [short, long] = queryTokens.length <= candidateTokens.length ? [queryTokens, candidateTokens] : [candidateTokens, queryTokens];
  let sum = 0;
  for (const t of short) {
    let best = 0;
    for (const u of long) {
      const s = jaroWinkler(t, u);
      if (s > best) best = s;
      if (best === 1) break;
    }
    sum += best;
  }
  let score = sum / short.length;
  if (short.length === 1 && long.length >= 3) score *= 0.92;
  return Math.round(score * 1000) / 1000;
}

/** "LAST, First Middle" (how the SDN list writes people) also as "First Middle LAST". */
export function nameVariants(name: string): string[] {
  const m = /^([^,]+),\s*(.+)$/.exec(name);
  return m ? [name, `${m[2]} ${m[1]}`] : [name];
}

export const POSSIBLE_MATCH_THRESHOLD = 0.9;

export interface ListName {
  entNum: number;
  name: string;
  kind: string;
  sdnType: string | null;
  programs: string | null;
  tokens: string[];
}

export interface Candidate {
  entNum: number;
  matchedName: string;
  kind: string;
  sdnType: string | null;
  programs: string | null;
  query: string;
  score: number;
}

/** Best matches above the threshold, one per SDN entity, highest first. */
export function findCandidates(queries: string[], list: ListName[], threshold = POSSIBLE_MATCH_THRESHOLD, max = 10): Candidate[] {
  const best = new Map<number, Candidate>();
  for (const q of queries) {
    const qt = nameTokens(q);
    if (!qt.length) continue;
    for (const n of list) {
      const s = nameScore(qt, n.tokens);
      if (s < threshold) continue;
      const prev = best.get(n.entNum);
      if (!prev || prev.score < s)
        best.set(n.entNum, { entNum: n.entNum, matchedName: n.name, kind: n.kind, sdnType: n.sdnType, programs: n.programs, query: q, score: s });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, max);
}

/** OFAC CSV: quoted fields, "-0-" for empty, CRLF lines, and an old style end of file byte (0x1A). */
export function parseOfacCsv(text: string): (string | null)[][] {
  const rows: (string | null)[][] = [];
  let row: (string | null)[] = [];
  let field = "";
  let quoted = false;
  let inQuotes = false;
  const push = () => {
    const v = quoted ? field : field.trim();
    row.push(!quoted && (v === "-0-" || v === "") ? null : v);
    field = "";
    quoted = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
      quoted = true;
    } else if (c === ",") push();
    else if (c === "\n") {
      push();
      if (row.some((v) => v !== null)) rows.push(row);
      row = [];
    } else if (c === "\r" || c === "\u001a") continue;
    else field += c;
  }
  push();
  if (row.some((v) => v !== null)) rows.push(row);
  return rows;
}
