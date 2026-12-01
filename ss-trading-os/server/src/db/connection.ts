import Database from "better-sqlite3";

export type DB = Database.Database;

export class IntegrityError extends Error {}

/**
 * Opens the database with crash safe settings (ADR-004) and refuses to start if the file is damaged.
 * WAL + synchronous=FULL means a committed transaction survives a sudden power cut.
 */
export function openDatabase(path: string, opts: { readonly?: boolean } = {}): DB {
  const db = new Database(path, { readonly: opts.readonly ?? false, fileMustExist: opts.readonly ?? false });
  if (!opts.readonly) {
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = FULL");
  }
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  const result = db.pragma("integrity_check", { simple: true });
  if (result !== "ok") {
    db.close();
    throw new IntegrityError(
      `Database integrity check failed for ${path}: ${String(result)}. Do not use this file. Restore from the latest backup (docs/RUNBOOK_RESTORE.md).`,
    );
  }
  return db;
}

/** Folds the WAL into the main file. Called on clean shutdown and before archives. */
export function checkpoint(db: DB): void {
  db.pragma("wal_checkpoint(TRUNCATE)");
}
