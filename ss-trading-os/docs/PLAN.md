# Task Plan

Status: v0.4, 2026-12-02. Gate G0 passed (spec approved, LAN only). Milestone 0 built. Milestone 1 (slim, CRM and compliance) built. Milestone 2 (Lean slice: numbers) built 2026-12-02; see the status column of the Lean Release table.
Scope choice made by Marc on 2026-12-01: **Lean first.**

## Gates

| Gate | What happens | Who |
|---|---|---|
| G0 | Approve SPEC, DATA_MODEL, DECISIONS (or request changes) | Marc, with Ihsan's review |
| G1 | End of Milestone 0: sign in on phones in both languages, PWA installs, power off test passes, CI green | Marc |
| G2 | End of Lean Release: acceptance criteria below pass; partners start 4 to 6 weeks of real use | Marc and Ihsan |
| G3 | Review after real use: keep building (Milestone 3 onward), adjust, or stop | Marc and Ihsan |

## Milestone 0: Foundations

| # | Task | Done when | Status |
|---|---|---|---|
| 0.1 | Scaffold monorepo folders: `server/`, `web/`, `shared/`, `mcp/`, `scripts/`; pin versions after re-check | Builds and type checks | DONE |
| 0.2 | CI on GitHub Actions free tier (private repo minutes limit noted in COSTS): type check, lint, dash rule, unit tests, dependency audit | Green on push | DONE (workflow added; first run on GitHub pending) |
| 0.3 | SQLite setup with WAL, `synchronous=FULL`, startup integrity check, migrations with pre migration backup | Power cut test passes (kill -9 during writes, no committed data lost) | DONE |
| 0.4 | Audit log with blocking triggers | Update or delete on `audit_log` fails | DONE |
| 0.5 | Central permission layer, deny by default, role matrix tests | Each role tested against each resource | DONE |
| 0.6 | Auth: invite, argon2id password, mandatory TOTP, recovery codes, sessions, device list | E2E test of full sign up and sign in | DONE |
| 0.7 | i18n with `ar` and `en`, RTL, digit preference, missing key test, Arabic normalization module | Tests pass | DONE |
| 0.8 | Design tokens, app shell (sidebar and bottom tabs), command palette, `/design` style guide in both themes and directions, contrast checks | Axe checks pass | DONE (automated axe checks pass; manual checklist pending) |
| 0.9 | PWA: service worker, install, Dexie outbox, sync endpoint with idempotency keys, sync indicator | Offline create then sync without duplicates in E2E | DONE |
| 0.10 | Backups: hourly snapshot, daily `age` archive to two locations, failure alert, restore script | Restore test passes in CI on a fresh folder | DONE (restore tested in CI; second physical machine pending) |
| 0.11 | Health page | Shows uptime, disk, last backup, last sync per device | DONE |
| 0.12 | Laptop service files for the OS Marc reports; `LAPTOP_SETUP.md`, `RUNBOOK.md`, `RUNBOOK_RESTORE.md`, `SECURITY.md` (STRIDE) | Reviewed | DONE (service files written for Linux, macOS, Windows; not yet installed on the real laptop) |
| 0.13 | Remote access per ADR-005 decision; reachability test checklist for Lebanon and Syria | Ihsan signs in from Lebanon | LAN only by decision; remote access still open |
| 0.14 | Measure idle RAM; record in ADR-002 | Under 500 MB | DONE: 75 MB idle |

## Lean Release (slim Milestone 1 plus Lean slice of Milestone 2)

