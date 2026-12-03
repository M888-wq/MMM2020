// Bundles the server and CLI tools into dist/server. Dependencies stay in node_modules (native modules included).
import { build } from "esbuild";
import { cpSync, rmSync } from "node:fs";

rmSync("dist/server", { recursive: true, force: true });
await build({
  entryPoints: {
    main: "server/src/main.ts",
    "cli/invite": "server/src/cli/invite.ts",
    "cli/backup-keygen": "server/src/cli/backup-keygen.ts",
    "cli/backup-now": "server/src/cli/backup-now.ts",
    "cli/restore": "server/src/cli/restore.ts",
    "cli/migrate": "server/src/cli/migrate.ts",
  },
  outdir: "dist/server",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  packages: "external",
  sourcemap: true,
  logLevel: "info",
});
cpSync("server/migrations", "dist/server/migrations", { recursive: true });
cpSync("server/migrations", "dist/server/cli/migrations", { recursive: true });
