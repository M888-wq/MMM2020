// Takes a local snapshot and an encrypted off laptop archive right now.
import { bootstrap } from "../runtime.js";
import { archive, snapshot } from "../backup/backup.js";

const { cfg, db } = await bootstrap();
console.log("Snapshot:", await snapshot(db, cfg));
const r = await archive(db, cfg);
for (const p of r.ok) console.log("Archive OK:", p);
for (const f of r.failed) console.error("Archive FAILED:", f.dir, f.error);
db.close();
process.exit(r.failed.length ? 1 : 0);
