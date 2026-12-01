import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdtempSync } from "node:fs";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import * as tar from "tar";
import { Decrypter, Encrypter } from "age-encryption";
import type { DB } from "../db/connection.js";
import { openDatabase } from "../db/connection.js";
import { newId } from "../lib/ids.js";
import { nowIso } from "../lib/time.js";

export interface BackupConfig {
  dbPath: string;
  documentsDir: string;
  backupsDir: string;
  instance: string;
  backupRecipients: string[];
  backupDirs: string[];
}

export const SNAPSHOT_KEEP = 48;
export const PRE_MIGRATION_KEEP = 10;
export const ARCHIVE_KEEP = 30;
export const SNAPSHOT_MAX_AGE_MS = 2 * 60 * 60 * 1000;
export const ARCHIVE_MAX_AGE_MS = 26 * 60 * 60 * 1000;

function stamp(iso = nowIso()): string {
  return iso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function startRun(db: DB, kind: string, destination: string | null): string {
  const id = newId();
  db.prepare("INSERT INTO backup_runs (id, kind, started_at, status, destination) VALUES (?,?,?,'running',?)").run(id, kind, nowIso(), destination);
  return id;
}

function finishRun(db: DB, id: string, r: { ok: boolean; path?: string; bytes?: number; error?: string }): void {
  db.prepare("UPDATE backup_runs SET finished_at = ?, status = ?, path = ?, bytes = ?, error = ? WHERE id = ?").run(
    nowIso(),
    r.ok ? "ok" : "failed",
    r.path ?? null,
    r.bytes ?? null,
    r.error ?? null,
    id,
  );
}

/** Deletes only our own old backups (names matching `pattern`), never anything else in the folder. */
function prune(dir: string, keep: number, pattern: RegExp, folders: boolean): void {
  if (!existsSync(dir)) return;
  const entries = readdirSync(dir).filter((e) => pattern.test(e)).sort();
  for (const e of entries.slice(0, Math.max(0, entries.length - keep))) rmSync(join(dir, e), { recursive: folders, force: true });
}

const STAMP_RE = "\\d{8}T\\d{6}Z";
function archiveName(instance: string): RegExp {
  return new RegExp(`^sstos-${instance.replace(/[^a-z0-9_-]/gi, "")}-${STAMP_RE}\\.tar\\.gz\\.age$`);
}

/** Consistent copy of the live database (SQLite online backup) plus the documents folder. */
async function copyInto(db: DB, cfg: BackupConfig, target: string): Promise<number> {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const dbCopy = join(target, "sstos.sqlite");
  await db.backup(dbCopy);
  if (existsSync(cfg.documentsDir)) cpSync(cfg.documentsDir, join(target, "documents"), { recursive: true });
  else mkdirSync(join(target, "documents"));
  writeFileSync(join(target, "manifest.json"), JSON.stringify({ app: "ss-trading-os", instance: cfg.instance, createdAt: nowIso(), format: 1 }, null, 2));
  return statSync(dbCopy).size;
}

export async function snapshot(db: DB, cfg: BackupConfig, kind: "snapshot" | "pre_migration" = "snapshot"): Promise<string> {
  const folder = kind === "snapshot" ? "snapshots" : "pre-migration";
  const target = join(cfg.backupsDir, folder, stamp());
  const runId = startRun(db, kind, target);
  try {
    const bytes = await copyInto(db, cfg, target);
    finishRun(db, runId, { ok: true, path: target, bytes });
    prune(join(cfg.backupsDir, folder), kind === "snapshot" ? SNAPSHOT_KEEP : PRE_MIGRATION_KEEP, new RegExp(`^${STAMP_RE}$`), true);
    return target;
  } catch (e) {
    finishRun(db, runId, { ok: false, error: String(e) });
    throw e;
  }
}

/**
 * Daily off laptop copy: snapshot, tar.gz, encrypt to every partner's age key (ADR-013), write to each destination.
 * Each destination is recorded separately so an unplugged drive shows up as its own failure.
 */
export async function archive(db: DB, cfg: BackupConfig): Promise<{ ok: string[]; failed: { dir: string; error: string }[] }> {
  const ok: string[] = [];
  const failed: { dir: string; error: string }[] = [];
  if (cfg.backupRecipients.length === 0 || cfg.backupDirs.length === 0) {
    const runId = startRun(db, "archive", null);
    const error = "Off laptop backup is not configured. Set SSTOS_BACKUP_RECIPIENTS and SSTOS_BACKUP_DIRS (docs/RUNBOOK_RESTORE.md).";
    finishRun(db, runId, { ok: false, error });
    return { ok, failed: [{ dir: "(none)", error }] };
  }
  const work = mkdtempSync(join(tmpdir(), "sstos-archive-"));
  try {
    const staging = join(work, "backup");
    await copyInto(db, cfg, staging);
    const tarFile = join(work, "backup.tar.gz");
    await tar.create({ gzip: true, file: tarFile, cwd: staging, portable: true }, ["."]);
    const enc = new Encrypter();
    for (const r of cfg.backupRecipients) enc.addRecipient(r);
    const cipher = await enc.encrypt(readFileSync(tarFile));
    const name = `sstos-${cfg.instance}-${stamp()}.tar.gz.age`;
    for (const dir of cfg.backupDirs) {
      const runId = startRun(db, "archive", dir);
      try {
        if (!existsSync(dir)) throw new Error(`Destination folder not found: ${dir}. Is the drive plugged in?`);
        const out = join(dir, name);
        writeFileSync(out, cipher, { mode: 0o600 });
        finishRun(db, runId, { ok: true, path: out, bytes: cipher.length });
        prune(dir, ARCHIVE_KEEP, archiveName(cfg.instance), false);
        ok.push(out);
      } catch (e) {
        finishRun(db, runId, { ok: false, error: e instanceof Error ? e.message : String(e) });
        failed.push({ dir, error: e instanceof Error ? e.message : String(e) });
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { ok, failed };
}

/** Decrypts an archive with one partner's identity and unpacks it into an empty folder, then checks integrity. */
export interface RestoreResult {
  dbPath: string;
  tables: Record<string, number>;
  manifest: { app?: string; instance?: string; createdAt?: string };
}

/**
 * age gives confidentiality, not proof of who made the file: anyone with the public keys can create an archive.
 * So the manifest is checked and shown, and the operator must confirm the creation time (RUNBOOK_RESTORE.md).
 */
export async function restoreArchive(file: string, identity: string, targetDir: string, expectInstance?: string): Promise<RestoreResult> {
  if (existsSync(targetDir) && readdirSync(targetDir).length > 0) throw new Error(`Restore target must be empty: ${targetDir}`);
  mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  const dec = new Decrypter();
  dec.addIdentity(identity.trim());
  const plain = await dec.decrypt(readFileSync(file));
  const tarFile = join(targetDir, "..", `.${basename(targetDir)}.restore.tar.gz`);
  writeFileSync(tarFile, plain, { mode: 0o600 });
  try {
    await tar.extract({ file: tarFile, cwd: targetDir });
  } finally {
    rmSync(tarFile, { force: true });
  }
  const manifestPath = join(targetDir, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error("Archive has no manifest.json. It was not made by SS Trading OS. Do not use it.");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as RestoreResult["manifest"];
  if (manifest.app !== "ss-trading-os") throw new Error("Archive manifest is not from SS Trading OS. Do not use it.");
  if (expectInstance && manifest.instance !== expectInstance)
    throw new Error(`Archive is from instance "${manifest.instance}", expected "${expectInstance}".`);
  if (manifest.createdAt && Date.parse(manifest.createdAt) > Date.now() + 5 * 60_000)
    throw new Error(`Archive claims a creation time in the future (${manifest.createdAt}). Treat it as tampered.`);
  const dbPath = join(targetDir, "sstos.sqlite");
  const db = openDatabase(dbPath); // runs integrity_check, throws if damaged
  const tables: Record<string, number> = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]) {
    tables[name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get() as { n: number }).n;
  }
  db.close();
  return { dbPath, tables, manifest };
}

export interface BackupStatus {
  lastSnapshot: { at: string; status: string } | null;
  archives: { destination: string; lastOkAt: string | null; lastStatus: string; lastError: string | null }[];
  alerts: { code: string; message: string; params?: Record<string, string> }[];
}

export function backupStatus(db: DB, cfg: Pick<BackupConfig, "backupDirs" | "backupRecipients">): BackupStatus {
  const alerts: BackupStatus["alerts"] = [];
  const now = Date.now();
  const snap = db.prepare("SELECT started_at AS at, status FROM backup_runs WHERE kind='snapshot' ORDER BY started_at DESC LIMIT 1").get() as
    | { at: string; status: string }
    | undefined;
  if (!snap) alerts.push({ code: "snapshot_missing", message: "No local snapshot has run yet." });
  else if (snap.status === "failed") alerts.push({ code: "snapshot_failed", message: "The last local snapshot failed." });
  else if (now - Date.parse(snap.at) > SNAPSHOT_MAX_AGE_MS) alerts.push({ code: "snapshot_stale", message: "No local snapshot in the last 2 hours." });

  if (cfg.backupRecipients.length === 0 || cfg.backupDirs.length === 0)
    alerts.push({ code: "archive_not_configured", message: "Off laptop backups are not configured." });

  const archives = cfg.backupDirs.map((destination) => {
    const last = db.prepare("SELECT status, error FROM backup_runs WHERE kind='archive' AND destination = ? ORDER BY started_at DESC LIMIT 1").get(destination) as
      | { status: string; error: string | null }
      | undefined;
    const lastOk = db.prepare("SELECT started_at AS at FROM backup_runs WHERE kind='archive' AND destination = ? AND status='ok' ORDER BY started_at DESC LIMIT 1").get(destination) as
      | { at: string }
      | undefined;
    if (last?.status === "failed")
      alerts.push({ code: "archive_failed", message: `Backup to ${destination} failed: ${last.error ?? "unknown error"}`, params: { destination, error: last.error ?? "" } });
    else if (!lastOk || now - Date.parse(lastOk.at) > ARCHIVE_MAX_AGE_MS)
      alerts.push({ code: "archive_stale", message: `No successful backup to ${destination} in the last 26 hours.`, params: { destination } });
    return { destination, lastOkAt: lastOk?.at ?? null, lastStatus: last?.status ?? "never", lastError: last?.error ?? null };
  });
  return { lastSnapshot: snap ?? null, archives, alerts };
}

/** Runs snapshots hourly and an archive whenever the last good one is older than 24 hours (survives the laptop being off). */
export function startBackupScheduler(db: DB, cfg: BackupConfig, log: (msg: string) => void): () => void {
  const tick = async () => {
    try {
      const last = db.prepare("SELECT started_at AS at FROM backup_runs WHERE kind='snapshot' AND status='ok' ORDER BY started_at DESC LIMIT 1").get() as { at: string } | undefined;
      if (!last || Date.now() - Date.parse(last.at) >= 60 * 60 * 1000) await snapshot(db, cfg);
      const lastArchive = db.prepare("SELECT MAX(started_at) AS at FROM backup_runs WHERE kind='archive' AND status='ok'").get() as { at: string | null };
      const lastAttempt = db.prepare("SELECT MAX(started_at) AS at FROM backup_runs WHERE kind='archive'").get() as { at: string | null };
      const due = !lastArchive.at || Date.now() - Date.parse(lastArchive.at) >= 24 * 60 * 60 * 1000;
      const notRetriedRecently = !lastAttempt.at || Date.now() - Date.parse(lastAttempt.at) >= 60 * 60 * 1000;
      if (due && notRetriedRecently) {
        const r = await archive(db, cfg);
        for (const f of r.failed) log(`backup archive failed: ${f.dir}: ${f.error}`);
      }
    } catch (e) {
      log(`backup scheduler error: ${String(e)}`);
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), 10 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
