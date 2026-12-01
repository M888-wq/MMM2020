// Generates one partner's backup key pair (ADR-013).
// The PRIVATE key is printed once: store it in a password manager and on paper. Never on the laptop next to backups.
// The PUBLIC key goes into SSTOS_BACKUP_RECIPIENTS.
import { generateX25519Identity, identityToRecipient } from "age-encryption";

const identity = await generateX25519Identity();
const recipient = await identityToRecipient(identity);
console.log("PUBLIC key (add to SSTOS_BACKUP_RECIPIENTS):");
console.log(recipient);
console.log("");
console.log("PRIVATE key (keep secret; needed to restore; store offline):");
console.log(identity);
