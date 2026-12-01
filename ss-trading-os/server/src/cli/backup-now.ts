// Takes a local snapshot and an encrypted off laptop archive right now.
// --snapshot-only: local snapshot only (used by the update script before it changes anything).
import { parseArgs } from "node:util";
import { bootstrap } from "../runtime.js";
import { archive, snapshot } from "../backup/backup.js";

const { values } = parseArgs({ options: { "snapshot-only": { type: "boolean", default: false } } });
const { cfg, db } = await bootstrap();
console.log("Snapshot:", await snapshot(db, cfg));
if (values["snapshot-only"]) {
  db.close();
  process.exit(0);
}
const r = await archive(db, cfg);
for (const p of r.ok) console.log("Archive OK:", p);
for (const f of r.failed) console.error("Archive FAILED:", f.dir, f.error);
db.close();
process.exit(r.failed.length ? 1 : 0);
