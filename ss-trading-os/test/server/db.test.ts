import { describe, it, expect, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { appliedVersions, loadMigrations, migrateDown, migrateUp } from "../../server/src/db/migrate.js";
import { openDatabase } from "../../server/src/db/connection.js";
import { writeAudit } from "../../server/src/audit.js";
import { tempDir, testDb } from "../helpers.js";

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

describe("migrations", () => {
  it("every migration has a down file and applies then reverts cleanly", () => {
    const { db, cleanup } = testDb();
    cleanups.push(cleanup);
    const all = loadMigrations();
    expect(all.length).toBeGreaterThan(0);
    expect(appliedVersions(db)).toEqual(all.map((m) => m.version));
    migrateDown(db, all.length);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('schema_migrations','sqlite_sequence')").all();
    expect(tables).toEqual([]);
    migrateUp(db);
    expect(appliedVersions(db)).toEqual(all.map((m) => m.version));
  });

  it("uses WAL and full synchronous mode", () => {
    const { db, cleanup } = testDb();
    cleanups.push(cleanup);
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("synchronous", { simple: true })).toBe(2);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });
});

describe("audit log", () => {
  it("is append only: updates and deletes are refused", () => {
    const { db, cleanup } = testDb();
    cleanups.push(cleanup);
    writeAudit(db, { action: "test", entity: "x", entityId: "1" });
    expect(() => db.prepare("UPDATE audit_log SET action = 'changed'").run()).toThrow(/append only/);
    expect(() => db.prepare("DELETE FROM audit_log").run()).toThrow(/append only/);
  });

  it("never stores secrets", () => {
    const { db, cleanup } = testDb();
    cleanups.push(cleanup);
    writeAudit(db, { action: "test", after: { password_hash: "abc", totp_secret_enc: "def", name: "ok" } });
    const row = db.prepare("SELECT after_json FROM audit_log").get() as { after_json: string };
    expect(row.after_json).not.toContain("abc");
    expect(row.after_json).not.toContain("def");
    expect(row.after_json).toContain("ok");
  });
});

describe("power loss", () => {
  it("keeps every acknowledged commit after the process is killed mid write", async () => {
    const t = tempDir();
    cleanups.push(t.cleanup);
    const dbPath = join(t.dir, "sstos.sqlite");
    const setup = openDatabase(dbPath);
    migrateUp(setup);
    setup.close();

    const acked: string[] = [];
    const child = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "../fixtures/writer.ts"), dbPath], { stdio: ["ignore", "pipe", "inherit"] });
    let buf = "";
    await new Promise<void>((resolve) => {
      child.stdout.on("data", (d: Buffer) => {
        buf += d.toString();
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines) if (l.startsWith("ACK ")) acked.push(l.slice(4));
        if (acked.length >= 200 && !child.killed) {
          child.kill("SIGKILL");
          resolve();
        }
      });
    });
    await new Promise((r) => child.on("exit", r));

    const db = openDatabase(dbPath); // throws if the integrity check fails
    const ids = new Set((db.prepare("SELECT id FROM tasks").all() as { id: string }[]).map((r) => r.id));
    for (const id of acked) expect(ids.has(id)).toBe(true);
    db.close();
  });
});
