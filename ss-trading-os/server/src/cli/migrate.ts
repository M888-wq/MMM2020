// Usage: npm run migrate            (apply pending, with a pre migration backup)
//        npm run migrate -- --down 1 (revert the latest migration; take a backup first)
import { parseArgs } from "node:util";
import { loadConfig, loadDotEnv } from "../config.js";
import { openDatabase } from "../db/connection.js";
import { appliedVersions, migrateDown } from "../db/migrate.js";
import { snapshot } from "../backup/backup.js";
import { bootstrap } from "../runtime.js";

const { values } = parseArgs({ options: { down: { type: "string" } } });
if (values.down) {
  loadDotEnv(process.env.SSTOS_ENV_FILE ?? ".env");
  const cfg = loadConfig();
  const db = openDatabase(cfg.dbPath);
  console.log("Backup before rollback:", await snapshot(db, cfg, "pre_migration"));
  const reverted = migrateDown(db, Number(values.down));
  console.log("Reverted:", reverted.map((m) => `${m.version}_${m.name}`).join(", ") || "nothing");
  db.close();
} else {
  const { db } = await bootstrap();
  console.log("Applied versions:", appliedVersions(db).join(", "));
  db.close();
}
