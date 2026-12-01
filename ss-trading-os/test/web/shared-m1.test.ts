import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { findCandidates, jaroWinkler, nameScore, nameTokens, nameVariants, parseOfacCsv, transliterateArabic, type ListName } from "../../shared/screening.js";
import { fillTemplate, missingVariables, whatsappLink, whatsappNumber } from "../../shared/whatsapp.js";
import { redFlags } from "../../shared/redflags.js";

describe("OFAC CSV parser", () => {
  it("handles quotes, -0- nulls, commas inside quotes, CRLF and the end of file byte", () => {
    const text = '36,"AEROCARIBBEAN AIRLINES",-0- ,"CUBA",-0- \r\n306,"BANCO NACIONAL DE CUBA",-0- ,"CUBA","a.k.a. ""BNC"", Havana"\r\n\u001a';
    expect(parseOfacCsv(text)).toEqual([
      ["36", "AEROCARIBBEAN AIRLINES", null, "CUBA", null],
      ["306", "BANCO NACIONAL DE CUBA", null, "CUBA", 'a.k.a. "BNC", Havana'],
    ]);
  });
});

describe("name matching", () => {
  it("Jaro Winkler basics", () => {
    expect(jaroWinkler("martha", "marhta")).toBeCloseTo(0.961, 2);
    expect(jaroWinkler("abc", "abc")).toBe(1);
    expect(jaroWinkler("", "abc")).toBe(0);
  });

  it("is symmetric and bounded", () => {
    fc.assert(fc.property(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }), (a, b) => {
      const s = jaroWinkler(a, b);
      return s >= 0 && s <= 1 && Math.abs(s - jaroWinkler(b, a)) < 1e-9;
    }));
  });

  it("drops company words and transliterates Arabic", () => {
    expect(nameTokens("Syrian Company for Information Technology LLC")).toEqual(["syrian", "information", "technology"]);
    expect(transliterateArabic("صباغ")).toBe("sbagh");
    expect(nameTokens("إحسان صباغ").length).toBe(2);
  });

  it("reorders LAST, First names from the SDN list", () => {
    expect(nameVariants("BIN ALI, Khodr Taher")).toEqual(["BIN ALI, Khodr Taher", "Khodr Taher BIN ALI"]);
  });

  const list: ListName[] = [
    { entNum: 22255, name: "SYRIAN COMPANY FOR INFORMATION TECHNOLOGY", kind: "primary", sdnType: null, programs: "NPWMD" },
    { entNum: 1, name: "Khodr Taher BIN ALI", kind: "primary", sdnType: "individual", programs: "PAARSSR-EO13894" },
    { entNum: 2, name: "ACME PETROLEUM SERVICES", kind: "primary", sdnType: null, programs: "SDGT" },
  ].map((n) => ({ ...n, tokens: nameTokens(n.name) }));

  it("flags close spellings as possible matches", () => {
    const c = findCandidates(["Syrian Co. for Information Technologies"], list);
    expect(c[0]?.entNum).toBe(22255);
    expect(findCandidates(["Khoder Taher Bin Ali"], list)[0]?.entNum).toBe(1);
  });

  it("does not flag unrelated names", () => {
    expect(findCandidates(["Sodicar", "Mekaconsul", "Garage Abu Ahmad"], list)).toEqual([]);
  });

  it("score is in [0, 1]", () => {
    fc.assert(fc.property(fc.array(fc.string({ minLength: 2, maxLength: 8 }), { maxLength: 4 }), fc.array(fc.string({ minLength: 2, maxLength: 8 }), { maxLength: 4 }), (a, b) => {
      const s = nameScore(a, b);
      return s >= 0 && s <= 1;
    }));
  });
});

describe("WhatsApp", () => {
  it("fills variables and marks missing ones", () => {
    expect(fillTemplate("Hello {{name}}, this is {{sender}}", { name: "Abu Ahmad", sender: "Marc" })).toBe("Hello Abu Ahmad, this is Marc");
    expect(fillTemplate("Hi {{name}}", {})).toBe("Hi [name]");
    expect(missingVariables("{{name}} {{sender}}", { sender: "Marc" })).toEqual(["name"]);
  });

  it("needs a full international number", () => {
    expect(whatsappNumber("+963 997 556 014")).toEqual({ ok: true, digits: "963997556014" });
    expect(whatsappNumber("00961 76 996 697")).toEqual({ ok: true, digits: "96176996697" });
    expect(whatsappNumber("0997 556 014")).toEqual({ ok: false, reason: "local_number" });
    expect(whatsappNumber("")).toEqual({ ok: false, reason: "missing" });
  });

  it("encodes Arabic text in the link", () => {
    expect(whatsappLink("963997556014", "مرحبا")).toBe("https://wa.me/963997556014?text=%D9%85%D8%B1%D8%AD%D8%A8%D8%A7");
  });
});

describe("red flag wording", () => {
  it("warns on informal payments, undeclared goods and structuring in both languages", () => {
    expect(redFlags("He wants a small bribe at the border")).toEqual(["payment_to_official"]);
    expect(redFlags("بدنا ندفع رشوة للجمارك")).toEqual(["payment_to_official"]);
    expect(redFlags("Can we ship it without an invoice?")).toEqual(["undeclared_goods"]);
    expect(redFlags("بيبيعنا بدون فاتورة")).toEqual(["undeclared_goods"]);
    expect(redFlags("split the cash payments to stay under the limit")).toEqual(["cash_structuring"]);
  });

  it("stays quiet on normal business notes", () => {
    for (const s of ["Visited the garage, interested in 5W-30", "طلب عرض سعر لزيت كاسترول", "Invoice sent by WhatsApp", "Customs broker confirmed paperwork", ""]) expect(redFlags(s)).toEqual([]);
  });
});
