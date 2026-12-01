import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createServer as createHttpsServer } from "node:https";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createApp } from "./app.js";
import { bootstrap, log } from "./runtime.js";
import { checkpoint } from "./db/connection.js";
import { startBackupScheduler } from "./backup/backup.js";
import { startSdnScheduler } from "./compliance/sdn.js";

const VERSION = process.env.npm_package_version ?? "0.1.0";

async function main() {
  const { cfg, db } = await bootstrap();
  const { app } = createApp({ db, cfg, startedAt: Date.now(), version: VERSION });

  // The built PWA. Hashed assets cache forever; the shell and service worker are always revalidated.
  if (existsSync(cfg.webDistDir)) {
    const root = relative(process.cwd(), cfg.webDistDir) || ".";
    app.use("/assets/*", async (c, next) => {
      await next();
      c.header("Cache-Control", "public, max-age=31536000, immutable");
    });
    app.use("*", serveStatic({ root }));
    const indexHtml = readFileSync(join(cfg.webDistDir, "index.html"), "utf8");
    app.get("*", (c) => {
      c.header("Cache-Control", "no-cache");
      return c.html(indexHtml);
    });
  } else {
    log("warn", "web build not found; API only", { webDistDir: cfg.webDistDir });
  }

  const server = serve({
    fetch: app.fetch,
    port: cfg.port,
    hostname: cfg.host,
    ...(cfg.tls ? { createServer: createHttpsServer, serverOptions: { cert: cfg.tls.cert, key: cfg.tls.key } } : {}),
  });
  log("info", "server started", { url: cfg.publicUrl, host: cfg.host, port: cfg.port, instance: cfg.instance, tls: Boolean(cfg.tls) });

  const stopBackups = startBackupScheduler(db, cfg, (m) => log("warn", m));
  // SSTOS_SDN_AUTOFETCH=0: no automatic OFAC download (manual "Download" or file upload only). Used by tests,
  // and useful where OFAC cannot be reached.
  const stopSdn = process.env.SSTOS_SDN_AUTOFETCH === "0" ? () => undefined : startSdnScheduler(db, (m) => log("info", m));

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log("info", "shutting down", { signal });
    stopBackups();
    stopSdn();
    server.close(() => {
      checkpoint(db);
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((e) => {
  log("error", "failed to start", { error: String(e) });
  process.exit(1);
});
