// Restores an encrypted archive into an EMPTY folder and checks it. It never overwrites the live data folder.
// Usage: npm run restore -- --file /path/sstos-live-....tar.gz.age --identity /path/to/private-key.txt --target ./data/restored
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { restoreArchive } from "../backup/backup.js";

const { values } = parseArgs({ options: { file: { type: "string" }, identity: { type: "string" }, target: { type: "string" }, instance: { type: "string", default: "live" } } });
if (!values.file || !values.identity || !values.target) {
  console.error("Usage: npm run restore -- --file <archive.age> --identity <private-key-file> --target <empty-folder>");
  process.exit(2);
}
const key = readFileSync(values.identity, "utf8")
  .split("\n")
  .map((l) => l.trim())
  .find((l) => l.startsWith("AGE-SECRET-KEY-"));
if (!key) {
  console.error("No AGE-SECRET-KEY line found in the identity file.");
  process.exit(2);
}
const r = await restoreArchive(resolve(values.file), key, resolve(values.target), values.instance);
console.log("Integrity check passed. Restored database:", r.dbPath);
console.log(`Archive says: instance "${r.manifest.instance}", created ${r.manifest.createdAt}.`);
console.log("CHECK: does this creation time match a backup you expect? If not, do not use this restore (RUNBOOK_RESTORE.md).");
console.table(r.tables);
console.log("Next: follow docs/RUNBOOK_RESTORE.md to point SSTOS_DATA_DIR at this folder.");
