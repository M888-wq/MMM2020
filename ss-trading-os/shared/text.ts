/**
 * Search normalization for Arabic and Latin names (SPEC 6.1).
 * Arabic: remove diacritics and tatweel, unify alef variants, ta marbuta to ha, alef maqsura to ya,
 * hamza seats to their base letter, Arabic Indic digits to Western digits.
 * Latin: lower case, strip accents, collapse doubled letters and common transliteration variants,
 * so "Sabbagh", "Sabagh" and "Sabbag" match.
 */
const ARABIC_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;
const TATWEEL = /ـ/g;

export function normalizeArabic(input: string): string {
  // NFKC first: presentation form ligatures (for example U+FC3D) become the plain letters the rules below expect.
  return input
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS, "")
    .replace(TATWEEL, "")
    .replace(/[آأإٱ]/g, "ا") // alef variants to bare alef
    .replace(/ة/g, "ه") // ta marbuta to ha
    .replace(/ى/g, "ي") // alef maqsura to ya
    .replace(/ؤ/g, "و") // waw with hamza to waw
    .replace(/ئ/g, "ي") // ya with hamza to ya
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function normalizeLatin(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['`’ʿʾ]/g, "") // apostrophes used for ain and hamza
    .replace(/[^\p{L}\p{N}\s]/gu, " ") // other punctuation separates words; must run before the "al" rule
    .replace(/\b(al|el)\s+/g, "al") // al-Sabbagh, el Sabbagh, alSabbagh
    .replace(/gh\b/g, "g") // Sabbagh / Sabbag
    .replace(/kh/g, "k")
    .replace(/ou/g, "u")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/([a-z])\1+/g, "$1"); // doubled letters
}

/** One key for searching: Arabic and Latin normalization plus whitespace and punctuation cleanup. */
function onePass(input: string): string {
  return normalizeLatin(normalizeArabic(input))
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The rules feed each other (for example "khh" becomes "kh" after doubled letters collapse, then "k"),
 * so apply them until nothing changes. Every rule shortens the text or is stable after one pass,
 * so this ends quickly; the cap is only a safety net.
 */
export function searchKey(input: string): string {
  let current = onePass(input);
  for (let i = 0; i < 20; i++) {
    const next = onePass(current);
    if (next === current) return current;
    current = next;
  }
  return current;
}

export function matches(haystack: string, query: string): boolean {
  const q = searchKey(query);
  if (!q) return true;
  const h = searchKey(haystack);
  return q.split(" ").every((part) => h.includes(part));
}

/** Phone numbers compared by digits only, so +961 76 996 697 and 0096176996697 match. */
export function normalizePhone(input: string): string {
  const digits = normalizeArabic(input).replace(/\D/g, "");
  return digits.startsWith("00") ? digits.slice(2) : digits;
}
