# Security

Written 2026-12-01 for Milestone 0 (LAN only). Reviewed again before each milestone is closed.

## Controls in place (Milestone 0)

| Area | Control | Where tested |
|---|---|---|
| Sign in | Invite only accounts; argon2id passwords (min 12 chars, no username inside); mandatory TOTP 2FA before any data access; 10 single use recovery codes; account lock 15 minutes after 5 failures, counting wrong passwords **and** wrong 2FA codes together, counted atomically so parallel attempts cannot dodge it; the failure count resets only after 2FA succeeds; rate limit on auth routes; TOTP code replay refused; repeated 2FA failures raise an Owner alert | `auth.test.ts`, `security.test.ts`, E2E |
| Sessions | Random 256 bit tokens stored only as SHA-256 hashes; a new token is issued when 2FA completes; `HttpOnly`, `SameSite=Strict`, and with TLS `Secure` plus the `__Host-` cookie prefix; 12 hour idle and 30 day absolute expiry; 15 minute limit for half finished sign in; the Owner can end all sessions of a user | `auth.test.ts`, `security.test.ts` |
| Devices | 2FA is refused without a device id, and a full session without a device is never accepted; remote sign out revokes the device and all its sessions at once; sync refuses a device that is not the one that signed in. On the phone: a 401 (revoked, expired, signed out elsewhere) wipes all cached business data and blocks offline access to it; signing out while offline wipes local data and ends the server session at the next connection; every sign out creates a new device id so another person can sign in on the same phone | `auth.test.ts`, `security.test.ts`, E2E tests 3 and 4 |
| Authorization | One central permission matrix, deny by default; every API route must declare a policy (test fails otherwise); only 4 routes are public; per operation checks inside sync | `permissions.test.ts` |
| CSRF | `SameSite=Strict` cookie plus a required custom header on every write; no CORS enabled | `auth.test.ts` |
| Input | zod schemas on every body; request bodies capped at 256 KB; SQL only through prepared statements; a password typed into the username field is never written to the audit log | `security.test.ts` |
| Browser | Strict Content Security Policy (`script-src 'self'`), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, HSTS with TLS | manual header check |
| Secrets at rest | 2FA secrets encrypted with AES-256-GCM (`SSTOS_FIELD_KEY`); secrets and hashes redacted from the audit log; `.env` not in git | `auth.test.ts`, `db.test.ts` |
| Audit | Append only `audit_log`; database triggers block update and delete; logins, failures, device changes, every data change with before and after values | `db.test.ts` |
| Data loss | WAL + `synchronous=FULL`; integrity check on every start; SIGKILL power loss test; hourly snapshots; daily `age` encrypted copies to two places, each partner holds their own key; pruning deletes only our own archive files; restore checks the manifest and instance and shows the creation time for confirmation | `db.test.ts`, `backup.test.ts` |
| Isolation | Dedicated OS user and data folder; systemd unit with `ProtectSystem=strict`, `ProtectHome`, `ReadWritePaths` limited to the data folder | `deploy/linux` |
| Network | LAN only; bound to the LAN address behind the OS firewall; no ports opened to the internet | ADR-005 |
| Dependencies | `npm audit --omit=dev --audit-level=high` in CI. On 2026-12-01: 0 runtime findings; 4 moderate findings in build only tooling (`glob` / `minimatch` inside `workbox-build`, used by the PWA plugin at build time, never shipped to the server or phones) | CI |

## Threat model (STRIDE)

| Threat | Example in our context | Mitigation now | Still open |
|---|---|---|---|
| **Spoofing** | Someone gets a partner's password through a fake WhatsApp message | 2FA mandatory; invites single use and expire in 72 hours | Passkeys need a stable domain (ADR-005); phishing awareness: never type the password into a link received on WhatsApp, always open the installed app |
| | Stolen phone with an open session | Remote device sign out; 12 hour idle expiry; cached data wiped when the phone next reaches the server | Until the phone next reaches the server, cached data on it stays readable offline. Phone screen lock is the user's job; an app level PIN is not built |
| **Tampering** | Edit a past record to hide a mistake | Audit log is append only; money records will be reversal only (ADR-006) | Someone with OS admin rights on the laptop can edit the SQLite file directly. Mitigated by disk encryption and the off laptop copies, not prevented |
| | Attacker on the same Wi Fi changes traffic | HTTPS with the local CA | Without HTTPS (not recommended) traffic on the LAN is readable |
| **Repudiation** | "I never deleted that task" | Every change logged with user, device, time, request id and before value | |
| **Information disclosure** | Laptop stolen or seized at a checkpoint | Full disk encryption; data folder readable only by the app user; backups encrypted | If the laptop is taken while unlocked and running, data is readable. Shut it down when crossing borders |
| | Shared or borrowed device | Sign out wipes local data and the device id; another user signing in clears the previous user's data | Browser data of a signed in user stays on the phone until sign out |
| | Backup file leaked from cloud storage | `age` encryption; keys not stored with backups | |
| | Fake backup planted in the cloud folder (anyone with the public keys can make one) | Manifest and instance check, creation time shown and must be confirmed | Archives are not signed yet (planned before go live: Ed25519 signature checked before decrypting) |
| **Denial of service** | Power cut, laptop off | Offline first phones; auto start; integrity check | Server is a single machine; no remote access yet |
| | Password guessing | Lockout and rate limit | Lockout can be triggered on purpose to block a user for 15 minutes (accepted at LAN scale) |
| **Elevation of privilege** | Staff user calls an Owner API | Server side matrix on every route and every sync operation; tested per route | Advisor per record sharing arrives in Milestone 1 |

