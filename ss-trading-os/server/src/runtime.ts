import { loadConfig, loadDotEnv, type Config } from "./config.js";
import { openDatabase, type DB } from "./db/connection.js";
import { appliedVersions, migrateUp, pendingMigrations } from "./db/migrate.js";
import { snapshot } from "./backup/backup.js";
import { runNumbersSeedIfNeeded, runSeedIfNeeded } from "./seed.js";

export function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ level, at: new Date().toISOString(), msg, ...extra }));
}

/** Shared start up for the server and CLI tools: config, database, integrity check, safe migrations. */
export async function bootstrap(): Promise<{ cfg: Config; db: DB }> {
  loadDotEnv(process.env.SSTOS_ENV_FILE ?? ".env");
  const cfg = loadConfig();
  const db = openDatabase(cfg.dbPath);
  const pending = pendingMigrations(db);
  if (pending.length > 0) {
    if (appliedVersions(db).length > 0) {
      const path = await snapshot(db, cfg, "pre_migration");
      log("info", "pre migration backup taken", { path });
    }
    const applied = migrateUp(db);
    log("info", "migrations applied", { versions: applied.map((m) => m.version) });
  }
  if (runSeedIfNeeded(db)) log("info", "seed data added (8 suppliers, 6 open item tasks, WhatsApp templates, registration tracker)");
  if (runNumbersSeedIfNeeded(db)) log("info", "seed data added (7 brand names, no prices)");
  return { cfg, db };
}
