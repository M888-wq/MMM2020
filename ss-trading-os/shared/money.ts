/**
 * Money and exchange rate arithmetic (ADR-021). Amounts are integers in minor units; rates are decimal
 * strings meaning "units of the currency per 1 USD", handled as BigInt scaled by 10^8. No floating point
 * touches an amount or a rate.
 */

export const BASE = "USD" as const;

/** Lean currencies (SPEC 6.3). Every currency is stored with 2 minor digits, a storage convention only. */
export const CURRENCIES = {
  USD: { minor: 2, en: "US dollar", ar: "دولار أمريكي" },
  SYP: { minor: 2, en: "Syrian pound (new)", ar: "ليرة سورية (جديدة)" },
  SYP_OLD: { minor: 2, en: "Syrian pound (old)", ar: "ليرة سورية (قديمة)" },
  LBP: { minor: 2, en: "Lebanese pound", ar: "ليرة لبنانية" },
} as const;
export type Currency = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as Currency[];
export const FOREIGN_CURRENCIES = CURRENCY_CODES.filter((c) => c !== BASE);

export const RATE_TYPES = ["official_cbs", "parallel", "remittance", "lebanese_market", "our_transaction"] as const;
export type RateType = (typeof RATE_TYPES)[number];

export const SOURCE_TYPES = ["SOURCED", "QUOTED", "ASSUMPTION", "ILLUSTRATIVE"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const RATE_SCALE = 100_000_000n;
const RATE_DECIMALS = 8;

/** Arabic Indic and Persian digits, Arabic decimal and thousands separators, to ASCII. */
export function asciiDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".")
    .replace(/[٬,\s]/g, "");
}

/** "1,250.50" to 125050. Null when it is not a non negative amount with at most `minor` decimals. */
export function parseAmount(input: string, minor = 2): number | null {
  const s = asciiDigits(input.trim());
  const m = /^(\d{1,13})(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = m[2] ?? "";
  if (frac.length > minor) return null;
  const v = Number(m[1]) * 10 ** minor + Number(frac.padEnd(minor, "0") || "0");
  return Number.isSafeInteger(v) ? v : null;
}

/** Decimal rate string to a BigInt scaled by 10^8. Null unless a positive number with at most 8 decimals. */
export function parseRate(input: string): bigint | null {
  const s = asciiDigits(String(input).trim());
  const m = /^(\d{1,12})(?:\.(\d{1,8}))?$/.exec(s);
  if (!m) return null;
  const v = BigInt(m[1]!) * RATE_SCALE + BigInt((m[2] ?? "").padEnd(RATE_DECIMALS, "0") || "0");
  return v > 0n ? v : null;
}

export function rateToString(scaled: bigint): string {
  const int = scaled / RATE_SCALE;
  const frac = (scaled % RATE_SCALE).toString().padStart(RATE_DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${int}.${frac}` : `${int}`;
}

/** Canonical form of a valid rate string ("110.50" to "110.5"); null if invalid. */
export function normalizeRate(input: string | null | undefined): string | null {
  if (input == null || input === "") return null;
  const r = parseRate(input);
  return r === null ? null : rateToString(r);
}

/** The rate used for conversions: the mid of buy and sell when both exist, else whichever exists. */
export function midRate(buy: string | null | undefined, sell: string | null | undefined): string | null {
  const b = buy ? parseRate(buy) : null;
  const s = sell ? parseRate(sell) : null;
  if (b !== null && s !== null) return rateToString((b + s) / 2n);
  if (b !== null) return rateToString(b);
  if (s !== null) return rateToString(s);
  return null;
}

/** amount (minor units of the currency) divided by rate (currency per USD), in USD cents, half up. */
export function toUsdMinor(amountMinor: number, rate: string): number {
  const r = parseRate(rate);
  if (r === null) throw new Error(`Invalid rate: ${rate}`);
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new Error(`Invalid amount: ${amountMinor}`);
  const num = BigInt(amountMinor) * RATE_SCALE;
  const q = num / r;
  const rem = num % r;
  return Number(rem * 2n >= r ? q + 1n : q);
}

/** The rate implied by two amounts: `amountMinor` of the currency for `usdMinor` USD cents, 8 decimals, half up. */
export function impliedRate(amountMinor: number, usdMinor: number): string {
  if (usdMinor <= 0 || amountMinor <= 0) throw new Error("Both amounts must be positive.");
  const num = BigInt(amountMinor) * RATE_SCALE;
  const d = BigInt(usdMinor);
  const q = num / d;
  return rateToString((num % d) * 2n >= d ? q + 1n : q);
}

/** Splits `total` into parts proportional to `weights` (largest remainder), so the parts always add up to `total`. */
export function allocate(total: number, weights: number[]): number[] {
  const W = weights.reduce((s, w) => s + BigInt(w), 0n);
  if (weights.length === 0) return [];
  if (W === 0n) return weights.map((_, i) => (i === 0 ? total : 0));
  const T = BigInt(total);
  const base = weights.map((w) => (T * BigInt(w)) / W);
  const rems = weights.map((w, i) => ({ i, r: (T * BigInt(w)) % W }));
  let left = Number(T - base.reduce((s, b) => s + b, 0n));
  rems.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  const out = base.map(Number);
  for (let k = 0; left > 0; k++, left--) out[rems[k % rems.length]!.i]! += 1;
  return out;
}

/** 123456 to "1234.56" (plain, for CSV and inputs). */
export function formatMinor(minor: number, digits = 2): string {
  const neg = minor < 0;
  const a = Math.abs(minor);
  const s = String(a).padStart(digits + 1, "0");
  const out = digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s;
  return neg ? `-${out}` : out;
}

/** Days between two ISO dates (YYYY-MM-DD or full ISO), whole days. */
export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(fromIso.length === 10 ? `${fromIso}T00:00:00Z` : fromIso);
  const b = Date.parse(toIso.length === 10 ? `${toIso}T00:00:00Z` : toIso);
  return Math.floor((b - a) / 86_400_000);
}

export const DEFAULT_STALE_DAYS = 30;

/** Provenance rule (DATA_MODEL conventions). Returns the missing field names, empty when valid. */
export interface Provenance {
  source_type: SourceType;
  source_url?: string | null;
  source_date?: string | null;
  source_who?: string | null;
  source_note?: string | null;
}
export function provenanceProblems(p: Provenance): string[] {
  const missing: string[] = [];
  const has = (v: string | null | undefined) => typeof v === "string" && v.trim().length > 0;
  if (p.source_type === "SOURCED") {
    if (!has(p.source_url)) missing.push("source_url");
    if (!has(p.source_date)) missing.push("source_date");
  } else if (p.source_type === "QUOTED") {
    if (!has(p.source_who)) missing.push("source_who");
    if (!has(p.source_date)) missing.push("source_date");
  } else if (p.source_type === "ASSUMPTION") {
    if (!has(p.source_who)) missing.push("source_who");
    if (!has(p.source_note)) missing.push("source_note");
  }
  return missing;
}
