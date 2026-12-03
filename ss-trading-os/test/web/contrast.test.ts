import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dirname, "../../web/src/styles/tokens.css"), "utf8");

function block(selector: RegExp): string {
  const m = selector.exec(css);
  if (!m) throw new Error(`block not found: ${selector}`);
  return m[1]!;
}

function vars(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

const primitives = vars(block(/^:root \{([\s\S]*?)\n\}/m));
const themes = {
  dark: vars(block(/:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/)),
  light: vars(block(/:root\[data-theme="light"\] \{([\s\S]*?)\n\}/)),
};

function resolve(theme: Record<string, string>, name: string): string {
  let v = theme[name] ?? primitives[name];
  for (let i = 0; i < 5 && v?.startsWith("var("); i++) {
    const ref = v.slice(4, -1);
    v = theme[ref] ?? primitives[ref];
  }
  if (!v || !v.startsWith("#")) throw new Error(`cannot resolve ${name}: ${v}`);
  return v;
}

function luminance(hex: string): number {
  const n = hex.replace("#", "");
  const rgb = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

// Text pairs need 4.5:1; UI component boundaries (focus ring) need 3:1 (WCAG 2.2 AA).
const TEXT_PAIRS: [string, string][] = [
  ["--c-text", "--c-bg"],
  ["--c-text", "--c-panel"],
  ["--c-text-muted", "--c-panel"],
  ["--c-primary", "--c-panel"],
  ["--c-primary", "--c-surface-2"],
  ["--c-text", "--c-surface"],
  ["--c-text", "--c-surface-2"],
  ["--c-text-muted", "--c-bg"],
  ["--c-text-muted", "--c-surface"],
  ["--c-text-muted", "--c-surface-2"],
  ["--c-primary", "--c-bg"],
  ["--c-primary", "--c-surface"],
  ["--c-on-primary", "--c-primary"],
  ["--c-on-fill", "--c-fill"],
  ["--c-warn", "--c-surface"],
  ["--c-ok", "--c-surface"],
  ["--c-danger", "--c-surface"],
  ["--c-warn", "--c-bg"],
  ["--c-ok", "--c-bg"],
  ["--c-danger", "--c-bg"],
];

describe("WCAG AA contrast", () => {
  for (const [name, theme] of Object.entries(themes)) {
    for (const [fg, bg] of TEXT_PAIRS) {
      it(`${name}: ${fg} on ${bg} is at least 4.5:1`, () => {
        expect(contrast(resolve(theme, fg), resolve(theme, bg))).toBeGreaterThanOrEqual(4.5);
      });
    }
    it(`${name}: focus ring is at least 3:1 against the background`, () => {
      expect(contrast(resolve(theme, "--c-focus"), resolve(theme, "--c-bg"))).toBeGreaterThanOrEqual(3);
    });
  }
});
