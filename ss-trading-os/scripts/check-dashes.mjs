#!/usr/bin/env node
// Fails if any tracked text file under the given folders contains an en dash (U+2013) or em dash (U+2014).
// Usage: node scripts/check-dashes.mjs [dir ...]   (defaults to the ss-trading-os folder)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const targets = process.argv.slice(2).length ? process.argv.slice(2) : [root];
const exts = new Set([".md", ".json", ".ts", ".tsx", ".js", ".mjs", ".css", ".html", ".txt", ".yml", ".yaml"]);
const skip = new Set(["node_modules", ".git", "dist", "build", "coverage"]);
const bad = new RegExp("[\\u2013\\u2014]");
const hits = [];

function walk(p) {
  const s = statSync(p);
  if (s.isDirectory()) {
    for (const name of readdirSync(p)) if (!skip.has(name)) walk(join(p, name));
  } else if (exts.has(extname(p))) {
    readFileSync(p, "utf8").split("\n").forEach((line, i) => {
      if (bad.test(line)) hits.push(`${p}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
}

targets.forEach((t) => walk(resolve(t)));
if (hits.length) {
  console.error(`Found ${hits.length} line(s) with an en dash or em dash:\n` + hits.join("\n"));
  process.exit(1);
}
console.log("No en dashes or em dashes found.");
