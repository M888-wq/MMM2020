# SS Trading OS

Private operating system for SS Trading LLC: CRM, compliance screening, double entry accounting with dated multi currency rates, market price tracking, and later purchasing, landed cost, inventory, invoicing and an AI analyst. Bilingual (Arabic and English), offline first, self hosted for $0 on Marc's laptop.

**Status (2026-12-01): Milestone 0 (Foundations) built, LAN only.** Sign in with mandatory 2FA, roles, Arabic and English with right to left layout, installable offline app with a sync outbox, append only audit log, hourly snapshots and encrypted daily backups, system health page, design system. The first business module (tasks) proves the offline sync end to end. Business modules start with the Lean Release ([docs/PLAN.md](docs/PLAN.md)).

## Documents

| Document | What it covers |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Scope, Lean Release, rules, acceptance criteria, open questions |
| [docs/PLAN.md](docs/PLAN.md) | Milestones, tasks and their status, what is needed from Marc |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Tables, ERD, accounting invariants |
| [docs/DECISIONS.md](docs/DECISIONS.md) | ADRs: stack, remote access, sync, money math, backups, HTTPS on the LAN |
| [docs/LAPTOP_SETUP.md](docs/LAPTOP_SETUP.md) | Installing on the laptop, step by step, for macOS, Windows and Linux |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Start, stop, update, roll back, lost phone, go live checklist |
| [docs/RUNBOOK_RESTORE.md](docs/RUNBOOK_RESTORE.md) | Backup keys and restoring from backups |
| [docs/SECURITY.md](docs/SECURITY.md) | Controls and STRIDE threat model |
| [docs/COSTS.md](docs/COSTS.md), [docs/TOOLING.md](docs/TOOLING.md) | Free tier terms; skills and dependencies |
| [docs/screenshots/m0](docs/screenshots/m0) | Milestone 0 screens in Arabic and English |

## Run it for development

Needs Node.js 22 or newer.

```bash
npm ci
```

```bash
npm run build
```

```bash
SSTOS_DATA_DIR=./data/dev SSTOS_PORT=8080 SSTOS_FIELD_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))") npm start
```

Then, in a second terminal with the same `SSTOS_DATA_DIR` and `SSTOS_FIELD_KEY`, create the Owner invite and open the printed link:

```bash
npm run invite -- --name "Marc Sakr" --role owner
```

For live UI development: `npm run dev:server` and `npm run dev:web` (Vite on port 5173 proxies `/api` to port 8080).

## Checks

| Command | What it runs |
|---|---|
| `npm run typecheck` | TypeScript, strict |
| `npm run lint` | ESLint (including the no en dash or em dash rule) and the dash check on all files |
| `npm test` | 77 unit and integration tests: migrations, audit log, power loss, auth and 2FA, permissions per route, sync idempotency, backups and restore, Arabic search, translations, contrast |
| `npm run test:e2e` | Browser tests on a phone viewport: invite, 2FA, Arabic RTL, accessibility scans, offline entry, offline reload, sync once. In this cloud environment set `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium` |

This folder lives inside the `MMM2020` repository for now; it is independent of the LinkedIn extension in the repository root.