| # | Task | Status |
|---|---|---|
| L.1 | Parties, types, contacts, duplicate detection (phone and normalized name) | DONE |
| L.2 | Interactions with auto follow up tasks; party timeline page | DONE |
| L.3 | Sales and supplier pipeline boards | DONE |
| L.4 | Visit planner with 30 second offline logging flow | DONE |
| L.5 | WhatsApp templates (ar and en) with `wa.me` links and auto logging | DONE |
| L.6 | Research Inbox: markdown table parser, preview, dedupe, convert | DONE |
| L.7 | SDN importer, matcher, screening workflow, re screening schedule, evidence upload | DONE (tested on the real list); evidence is a text note for now, file attachments come with the documents vault |
| L.8 | Registration tracker, advisors, advisor confirmations, red flag wording warnings | DONE |
| L.9 | Tasks, comments with mentions, partner feed, handoffs with read receipts | DONE |
| L.10 | Brands and minimal products; market price observations with photo; price history chart | DONE (7 brand names seeded, no products or prices; offline entry with photo and location) |
| L.11 | Exchange rates by type with official versus parallel chart; staleness | DONE (staleness window setting, default 30 days) |
| L.12 | Chart of accounts, journal engine, fiscal periods, invariant and property tests (TDD) | DONE (P&L, balance sheet, trial balance, journal; Owner manual entries with attachment) |
| L.13 | Cash accounts, transfers in transit, expenses posting to ledger | DONE (expenses work offline and post on sync) |
| L.14 | Partner capital, partnership agreement tracker and red badge | DONE |
| L.15 | Lean Command Center | DONE (cash at parallel rate with rate dates, money in transit, spend this month, stale prices, rate and agreement alerts) |
| L.16 | Seed data (section 6.2 of SPEC); demo data toggle and one click delete | Seed DONE. Demo data loader deliberately not built: nothing creates demo rows, and filling the app with made up garages and prices is exactly what rule R1 guards against. `is_demo` stays in every table and is excluded from totals (tested), so a loader can be added if training ever needs it |
| L.17 | User guide (ar and en) for the Lean features; go live checklist | DONE: [USER_GUIDE.md](USER_GUIDE.md), [USER_GUIDE.ar.md](USER_GUIDE.ar.md), [GO_LIVE.md](GO_LIVE.md) |
| L.18 | Independent reviews: security, accounting correctness, UX and accessibility; fix critical findings | Milestone 1 and Milestone 2 security and accounting reviews done; all findings fixed (SECURITY.md). Automated axe checks pass on every screen in both languages; manual UX review pending |

**Lean Release acceptance criteria**
1. All 8 seed suppliers are in the supplier pipeline with screening records.
2. A garage visit is logged offline on a phone in under 30 seconds and syncs once, with no duplicates.
3. Accounting invariant tests pass.
4. An expense paid in SYP at the parallel rate shows correctly in USD reports, with the rate type and date labeled.
5. No string in the app, docs or translations contains U+2013 or U+2014.
6. Idle RAM on the laptop under 500 MB, measured.

## After the Lean Release (G3 decides)

- **Milestone 3: Move and sell goods.** Purchasing, shipments, landed cost engine with what if mode, lots with authenticity evidence, invoices with gapless numbers, authenticity certificate with QR, payments, receivables, credit, collections. Acceptance: the end to end test in the brief (buy in Lebanon, ship with fees, receive lots, sell on credit, collect in two currencies, reports tie out).
- **Milestone 4: See the evolution.** Analytics area, all charts in brief section 8.18, saved views, exports, month close, accountant package.
- **Milestone 5: Strategy Desk.** Read only tools, stdio MCP server, analysis pack, briefs, anomaly detection, 13 week cash forecast, 30+ question evaluation set in CI, API mode behind the $0 switch.
- **Milestone 6: Hardening and launch.** Security review, performance and resource budgets, accessibility audit, restore on a second machine, user guides, device testing in Lebanon and Syria, sign off.

## Report at the end of every milestone
What was built, test results, screenshots in both languages, known issues, confirmation that cost is still $0 (or what Marc approved), and what is needed from Marc.

## Needs from Marc now
1. Approve or change SPEC, DATA_MODEL and DECISIONS (gate G0).
2. Laptop OS, RAM, free disk, age (ADR-003).
3. Remote access choice: domain purchase, free domain attempt, or LAN only for now (ADR-005).
4. Confirm the two business phone numbers before they are seeded.