## Known limitations (Milestone 0)

1. The TOTP replay guard is kept in memory; after a restart, a code used in the last 60 seconds could be used once more.
2. No in app tool yet to reset another user's 2FA or rotate the field key.
3. Remote access is off; when it is turned on, this document and the threat model must be updated before go live.
4. The local CA root key (`rootCA-key.pem`) on the laptop is a high value secret; anyone with it can intercept the partners' HTTPS traffic on the LAN.

## Independent review, 2026-12-01

A separate security review agent read the Milestone 0 code and ran proof of concept scripts. Nothing critical. Findings and status:

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | High | A full session could be created without a device id, so it was invisible and could not be revoked | Fixed; tested |
| 2 | Medium | Parallel wrong passwords overwrote the failure counter and dodged the lockout | Fixed (atomic count, re-check after hashing); tested with 25 parallel attempts |
| 3 | Medium | 2FA codes could be guessed at 30 a minute with only the password; no alert | Fixed (2FA failures count toward the lockout, pending session ended, Owner alert); tested |
| 4 | Medium | Signing out while offline left the server session alive; the next person on the phone was signed in as the previous one | Fixed; browser test |
| 5 | Medium | A revoked phone kept its data and showed it again when offline | Fixed (wiped on 401, cache blocked); browser test. Remaining limit noted in the threat model |
| 6 | Low | Restore did not check who made the archive | Partly fixed (manifest, instance, future date check, confirmation prompt); signing planned |
| 7 | Low | Backup pruning could delete unrelated files in the destination folder | Fixed (only our own file names); tested |
| 8 | Low | A second person could not sign in on a shared phone (old device id refused) | Fixed (new device id at every sign out); browser test |
| 9 | Low | No body size limit; token not rotated after 2FA; raw usernames (maybe passwords) in the audit log | Fixed; tested |

## Independent review of Milestone 1, 2026-12-01

No critical findings; no SQL injection or XSS found, and screenings cannot be forged through sync.

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | High | A renamed party (or one with a new person) kept its "clear" status; a later bulk re-screen could even turn a confirmed match "clear" with no person deciding | Fixed: name changes make the screening due at once, earlier names are always re-checked, a confirmed match sticks, blocked parties are kept out of bulk screening; tested |
| 2 | High | The matcher missed common forms: "Maher Assad" vs "AL-ASSAD", "Abdel Rahman" vs "ABD AL-RAHMAN", listed names inside trade names | Fixed (ADR-019 revision); 7 regression cases; real list recall 21/23 with one documented gap |
| 3 | Medium | Handoff comments reached advisor and accountant roles | Fixed; tested |
| 4 | Medium | The partner feed showed compliance and research text to staff | Fixed (per role entity filter); tested |
| 5 | Medium | Any editor could mark a supplier "screened" or "approved" without a screening | Fixed (Owner or Partner only, and only while clear); tested |
| 6 | Medium | An empty or wrong alias file was accepted, silently losing aliases | Fixed (alias file checks, entity type check); tested |
| 7 | Low | Quadratic regex in the research parser (15.7 s on hostile input) | Fixed (linear pattern, line length cap); tested under 0.5 s |
| 8 | Low | Uploading an older list reset freshness; unchanged downloads looked stale | Fixed (older list refused, freshness from the last successful check) |
| 9 | Low | An idempotency key reused for another record returned "duplicate" | Fixed (key conflict); tested |
| 10 | Low | Bad links in registrations returned a server error | Fixed (400 with a message); tested |
| 11 | Low | Any reader could see who read any comment; anyone could probe comment ids | Fixed (only recipients mark read, only the author sees reads); tested |

Not yet addressed: screening all due parties runs in one request (about 0.4 s per party); it should move to a background job before the contact list grows to hundreds.

## Reporting

Security issues: tell Marc directly. Do not post details in group chats.

## Milestone 2 independent review (2026-12-02)

Scope: money module, ledger, posting rules, sync hooks, Milestone 2 routes, photo upload. No critical findings. All findings fixed the same day, each with a test.

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High | A rate already used in the books could be relabelled ILLUSTRATIVE, which leaked an ILLUSTRATIVE rate into the books and then blocked every correction that reversed it | Provenance fields are frozen with the rate once it is in use; reversals reuse the stored rate row without re-checking whether it is still usable |
| 2 | Medium | A Partner could reverse the Owner's manual entries and date the reversal before the original | Owner only; a reversal date cannot be earlier than the original |
| 3 | Medium | Staff saw month to date profit and loss through the money summary | P&L figures only for roles that can read the books |
| 4 | Medium | An offline receipt photo was deleted after 3 failed uploads, even for temporary server errors | Never deleted: temporary errors retry; a file refused for type or size stays on the device, marked |
| 5 | Low | Inactive cash accounts accepted new postings | Refused for new postings (reversals still allowed) |
| 6 | Low | A cross currency transfer worth under half a cent caused a server error | Refused with a clear message |
| 7 | Low | Any role with document read access could open any document by id | Staff only see their own uploads and field photos (receipts, price photos) |
| 8 | Low | Editing an expense's payee or description left the journal memo and party stale | Those edits repost too |
| 9 | Low | A confirmed transfer receipt could not be corrected | Owner can undo a receipt; the transfer returns to in transit |

Noted, not a defect: the clearing account's per currency amounts accumulate by design while its USD balance stays at zero; the UI does not present them as a balance.
