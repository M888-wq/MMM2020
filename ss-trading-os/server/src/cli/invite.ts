// Creates an invite link. The first invite must be for the Owner; later invites are made in the app.
// Usage: npm run invite -- --name "Marc Sakr" --role owner
import { parseArgs } from "node:util";
import { bootstrap } from "../runtime.js";
import { createInvite } from "../auth/service.js";
import { ROLES, type Role } from "../../../shared/permissions.js";

const { values } = parseArgs({ options: { name: { type: "string" }, role: { type: "string", default: "owner" } } });
const role = values.role as Role;
if (!values.name || !ROLES.includes(role)) {
  console.error(`Usage: npm run invite -- --name "Full Name" --role ${ROLES.join("|")}`);
  process.exit(2);
}

const { cfg, db } = await bootstrap();
const owners = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='owner' AND deleted_at IS NULL").get() as { n: number }).n;
if (owners === 0 && role !== "owner") {
  console.error("No Owner exists yet. Create the Owner invite first (--role owner).");
  process.exit(2);
}
const inv = createInvite(db, { role, displayName: values.name, createdBy: null }, { requestId: "cli" });
console.log(`Invite for ${values.name} (${role}). Valid until ${inv.expiresAt}.`);
console.log(`${cfg.publicUrl}/invite/${inv.token}`);
console.log("Send this link privately. It works once.");
db.close();
