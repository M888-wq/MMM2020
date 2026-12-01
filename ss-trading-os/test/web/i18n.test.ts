import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../web/src/i18n/en.json";
import ar from "../../web/src/i18n/ar.json";

type Tree = { [k: string]: string | Tree };

/** Keys with plural suffixes are grouped by their base key, since Arabic needs more plural forms than English. */
function keys(t: Tree, prefix = ""): Set<string> {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(t)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.add(full.replace(/_(zero|one|two|few|many|other)$/, ""));
    else for (const x of keys(v, full)) out.add(x);
  }
  return out;
}

function values(t: Tree): string[] {
  return Object.values(t).flatMap((v) => (typeof v === "string" ? [v] : values(v)));
}

describe("translations", () => {
  it("every key exists in both Arabic and English", () => {
    const e = keys(en as Tree);
    const a = keys(ar as Tree);
    expect([...e].filter((k) => !a.has(k)), "missing in ar").toEqual([]);
    expect([...a].filter((k) => !e.has(k)), "missing in en").toEqual([]);
  });

  it("no translation is empty", () => {
    for (const v of [...values(en as Tree), ...values(ar as Tree)]) expect(v.trim().length).toBeGreaterThan(0);
  });

  it("every t() key used in the web source exists", () => {
    const e = keys(en as Tree);
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d, { withFileTypes: true })) {
        if (f.isDirectory()) walk(join(d, f.name));
        else if (/\.tsx?$/.test(f.name)) files.push(join(d, f.name));
      }
    };
    walk(join(import.meta.dirname, "../../web/src"));
    const used = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((k) => !e.has(k))).toEqual([]);
  });
});
