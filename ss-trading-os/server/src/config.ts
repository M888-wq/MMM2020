import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";

export interface Config {
  dataDir: string;
  dbPath: string;
  documentsDir: string;
  backupsDir: string;
  port: number;
  host: string;
  instance: string;
  fieldKey: Buffer;
  tls: { cert: string; key: string } | null;
  publicUrl: string;
  backupRecipients: string[];
  backupDirs: string[];
  webDistDir: string;
}

/** Minimal .env loader so the laptop needs no extra tool. Real environment variables win. */
export function loadDotEnv(path = ".env"): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function list(v: string | undefined): string[] {
  return (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = resolve(env.SSTOS_DATA_DIR ?? "./data/dev");
  const keyB64 = env.SSTOS_FIELD_KEY ?? "";
  const fieldKey = Buffer.from(keyB64, "base64");
  if (fieldKey.length !== 32) {
    throw new ConfigError(
      "SSTOS_FIELD_KEY must be 32 bytes in base64. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
    );
  }
  const certPath = env.SSTOS_TLS_CERT ?? "";
  const keyPath = env.SSTOS_TLS_KEY ?? "";
  if (Boolean(certPath) !== Boolean(keyPath)) {
    throw new ConfigError("Set both SSTOS_TLS_CERT and SSTOS_TLS_KEY, or neither.");
  }
  const port = Number(env.SSTOS_PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError("SSTOS_PORT is not a valid port.");

  for (const d of ["", "documents", "backups"]) mkdirSync(join(dataDir, d), { recursive: true, mode: 0o700 });

  return {
    dataDir,
    dbPath: join(dataDir, "sstos.sqlite"),
    documentsDir: join(dataDir, "documents"),
    backupsDir: join(dataDir, "backups"),
    port,
    host: env.SSTOS_HOST ?? "127.0.0.1",
    instance: env.SSTOS_INSTANCE ?? "dev",
    fieldKey,
    tls: certPath ? { cert: readFileSync(certPath, "utf8"), key: readFileSync(keyPath, "utf8") } : null,
    publicUrl: (env.SSTOS_PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ""),
    backupRecipients: list(env.SSTOS_BACKUP_RECIPIENTS),
    backupDirs: list(env.SSTOS_BACKUP_DIRS).map((d) => resolve(d)),
    webDistDir: resolve(env.SSTOS_WEB_DIST ?? "dist/web"),
  };
}
