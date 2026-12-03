/**
 * Neutral, non blocking warnings for wording that suggests informal payments to officials, undeclared goods
 * or cash structuring (SPEC rule R8). The app never helps arrange these; it suggests legal advice.
 * Matching is on normalized text (Arabic and English). False positives are acceptable: the warning only informs.
 */
import { normalizeArabic } from "./text.js";

const PATTERNS: { code: string; re: RegExp }[] = [
  { code: "payment_to_official", re: /\b(bribe|bribes|bribing|kickback|baksheesh|bakshish|facilitation (payment|fee)|grease money|tip (the|for the) (officer|official|customs|border))\b/i },
  { code: "payment_to_official", re: /(رشو|رشاوي|براطيل|برطيل|بخشيش|اكراميه للموظف|اكراميه للجمارك|حلوان|دفعه تحت الطاوله|تحت الطاوله)/ },
  { code: "undeclared_goods", re: /\b(undeclared|under[- ]declar\w*|without (an )?invoice|no invoice|off the books|smuggl\w*|hide (the )?(goods|cartons|boxes)|false (invoice|paperwork|declaration)|fake (invoice|paperwork))\b/i },
  { code: "undeclared_goods", re: /(تهريب|مهرب|بدون فاتوره|بلا فاتوره|فاتوره مزوره|فواتير وهميه|بدون تصريح|تخفيض قيمه الفاتوره|بيان جمركي كاذب)/ },
  { code: "cash_structuring", re: /\b(split\b.{0,40}\b(to avoid|so we avoid|stay (under|below))|structur\w* (the )?(cash|payment)\w*|below the reporting (limit|threshold))/i },
  { code: "cash_structuring", re: /(تقسيم المبلغ لتجنب|تجزئه الدفعات لتجنب)/ },
];

export function redFlags(text: string | null | undefined): string[] {
  if (!text) return [];
  const t = normalizeArabic(text);
  return [...new Set(PATTERNS.filter((p) => p.re.test(t)).map((p) => p.code))];
}
