import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DB } from "./connection.js";
import { nowIso } from "../lib/time.js";

export interface Migration {
  version: number;
  name: string;
  up: string;
  down: string;
}

export function migrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.SSTOS_MIGRATIONS_DIR,
    join(here, "migrations"), // bundled build: dist/server/migrations
    resolve(here, "../../migrations"), // source: server/src/db -> server/migrations
    resolve("server/migrations"),
  ].filter((c): c is string => Boolean(c));
  const found = candidates.find((c) => existsSync(join(c, "0001_init.sql")));
  if (!found) throw new Error(`Migrations folder not found. Looked in: ${candidates.join(", ")}`);
  return found;
}

export function loadMigrations(dir = migrationsDir()): Migration[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f) && !f.endsWith(".down.sql"))
    .sort()
    .map((f) => {
      const version = Number(f.slice(0, 4));
      const name = f.slice(5, -4);
      const downFile = join(dir, f.replace(/\.sql$/, ".down.sql"));
      if (!existsSync(downFile)) throw new Error(`Migration ${f} has no down file. Every migration must be reversible.`);
      return { version, name, up: readFileSync(join(dir, f), "utf8"), down: readFileSync(downFile, "utf8") };
    });
}

function ensureTable(db: DB): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)",
  );
}

export function appliedVersions(db: DB): number[] {
  ensureTable(db);
  return (db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as { version: number }[]).map(
    (r) => r.version,
  );
}

export function pendingMigrations(db: DB, migrations: Migration[] = loadMigrations()): Migration[] {
  const done = new Set(appliedVersions(db));
  return migrations.filter((m) => !done.has(m.version));
}

/**
 * Applies pending migrations, each in its own transaction.
 * If the database already has data, `beforeMigrate` runs first (the caller takes a pre migration backup).
 */
export function migrateUp(
  db: DB,
  opts: { migrations?: Migration[]; beforeMigrate?: (pending: Migration[]) => void } = {},
): Migration[] {
  const all = opts.migrations ?? loadMigrations();
  const done = new Set(appliedVersions(db));
  const pending = all.filter((m) => !done.has(m.version));
  if (pending.length === 0) return [];
  if (done.size > 0 && opts.beforeMigrate) opts.beforeMigrate(pending);
  for (const m of pending) {
    db.transaction(() => {
      db.exec(m.up);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        m.version,
        m.name,
        nowIso(),
      );
    })();
  }
  return pending;
}

/** Reverts the most recent `steps` migrations. Used for rollback after a failed update. */
export function migrateDown(db: DB, steps = 1, migrations: Migration[] = loadMigrations()): Migration[] {
  const byVersion = new Map(migrations.map((m) => [m.version, m]));
  const applied = appliedVersions(db).reverse().slice(0, steps);
  const reverted: Migration[] = [];
  for (const v of applied) {
    const m = byVersion.get(v);
    if (!m) throw new Error(`Cannot revert migration ${v}: file not found.`);
    db.transaction(() => {
      db.exec(m.down);
      db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(v);
    })();
    reverted.push(m);
  }
  return reverted;
}
