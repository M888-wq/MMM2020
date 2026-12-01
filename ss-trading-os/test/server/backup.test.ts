import { describe, it, expect, afterEach } from "vitest";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import { archive, backupStatus, restoreArchive, snapshot } from "../../server/src/backup/backup.js";
import { writeAudit } from "../../server/src/audit.js";
import { testCfg, testDb, tempDir } from "../helpers.js";

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

async function partnerKeys() {
  const marc = await generateX25519Identity();
  const ihsan = await generateX25519Identity();
  return { marc, ihsan, recipients: [await identityToRecipient(marc), await identityToRecipient(ihsan)] };
}

describe("backups", () => {
  it("snapshot copies the database and documents", async () => {
    const env = testDb();
    cleanups.push(env.cleanup);
    const cfg = testCfg(env.dir);
    mkdirSync(cfg.documentsDir, { recursive: true });
    writeFileSync(join(cfg.documentsDir, "receipt.txt"), "receipt");
    const path = await snapshot(env.db, cfg);
    expect(existsSync(join(path, "sstos.sqlite"))).toBe(true);
    expect(existsSync(join(path, "documents", "receipt.txt"))).toBe(true);
  });

  it("encrypted archive goes to every destination and either partner can restore it", async () => {
    const env = testDb();
    cleanups.push(env.cleanup);
    writeAudit(env.db, { action: "marker", entity: "test", entityId: "restore-me" });
    const drive = tempDir();
    const cloud = tempDir();
    cleanups.push(drive.cleanup, cloud.cleanup);
    const keys = await partnerKeys();
    const cfg = testCfg(env.dir, { backupRecipients: keys.recipients, backupDirs: [drive.dir, cloud.dir] });

    const r = await archive(env.db, cfg);
    expect(r.failed).toEqual([]);
    expect(r.ok).toHaveLength(2);

    for (const [who, identity] of [["marc", keys.marc], ["ihsan", keys.ihsan]] as const) {
      const target = tempDir();
      cleanups.push(target.cleanup);
      const restored = await restoreArchive(r.ok[0]!, identity, join(target.dir, who));
      expect(restored.tables.audit_log).toBeGreaterThan(0);
      expect(restored.tables.users).toBe(0);
    }
    expect(backupStatus(env.db, cfg).alerts.filter((a) => a.code.startsWith("archive"))).toEqual([]);
  });

  it("a stranger's key cannot decrypt the archive", async () => {
    const env = testDb();
    cleanups.push(env.cleanup);
    const drive = tempDir();
    cleanups.push(drive.cleanup);
    const keys = await partnerKeys();
    const r = await archive(env.db, testCfg(env.dir, { backupRecipients: keys.recipients, backupDirs: [drive.dir] }));
    const target = tempDir();
    cleanups.push(target.cleanup);
    await expect(restoreArchive(r.ok[0]!, await generateX25519Identity(), join(target.dir, "x"))).rejects.toThrow();
  });

  it("an unplugged drive is recorded as a failure and raises an alert, the other copy still succeeds", async () => {
    const env = testDb();
    cleanups.push(env.cleanup);
    const cloud = tempDir();
    cleanups.push(cloud.cleanup);
    const keys = await partnerKeys();
    const cfg = testCfg(env.dir, { backupRecipients: keys.recipients, backupDirs: ["/nonexistent/external-drive", cloud.dir] });
    const r = await archive(env.db, cfg);
    expect(r.ok).toHaveLength(1);
    expect(r.failed[0]!.error).toMatch(/plugged in/);
    expect(backupStatus(env.db, cfg).alerts.map((a) => a.code)).toContain("archive_failed");
    expect(readdirSync(cloud.dir)).toHaveLength(1);
  });

  it("missing configuration is an alert, not a silent skip", async () => {
    const env = testDb();
    cleanups.push(env.cleanup);
    const cfg = testCfg(env.dir);
    const r = await archive(env.db, cfg);
    expect(r.failed).toHaveLength(1);
    expect(backupStatus(env.db, cfg).alerts.map((a) => a.code)).toEqual(expect.arrayContaining(["archive_not_configured", "snapshot_missing"]));
  });

  it("restore refuses a non empty target folder", async () => {
    const t = tempDir();
    cleanups.push(t.cleanup);
    writeFileSync(join(t.dir, "existing"), "x");
    await expect(restoreArchive("/nope", "AGE-SECRET-KEY-1", t.dir)).rejects.toThrow(/empty/);
  });
});
