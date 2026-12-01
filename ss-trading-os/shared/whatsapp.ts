import { normalizePhone } from "./text.js";

/** Fills {{variable}} placeholders. Unknown variables stay visible as [variable] so nothing is silently dropped. */
export function fillTemplate(body: string, vars: Record<string, string | null | undefined>): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, k: string) => {
    const v = vars[k];
    return v && v.trim() ? v.trim() : `[${k}]`;
  });
}

export function missingVariables(body: string, vars: Record<string, string | null | undefined>): string[] {
  return [...body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]!).filter((k) => !vars[k]?.trim());
}

/**
 * wa.me needs the full international number, digits only, no leading zeros or plus.
 * A local number (starting with a single 0) is refused: we cannot guess the country.
 */
export function whatsappNumber(raw: string | null | undefined): { ok: true; digits: string } | { ok: false; reason: "missing" | "local_number" | "too_short" } {
  if (!raw || !raw.trim()) return { ok: false, reason: "missing" };
  const trimmed = raw.trim();
  const digits = normalizePhone(trimmed);
  if (!trimmed.startsWith("+") && !trimmed.startsWith("00") && digits.startsWith("0")) return { ok: false, reason: "local_number" };
  if (digits.length < 8) return { ok: false, reason: "too_short" };
  return { ok: true, digits };
}

export function whatsappLink(digits: string, text: string): string {
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
