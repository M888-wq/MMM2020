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
  const chars = Array.from(input.normalize("NFKC"));
  return chars
    .map((ch, i) => {
      const prev = chars[i - 1];
      const inWord = prev !== undefined && /[\u0600-\u06FF]/.test(prev);
      // Inside a word, waw and ya are usually the long vowels u and i (مخلوف: makhluf, رامي: rami).
      if (inWord && ch === "\u0648") return "u";
      if (inWord && ch === "\u064A") return "i";
      return ch in AR_TO_LATIN ? AR_TO_LATIN[ch] : ch;
    })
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

/** Spelling variants of very common given names, so they compare as one word. */
const CANONICAL: [RegExp, string][] = [
  [/^m[ou]hamm?[ae]d$|^mohd$|^mhmd$/, "muhamad"],
  [/^ahm[ae]d$|^ahmd$/, "ahmad"],
  [/^h[ou]s+[aeiy]+n$/, "husain"],
  [/^mahm[ou]+d$/, "mahmud"],
];

/**
 * Identity tokens of a name. Arabic articles ("al-", "el-", "ال") carry no identity and are dropped,
 * and the "Abd al-/Abdel/Abdul" forms become "abd" plus the name, so the many spellings compare alike.
 */
export function nameTokens(name: string): string[] {
  const noArabicArticle = name.normalize("NFKC").replace(/(^|[\s\u00A0,(-])\u0627\u0644(?=[\u0600-\u06FF]{2,})/g, "$1");
  const latin = transliterateArabic(noArabicArticle)
    .replace(/\babd(?:[\s'\u2019-]*(?:al|el|ul|il))?[\s'\u2019-]*(?=[a-z]{3,})/gi, "abd ")
    .replace(/\b(?:al|el|ul)[\s'\u2019-]+(?=[a-z])/gi, "");
  return searchKey(latin)
    .split(" ")
    .map((t) => CANONICAL.find(([re]) => re.test(t))?.[1] ?? t)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t) && t !== "al" && t !== "el");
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

export type Weight = (token: string) => number;

const ARABIC_RE = /[\u0600-\u06FF]/;
export function hasArabic(s: string): boolean {
  return ARABIC_RE.test(s);
}

/** Consonant skeleton: Arabic is written without short vowels, so "mkhlwf" and "makhluf" both become "mkhlf". */
export function skeleton(token: string): string {
  // The first letter stays (an initial alif is a real letter: Ahmad is not Hamd).
  return (token[0] ?? "") + token.slice(1).replace(/[aeiouwy]/g, "").replace(/(.)\1+/g, "$1");
}

function tokenSim(a: string, b: string, viaSkeleton: boolean): number {
  const direct = jaroWinkler(a, b);
  if (!viaSkeleton) return direct;
  const sa = skeleton(a);
  const sb = skeleton(b);
  // Skeletons of very short words say nothing ("abu" and "bio" would both be "ab").
  if (sa.length < 3 || sb.length < 3) return direct;
  // Same consonants in the same order = the same Arabic name written with or without vowels.
  return sa === sb ? Math.max(direct, 0.97) : direct;
}

/** Weighted share of `from` tokens that find a close token in `to` (each token counted by its weight). */
function coverage(from: string[], to: string[], weight: Weight, viaSkeleton = false): number {
  let num = 0;
  let den = 0;
  for (const t of from) {
    let best = 0;
    for (const u of to) {
      const s = tokenSim(t, u, viaSkeleton);
      if (s > best) best = s;
      if (best === 1) break;
    }
    const w = weight(t);
    num += w * (best >= 0.85 ? best : 0);
    den += w;
  }
  return den ? num / den : 0;
}

/**
 * Two way, weighted similarity (ADR-019):
 * - how much of the QUERY is found in the listed name (counts double: a missed true match is the costly error),
 * - how much of the LISTED name is found in the query.
 * Rare words weigh more than common ones ("bank", "commercial", "Ahmad"), using weights from the list itself.
 */
export function nameScore(queryTokens: string[], candidateTokens: string[], weight: Weight = () => 1, viaSkeleton = false): number {
  if (!queryTokens.length || !candidateTokens.length) return 0;
  const q = coverage(queryTokens, candidateTokens, weight, viaSkeleton);
  const c = coverage(candidateTokens, queryTokens, weight, viaSkeleton);
  return Math.round(((2 * q + c) / 3) * 1000) / 1000;
}

/** Inverse document frequency of each token across the list: rare tokens identify, common ones do not. */
export type WeightFn = Weight & { rareAt?: number };

/**
 * Inverse document frequency from the list itself: rare tokens identify, common ones do not.
 * Trade words around a listed name ("Hamsho Lubricants") are handled by listedNameContained.
 */
export function idfWeights(list: { tokens: string[] }[]): WeightFn {
  const df = new Map<string, number>();
  for (const n of list) for (const t of new Set(n.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  const n = Math.max(list.length, 1);
  const maxW = Math.log(n);
  const fn: WeightFn = (t) => {
    const d = df.get(t);
    return d ? Math.max(0.5, Math.log(n / d)) : maxW;
  };
  // A token found in at most 50 listed names counts as rare (identifying).
  fn.rareAt = Math.log(n / 50);
  return fn;
}

/**
 * Second path to a flag: every word of the LISTED name appears in the party's name, and at least one of
 * those words is rare. Catches "Hamsho Lubricants SARL" for "HAMSHO INTERNATIONAL GROUP" whatever else the
 * party name contains. A one word listed name needs a near exact match ("MOLLY" must not flag "Liqui Moly").
 */
function listedNameContained(queryTokens: string[], candidateTokens: string[], weight: WeightFn, viaSkeleton: boolean): number {
  let rareHit = false;
  let min = 1;
  for (const u of candidateTokens) {
    let best = 0;
    for (const t of queryTokens) best = Math.max(best, tokenSim(t, u, viaSkeleton));
    min = Math.min(min, best);
    if (best >= 0.9 && (weight.rareAt === undefined || weight(u) >= weight.rareAt)) rareHit = true;
  }
  const need = candidateTokens.length === 1 ? 0.99 : 0.9;
  return rareHit && min >= need ? Math.round(min * 1000) / 1000 : 0;
}

/** "LAST, First Middle" (how the SDN list writes people) also as "First Middle LAST". */
export function nameVariants(name: string): string[] {
  const m = /^([^,]+),\s*(.+)$/.exec(name);
  return m ? [name, `${m[2]} ${m[1]}`] : [name];
}

export const POSSIBLE_MATCH_THRESHOLD = 0.85;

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
export function findCandidates(queries: string[], list: ListName[], threshold = POSSIBLE_MATCH_THRESHOLD, max = 10, weight: WeightFn = () => 1): Candidate[] {
  const best = new Map<number, Candidate>();
  for (const q of queries) {
    const qt = nameTokens(q);
    if (!qt.length) continue;
    const arabic = hasArabic(q);
    for (const n of list) {
      let s = nameScore(qt, n.tokens, weight, arabic);
      if (s < threshold) s = Math.max(s, listedNameContained(qt, n.tokens, weight, arabic));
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
