# Security

Written 2026-12-01 for Milestone 0 (LAN only). Reviewed again before each milestone is closed.

## Controls in place (Milestone 0)

| Area | Control | Where tested |
|---|---|---|
| Sign in | Invite only accounts; argon2id passwords (min 12 chars, no username inside); mandatory TOTP 2FA before any data access; 10 single use recovery codes; account lock 15 minutes after 5 wrong passwords; rate limit on auth routes; TOTP code replay refused | `test/server/auth.test.ts`, E2E |
| Sessions | Random 256 bit tokens stored only as SHA-256 hashes; `HttpOnly`, `SameSite=Strict`, `Secure` when TLS is on; 12 hour idle and 30 day absolute expiry; 15 minute limit for half finished sign in | `auth.test.ts` |
| Devices | Every full session is bound to a device id; remote sign out revokes the device and all its sessions at once; sync refuses a device that is not the one that signed in | `auth.test.ts`, `sync.test.ts` |
| Authorization | One central permission matrix, deny by default; every API route must declare a policy (test fails otherwise); only 4 routes are public; per operation checks inside sync | `permissions.test.ts` |
| CSRF | `SameSite=Strict` cookie plus a required custom header on every write; no CORS enabled | `auth.test.ts` |
| Input | zod schemas on every body; SQL only through prepared statements | code review |
| Browser | Strict Content Security Policy (`script-src 'self'`), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, HSTS with TLS | manual header check |
| Secrets at rest | 2FA secrets encrypted with AES-256-GCM (`SSTOS_FIELD_KEY`); secrets and hashes redacted from the audit log; `.env` not in git | `auth.test.ts`, `db.test.ts` |
| Audit | Append only `audit_log`; database triggers block update and delete; logins, failures, device changes, every data change with before and after values | `db.test.ts` |
| Data loss | WAL + `synchronous=FULL`; integrity check on every start; SIGKILL power loss test; hourly snapshots; daily `age` encrypted copies to two places, each partner holds their own key | `db.test.ts`, `backup.test.ts` |
| Isolation | Dedicated OS user and data folder; systemd unit with `ProtectSystem=strict`, `ProtectHome`, `ReadWritePaths` limited to the data folder | `deploy/linux` |
| Network | LAN only; bound to the LAN address behind the OS firewall; no ports opened to the internet | ADR-005 |
| Dependencies | `npm audit --omit=dev --audit-level=high` in CI. On 2026-12-01: 0 runtime findings; 4 moderate findings in build only tooling (`glob` / `minimatch` inside `workbox-build`, used by the PWA plugin at build time, never shipped to the server or phones) | CI |

## Threat model (STRIDE)

| Threat | Example in our context | Mitigation now | Still open |
|---|---|---|---|
| **Spoofing** | Someone gets a partner's password through a fake WhatsApp message | 2FA mandatory; invites single use and expire in 72 hours | Passkeys need a stable domain (ADR-005); phishing awareness: never type the password into a link received on WhatsApp, always open the installed app |
| | Stolen phone with an open session | Remote device sign out; 12 hour idle expiry | Phone screen lock is the user's job; app level PIN not built |
| **Tampering** | Edit a past record to hide a mistake | Audit log is append only; money records will be reversal only (ADR-006) | Someone with OS admin rights on the laptop can edit the SQLite file directly. Mitigated by disk encryption and the off laptop copies, not prevented |
| | Attacker on the same Wi Fi changes traffic | HTTPS with the local CA | Without HTTPS (not recommended) traffic on the LAN is readable |
| **Repudiation** | "I never deleted that task" | Every change logged with user, device, time, request id and before value | |
| **Information disclosure** | Laptop stolen or seized at a checkpoint | Full disk encryption; data folder readable only by the app user; backups encrypted | If the laptop is taken while unlocked and running, data is readable. Shut it down when crossing borders |
| | Shared or borrowed device | Another user signing in on the same device clears the previous user's local data | Browser data of a signed in user stays on the phone until sign out |
| | Backup file leaked from cloud storage | `age` encryption; keys not stored with backups | |
| **Denial of service** | Power cut, laptop off | Offline first phones; auto start; integrity check | Server is a single machine; no remote access yet |
| | Password guessing | Lockout and rate limit | Lockout can be triggered on purpose to block a user for 15 minutes (accepted at LAN scale) |
| **Elevation of privilege** | Staff user calls an Owner API | Server side matrix on every route and every sync operation; tested per route | Advisor per record sharing arrives in Milestone 1 |

## Known limitations (Milestone 0)

1. The TOTP replay guard is kept in memory; after a restart, a code used in the last 60 seconds could be used once more.
2. No in app tool yet to reset another user's 2FA or rotate the field key.
3. Remote access is off; when it is turned on, this document and the threat model must be updated before go live.
4. The local CA root key (`rootCA-key.pem`) on the laptop is a high value secret; anyone with it can intercept the partners' HTTPS traffic on the LAN.

## Reporting

Security issues: tell Marc directly. Do not post details in group chats.
