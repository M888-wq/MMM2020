import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { matches, normalizeArabic, normalizePhone, searchKey } from "../../shared/text.js";

describe("Arabic normalization", () => {
  it("unifies alef variants, ta marbuta, alef maqsura and removes diacritics and tatweel", () => {
    expect(normalizeArabic("أحمد")).toBe(normalizeArabic("احمد"));
    expect(normalizeArabic("إسماعيل")).toBe("اسماعيل");
    expect(normalizeArabic("شركة")).toBe("شركه");
    expect(normalizeArabic("مصطفى")).toBe("مصطفي");
    expect(normalizeArabic("مُحَمَّد")).toBe("محمد");
    expect(normalizeArabic("صبـــاغ")).toBe("صباغ");
    expect(normalizeArabic("٠٩٩٧")).toBe("0997");
  });

  it("matches Arabic names regardless of spelling variants", () => {
    expect(matches("كراج أبو أحمد", "ابو احمد")).toBe(true);
    expect(matches("محطة الزهراء", "محطه")).toBe(true);
  });
});

describe("Latin transliteration", () => {
  it("matches common spelling variants of the same name", () => {
    for (const v of ["Sabbagh", "Sabagh", "Sabbag", "SABBAGH"]) expect(searchKey(v)).toBe(searchKey("Sabbagh"));
    expect(matches("Ihsan al-Sabbagh", "el sabagh")).toBe(true);
    expect(matches("Khoury Garage", "koury")).toBe(true);
  });
});

describe("phones", () => {
  it("compares by digits", () => {
    expect(normalizePhone("+961 76 996 697")).toBe(normalizePhone("0096176996697"));
    expect(normalizePhone("+963 997 556 014")).toBe("963997556014");
  });
});

describe("properties", () => {
  it("regression: counterexamples found by property tests stay fixed", () => {
    // "AL:0" punctuation before the al rule; U+FC3D Arabic ligature; chained rules khh, oou, ghh.
    for (const s of ["AL:0", "\uFC3D", "KhH", "oou", "ghH"]) expect(searchKey(searchKey(s)), s).toBe(searchKey(s));
  });
  it("searchKey is idempotent", () => {
    fc.assert(fc.property(fc.string(), (s) => searchKey(searchKey(s)) === searchKey(s)), { seed: 1079217888, path: "11:2:0:4:17:18:16:18:19:18:19:19:19", endOnFailure: true });
  });
  it("searchKey is idempotent for random input", () => {
    fc.assert(fc.property(fc.string(), (s) => searchKey(searchKey(s)) === searchKey(s)));
  });
  it("every string matches itself and the empty query", () => {
    fc.assert(fc.property(fc.string(), (s) => matches(s, s) && matches(s, "")));
  });
});
