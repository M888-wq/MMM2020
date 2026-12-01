#!/usr/bin/env node
// One command update (SPEC section 14): snapshot, pull, install, build, restart, health check, automatic rollback.
// Usage (from the app folder, as the app's OS user):
//   SSTOS_ENV_FILE=/path/live.env SSTOS_RESTART_CMD="sudo systemctl restart ss-trading-os@live" node scripts/update.mjs
// Options: --no-pull (use the code already checked out), --health-timeout 60
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import Database from "better-sqlite3";

const { values } = parseArgs({ options: { "no-pull": { type: "boolean", default: false }, "health-timeout": { type: "string", default: "60" } } });
const envFile = process.env.SSTOS_ENV_FILE;
const restartCmd = process.env.SSTOS_RESTART_CMD;
if (!envFile || !existsSync(envFile) || !restartCmd) {
  console.error("Set SSTOS_ENV_FILE (an existing env file) and SSTOS_RESTART_CMD (how to restart this instance).");
  process.exit(2);
}
const env = Object.fromEntries(
  readFileSync(envFile, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const port = env.SSTOS_PORT ?? "8080";
const scheme = env.SSTOS_TLS_CERT ? "https" : "http";
const healthUrl = process.env.SSTOS_HEALTH_URL ?? `${scheme}://127.0.0.1:${port}/api/health/live`;
const dbPath = join(env.SSTOS_DATA_DIR ?? "./data/dev", "sstos.sqlite");

const run = (cmd) => {
  console.log(`$ ${cmd}`);
  execSync(cmd, { stdio: "inherit", env: { ...process.env, SSTOS_ENV_FILE: envFile } });
};
const applied = () => {
  if (!existsSync(dbPath)) return [];
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version);
  } catch {
    return [];
  } finally {
    db.close();
  }
};
async function healthy() {
  const deadline = Date.now() + Number(values["health-timeout"]) * 1000;
  // Self signed LAN certificates: the health check only talks to this machine.
  if (scheme === "https") process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  while (Date.now() < deadline) {
    try {
      const r = await fetch(healthUrl);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const prev = execSync("git rev-parse HEAD").toString().trim();
const before = applied();
console.log(`Current version ${prev.slice(0, 8)}, migrations ${before.join(", ") || "none"}`);
run("node dist/server/cli/backup-now.js --snapshot-only");

try {
  if (!values["no-pull"]) run("git pull --ff-only");
  run("npm ci --no-audit --no-fund");
  run("npm run build");
  run(restartCmd);
  if (!(await healthy())) throw new Error(`Health check failed: ${healthUrl}`);
  const next = execSync("git rev-parse HEAD").toString().trim();
  console.log(`UPDATE OK: ${prev.slice(0, 8)} -> ${next.slice(0, 8)}`);
} catch (e) {
  console.error(`UPDATE FAILED: ${e instanceof Error ? e.message : e}. Rolling back to ${prev.slice(0, 8)}.`);
  const added = applied().filter((v) => !before.includes(v));
  try {
    if (added.length > 0) run(`node dist/server/cli/migrate.js --down ${added.length}`);
    run(`git checkout --detach ${prev}`);
    run("npm ci --no-audit --no-fund");
    run("npm run build");
    run(restartCmd);
    if (await healthy()) {
      console.error(`ROLLED BACK to ${prev.slice(0, 8)}. The app is running the previous version. Run "git checkout main" before the next update.`);
    } else {
      console.error("ROLLBACK DID NOT RESTORE HEALTH. Follow docs/RUNBOOK_RESTORE.md (restore the snapshot taken at the start of this update).");
    }
  } catch (re) {
    console.error(`ROLLBACK FAILED: ${re instanceof Error ? re.message : re}. Follow docs/RUNBOOK_RESTORE.md.`);
  }
  process.exit(1);
}
