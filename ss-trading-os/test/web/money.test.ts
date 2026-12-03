import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { allocate, CURRENCIES, midRate, parseAmount, parseRate, rateToString, toUsdMinor, formatMinor } from "../../shared/money.js";

describe("money: currencies", () => {
  it("has USD as base and the four Lean currencies", () => {
    expect(Object.keys(CURRENCIES).sort()).toEqual(["LBP", "SYP", "SYP_OLD", "USD"]);
    for (const c of Object.values(CURRENCIES)) expect(c.minor).toBe(2);
  });
});

describe("money: parsing", () => {
  it("parses amounts to integer minor units without floating point", () => {
    expect(parseAmount("12.34")).toBe(1234);
    expect(parseAmount("0.1")).toBe(10);
    expect(parseAmount("1,250,000")).toBe(125000000);
    expect(parseAmount("١٢٣٫٥")).toBe(12350); // Arabic digits and decimal separator
    expect(parseAmount("12.345")).toBeNull(); // more precision than the currency has
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("")).toBeNull();
  });

  it("parses rates as scaled integers (8 decimals)", () => {
    expect(parseRate("11000")).toBe(1100000000000n);
    expect(parseRate("89500.5")).toBe(8950050000000n);
    expect(parseRate("0")).toBeNull();
    expect(parseRate("1.123456789")).toBeNull();
    expect(rateToString(parseRate("110.50")!)).toBe("110.5");
    expect(rateToString(parseRate("1")!)).toBe("1");
  });

  it("mid rate of buy and sell, or the one given", () => {
    expect(midRate("100", "102")).toBe("101");
    expect(midRate("100", "101")).toBe("100.5");
    expect(midRate(null, "101")).toBe("101");
    expect(midRate("99", null)).toBe("99");
    expect(midRate(null, null)).toBeNull();
  });
});

describe("money: conversion to USD", () => {
  it("converts with half up rounding in cents", () => {
    // 1,100,000.00 SYP at 11,000 SYP per USD = 100.00 USD
    expect(toUsdMinor(110000000, "11000")).toBe(10000);
    // 1.00 SYP at 3 per USD = 0.333.. USD -> 0.33
    expect(toUsdMinor(100, "3")).toBe(33);
    // 2.00 at 3 -> 0.666.. -> 0.67
    expect(toUsdMinor(200, "3")).toBe(67);
    expect(toUsdMinor(5000, "1")).toBe(5000);
  });

  it("is monotonic and never negative", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e12 }), fc.integer({ min: 0, max: 1e12 }), fc.integer({ min: 1, max: 200000 }), (a, b, r) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const rate = String(r);
        expect(toUsdMinor(lo, rate)).toBeLessThanOrEqual(toUsdMinor(hi, rate));
        expect(toUsdMinor(lo, rate)).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});

describe("money: allocation", () => {
  it("splits a total by weights so the parts always add up", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e12 }), fc.array(fc.integer({ min: 1, max: 1e9 }), { minLength: 1, maxLength: 12 }), (total, weights) => {
        const parts = allocate(total, weights);
        expect(parts.reduce((s, p) => s + p, 0)).toBe(total);
        expect(parts.every((p) => p >= 0)).toBe(true);
      }),
    );
  });
});

describe("money: display", () => {
  it("formats minor units as a plain decimal string", () => {
    expect(formatMinor(123456)).toBe("1234.56");
    expect(formatMinor(5)).toBe("0.05");
  });
});
