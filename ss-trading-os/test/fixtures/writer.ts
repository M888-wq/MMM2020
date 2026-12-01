// Writes tasks forever, printing ACK <id> only after each transaction commits. The test kills it with SIGKILL.
import { openDatabase } from "../../server/src/db/connection.js";
import { newId } from "../../server/src/lib/ids.js";

const db = openDatabase(process.argv[2]!);
const ins = db.prepare(
  "INSERT INTO tasks (id, title, server_seq, created_at, updated_at) VALUES (?, ?, (SELECT value FROM sync_counter WHERE id=1), ?, ?)",
);
for (;;) {
  const id = newId();
  const t = new Date().toISOString();
  db.transaction(() => {
    db.prepare("UPDATE sync_counter SET value = value + 1 WHERE id = 1").run();
    ins.run(id, `task ${id}`, t, t);
  })();
  process.stdout.write(`ACK ${id}\n`);
}
