# SS Trading OS: Product Specification

Status: DRAFT v0.1, written 2026-12-01. Waiting for approval from Marc (and review by Ihsan) before any build work starts.
Source brief: "BUILD PROMPT: SS TRADING OS" prepared 2026-12-01.
Related: [PLAN.md](PLAN.md), [DATA_MODEL.md](DATA_MODEL.md), [DECISIONS.md](DECISIONS.md), [TOOLING.md](TOOLING.md), [COSTS.md](COSTS.md).

---

## 1. Summary and recommendation

**Recommendation: build the Lean Release first, use it for 4 to 6 weeks of real field work, then decide what to build next.**

The full brief has 6 milestones and 22 modules. That is several months of build and test work for a business with no Damascus customers yet, no confirmed supplier prices, unconfirmed Syrian registration, and no signed partnership agreement. The biggest risk to SS Trading right now is demand (finding buyers), not software. So the first release covers only what helps win and track the first customers and keep clean books from day one:

| Lean Release includes | Why now |
|---|---|
| Parties (suppliers, prospects, customers, carriers, advisors) with contacts | Customer acquisition is the open problem |
| Interactions log, field visits, follow ups, tasks | Garage visits are the main sales motion |
| WhatsApp templates (Arabic and English) with one tap `wa.me` links | WhatsApp is how trade happens here |
| OFAC SDN screening with logged evidence | Legal requirement for us as US persons before any money moves |
| Research Inbox (paste the daily lead tables) | Already producing leads daily |
| Market price observations and dated FX rates with provenance | Only reliable source of Damascus prices will be our own field notes |
| Cash accounts, expenses, partner capital, double entry ledger core | CFO grade books from the first dollar |
| Registration tracker, advisor confirmations, partnership agreement badge | Open items that block real trading |
| Bilingual UI (Arabic RTL and English), offline first PWA, 2FA, audit log, 3 copy backups | Non negotiable foundations |

Everything else in the brief (purchasing, shipments, landed cost engine, inventory lots, invoicing, receivables, analytics area, Strategy Desk) is specified here and in the data model so nothing has to be redone later, but it is built only after the Lean Release proves useful. See [PLAN.md](PLAN.md) for milestones.

**Kill criteria for the software itself (ASSUMPTION, proposed by Claude, Marc to confirm):** if after 6 weeks of Lean Release use fewer than 3 interactions or price observations per working day are being logged, stop adding features and find out why before building anything else. Software nobody uses is cost with no return.

---

## 2. Context (as stated in the brief, 2026-12-01)

- SS Trading LLC, Kenzi, Damascus. Registration status and legal structure: **unconfirmed**.
- Partners: Marc Sakr (Owner; customers, finance, compliance; US now, moving to Damascus) and Ihsan Sabbagh (Partner; suppliers; Lebanon). Both US citizens.
- Model: buy oil, lubricants, filters and fast moving parts from authorized distributors in Lebanon, move to Damascus, sell wholesale to garages, service centers, gas stations, parts retailers and wholesalers, and fleets.
- Capital: under $5,000 total (STATED by Marc). Cash is the binding constraint.
- Supplier price requests sent 2026-11-29 to 8 distributors; replies pending as of that date.
- Answers given on 2026-12-01: laptop specs not known yet; Ihsan uses a laptop plus a phone; Lean scope approved; code lives in `M888-wq/MMM2020` for now under `ss-trading-os/`.

All regulatory and market facts in section 5 of the brief are treated as **dated reference data entered through the app**, never as code constants. They must be re-verified at build time and before any business decision.

---

## 3. Users and roles

| Role | Who | Can do |
|---|---|---|
| Owner | Marc | Everything, including overrides (with written reason), period lock, user admin, VAT recoverable toggle, manual journals, delete demo data |
| Partner | Ihsan | Everything except Owner only actions; joins two step approvals |
| Staff | future | Create and edit operational records assigned to them; no accounting setup, no exports of full data |
| Accountant (read only) | future CPA | Read accounting, reports, documents index; export accountant package |
| Advisor (read only, per record) | lawyer, customs broker, sanctions attorney | Read only the records explicitly shared with them; add confirmations |

Authorization is deny by default and enforced on the server for every query through one central permission layer (SQLite has no row level security). Tested.

---

## 4. Non negotiable product rules (from the brief, made testable)

| # | Rule | How we enforce it |
|---|---|---|
| R1 | Never invent data | No prices, rates, duties, fees, customers in seed data. Unknown values are `NULL` and render as a "missing" badge. Demo rows carry `is_demo = 1`, show a DEMO badge, and are excluded from real totals; one Owner action deletes them all. |
| R2 | Every number has provenance | Every price, rate, duty, fee or market figure row has `source_type` in {SOURCED, QUOTED, ASSUMPTION, ILLUSTRATIVE} plus the required detail fields (URL and date / who and when / who and why). DB check constraints and server validation. ILLUSTRATIVE values are excluded from all real totals by query design and tested. |
| R3 | Everything is dated | Effective date required. Older than the staleness window (default 30 days, setting) renders STALE in amber. |
| R4 | Verify before choosing | Each library, API, model and provider choice has an ADR with the date it was checked. |
| R5 | Zero cost, ask before irreversible | No paid plan, no card on file, no account creation or real message sending without Marc's explicit approval in chat. See [COSTS.md](COSTS.md). One known gap needs a decision: see ADR-005. |
| R6 | No secrets in code | `.env` file readable only by the app's OS user; only `.env.example` is committed. |
| R7 | No em dashes or en dashes | CI test fails on U+2013 or U+2014 in source strings, translation files, docs and AI prompt files. Script: `scripts/check-dashes.mjs`. |
| R8 | Compliance guardrails | No expense category for bribes or facilitation payments. Neutral non blocking warnings on suspicious wording. Screening gate before PO, invoice or payment can be finalized. |
| R9 | Zero data loss | Every write audited (append only `audit_log`), hourly snapshots, daily encrypted off laptop copies, tested restore. |

---

## 5. Architecture overview

Full reasoning in [DECISIONS.md](DECISIONS.md).

```
 Phones and laptops (PWA, offline first)          Marc's laptop (the server)
 +-----------------------------------+            +--------------------------------------+
 | React UI, i18n (ar/en), RTL       |            | Node service (Hono API + static PWA) |
 | IndexedDB cache + outbox (Dexie)  |  HTTPS     | SQLite (WAL) via Drizzle ORM         |
 | Service worker (offline shell)    | <--------> | Documents folder (app owned)         |
 +-----------------------------------+  tunnel    | Backup job (age encrypted)           |
                                       + Access   | Local MCP server (stdio, read only)  |
                                                  +--------------------------------------+
```

- **Server:** one Node.js process: Hono for the API, serves the built PWA, SQLite in WAL mode through Drizzle (Postgres compatible schema for a later move to the cloud). Runs under a dedicated OS user or in Docker, depending on the laptop (ADR-003, pending laptop specs).
- **Client:** Vite + React PWA. Dexie (IndexedDB) caches each user's working set and holds an outbox of pending changes with idempotency keys.
- **Remote access for Ihsan:** Cloudflare Tunnel + Cloudflare Access (free plan) is the proposed choice, but it needs a domain name, which is not free. Decision needed from Marc: ADR-005.
- **AI analyst (later milestone):** local MCP server over stdio, launched by Claude Desktop or Claude Code on the laptop, using a read only SQLite connection. Plus an "analysis pack" export for Ihsan. API mode is built later but disabled while the AI budget is $0.

---

## 6. Lean Release: functional specification

Each feature lists acceptance criteria (AC). "Fast" targets are measured on a mid range Android phone.

### 6.1 Foundations (Milestone 0)

- **Auth:** username and password (argon2id) plus mandatory TOTP 2FA, recovery codes, invite only accounts (no hard coded credentials), server side sessions, idle timeout, device list with remote sign out. Passkeys optional later (they need a stable origin, see ADR-005).
  - AC: a user without 2FA set up can do nothing except finish 2FA setup.
- **i18n:** all strings in `ar.json` and `en.json`; per user language; full RTL mirroring; Western or Arabic Indic digits per user; currency code always shown; Gregorian dates in user format; store UTC, display in the user's IANA time zone (`Asia/Damascus`, `Asia/Beirut`, `America/Los_Angeles`).
  - AC: a test fails if any key is missing in either language.
- **Arabic search:** normalize alef variants, ta marbuta, ya and alef maqsura, remove diacritics and tatweel; also match Latin transliterations (for example Sabbagh, Sabagh, Sabbag).
- **PWA and offline:** installable; app shell and the user's working set cached; sync indicator (synced, syncing, offline with N pending, error).
- **Audit log:** every create, update, delete, login, export and MCP tool call, append only, viewable by Owner.
- **Backups:** hourly local snapshot (SQLite online backup) and before every migration; daily `age` encrypted copy to an external drive and to a cloud folder; failure alert on the Command Center. Restore runbook tested.
- **Design system:** dark theme default, light option; cyan primary, amber warn and stale, green healthy and profit, red overdue and blocked; Space Grotesk, IBM Plex Sans, IBM Plex Sans Arabic, IBM Plex Mono, all self hosted; tabular numerals for money; `/design` living style guide in LTR and RTL; WCAG 2.2 AA.
- **Health page:** uptime, disk free, last backup result, last sync per device, tunnel status.

### 6.2 Know who we deal with (slim Milestone 1)

- **Parties:** one table for every counterparty with multiple types (supplier, customer, prospect, carrier, contractor, employee, advisor, payment intermediary, official body, competitor). Arabic and Latin names, area or district, GPS, phones, WhatsApp, how we met, referred by, relationship owner, tags, status.
  - Duplicate detection on normalized phone numbers and normalized names.
- **Contacts** at a party, with decision maker flag.
- **Interactions:** call, WhatsApp, visit, email, meeting, note; summary, outcome, next step and due date (creates a task automatically).
  - AC: a garage visit can be logged on a phone, offline, in under 30 seconds, and syncs once without duplicates.
- **Pipelines (Kanban):** sales (Lead, Contacted, Visited, Sample given, Quote sent, First order, Repeat customer, Lost) and supplier (Identified, Contacted, Price list received, Authorization verified, Screened, Approved, Active, Rejected).
- **Visit planner:** list of planned garage visits for a day with check in and quick outcome.
- **Referral tracking:** referred_by link and a "referrers" view.
- **WhatsApp templates:** bilingual library (introduction, price list, quote follow up, payment reminder, thank you, new stock alert) with variables from the record, an "Open in WhatsApp" link, and automatic logging of an interaction when tapped. No automated sending.
- **Research Inbox:** paste a markdown table or upload the `.md` file from the daily research task; preview parsed rows; dedupe against parties and leads; convert accepted rows to prospects or suppliers with screening "pending".
- **Tasks, comments with @mentions, partner activity feed, handoff notes with read receipts.**
- **Compliance Center (core):**
  - Import the OFAC SDN list from OFAC's Sanctions List Service (URL and format verified at build time; see ADR-010), store list version and date.
  - Fuzzy match party names, including Arabic transliteration variants, against SDN names and aliases. Results: no match, possible match, confirmed match. Never auto clear a possible match. Link to the official OFAC Sanctions List Search for a manual check. Save evidence (screenshot or file).
  - Every party needs a screening record before any PO, invoice or payment can be finalized (gate enforced from Milestone 3 onward; in the Lean Release the party badge and the Command Center alert show "unscreened").
  - Re screen when the list updates or every 90 days (setting).
  - Registration and licensing tracker; advisor register with "what each professional confirmed and when".
  - Neutral red flag warning on wording that suggests informal payments, undeclared goods or cash structuring. No bribe or facilitation expense category exists.
- **Seed data:** the 8 suppliers (status "Price request sent 2026-11-29, reply pending", screening "pending"), 7 brands (Total, Liqui Moly, Castrol, Shell, Motul, Havoline, Mobil as reference competitor), the 6 open item tasks, currencies, rate types, chart of accounts, phase framework with empty targets. Business phone numbers are seeded only after Marc confirms them.
  - AC: all 8 seed suppliers are in the supplier pipeline with screening records.

### 6.3 Know our numbers (Lean slice of Milestone 2)

- **Market price observations:** fast mobile entry (product or free text, market, price level, price, currency, unit, photo, auto date, user and location), source type, confidence; history per product and market; STALE badges.
- **Exchange rates:** per day, per pair, per rate type (official CBS, parallel market, remittance, Lebanese market, our transaction), buy and sell, source, entered by. Chart of official versus parallel and the gap. No rate is ever assumed; a conversion without a rate shows "missing rate".
- **Currencies:** USD (base), SYP (new), SYP_OLD (legacy, converted to SYP at exactly 100:1 per the 2026 redenomination; reference to be re-verified), LBP.
- **Ledger core:** chart of accounts (section 8.12 of the brief), journal entries with lines carrying currency, amount, rate, rate type, rate date, and USD amount; balanced in USD and in each transaction currency; fiscal periods open, closed, locked.
- **Cash accounts** per currency and method (cash USD, cash SYP, cash LBP, Sham Cash, bank, card, hawala or exchange office, other) and money in transit.
- **Expenses** with categories, receipt photo, payment method, rate used; posting to the ledger automatically.
- **Partner capital:** contributions and draws per partner with running balances. "Partnership agreement: not signed" red badge until the agreement tracker says signed.
- **Command Center (Lean):** cash by account and currency (USD total at a chosen rate type, with rate date shown), today list (my tasks, follow ups due, screenings due, stale prices and rates), partner feed, alerts (unscreened parties, stale rate, unsynced changes, backup failure, agreement not signed), quick actions.
  - AC: accounting invariant tests pass, and an expense paid in SYP at the parallel rate appears correctly in USD reports with its rate label.

---

## 7. Later modules (specified, not in the Lean Release)

These follow the brief exactly; detailed specs will be expanded before each milestone starts:

- Purchasing (RFQs, quote comparison, POs, three way match, payables aging), with export control warnings on US origin or US brand items.
- Shipments and border status log, document checklist, self carry mode with declaration reminder, incident log.
- Landed cost engine with allocation methods, waterfall, market based pricing advisor, what if mode and sensitivity ranking. Lebanese VAT is a cost unless an Owner marks it recoverable with an advisor note. Syrian duty comes only from the confirmed tariff table, else "missing".
- Inventory lots with authenticity evidence, FIFO costing (ADR-011), movements, counts, expiry and heat warnings, reorder suggestions capped by available cash.
- Sales: quotes, orders, bilingual invoices with gapless numbers (ADR-008), authenticity certificate with QR and a public verification page that shows no prices, costs or other customers' data.
- Receivables, credit limits, aging buckets, collections, statements, transparent credit risk score, concentration alert.
- Full reports, analytics area, month close, accountant package and QuickBooks compatible CSV.
- Scenario planner, risk register, decision log, goals with kill criteria, pre mortem template.
- Documents vault with OCR drafts; People (staff and contractors, commission on collected invoices).
- Strategy Desk: read only tools, local MCP server, analysis pack, briefs, anomaly detection, 13 week cash forecast, evaluation set of 30+ questions in CI, API mode behind the $0 budget switch.
- Notifications (web push), Settings and full data export.

---

## 8. Non functional requirements

| Area | Target |
|---|---|
| Laptop footprint | Under 500 MB RAM at idle (measured and reported each milestone) |
| Phone performance | First load under 3 s on a mid range Android on a slow 3G profile; interactions under 100 ms |
| Power loss | Survives forced power off with no committed data lost; integrity check on startup |
| Offline | Create and edit offline: interactions, visits, price observations, expenses, tasks, comments (Lean); sales, payments, stock counts later |
| Security | STRIDE threat model, 2FA, deny by default authorization, rate limiting, input validation, dependency scanning in CI |
| Accessibility | WCAG 2.2 AA, keyboard navigation, screen reader labels in both languages, 44 x 44 px touch targets |
| Writing | Plain language, no em or en dashes |

---

## 9. Five lens review of this spec

1. **Operator:** Two people can run the Lean Release with phones. Ihsan needs a reliable remote address (ADR-005) and Marc's laptop has to be on. The PWA keeps working offline when the laptop is off.
2. **Customer:** The software does not win a garage owner by itself. What it adds for him is visible authenticity proof (later milestone) and fast, consistent follow up. The Lean Release puts most effort into follow up discipline.
3. **CFO:** Build cost is $0 in cash. The only likely cash cost is a domain name, about $10 to $15 per year (ASSUMPTION, to check at the registrar before buying). The real cost is partner time spent on software instead of selling, which is why the scope is lean.
4. **Risk and compliance:** Screening logs, advisor confirmations and the registration tracker create a paper trail. The app gives no legal, customs or tax conclusions. Personal data is limited to business contacts.
5. **CEO:** Highest leverage remains the first 10 garage conversations. The app earns its place only if it makes those conversations easier to run and follow up.

---

## 10. Open questions and unverified items

| # | Item | Needed for | Owner | Default if unanswered |
|---|---|---|---|---|
| Q1 | Laptop OS, RAM, free disk, age | ADR-003 packaging | Marc | Mid range laptop, native Node service |
| Q2 | Buy a domain (about $10 to $15 per year, ASSUMPTION) for Cloudflare Tunnel + Access, or keep $0 and accept limits | ADR-005 remote access | Marc | **No default; build proceeds on LAN only until decided** |
| Q3 | Off laptop backup: external drive, cloud folder, or both; which cloud account | Backups | Marc | Both, `age` encrypted, one key per partner |
| Q4 | Approval thresholds | Two step approvals | Marc and Ihsan | Single partner up to $500, both above (ASSUMPTION) |
| Q5 | Invoice language | Invoices (later) | Marc | Arabic and English side by side |
| Q6 | Costing method | Inventory (later) | Marc | FIFO |
| Q7 | Show supplier name on public authenticity page | Certificates (later) | Marc | Only if the supplier agrees, else "authorized distributor in Lebanon" |
| Q8 | Logo | Branding | Marc | "SS Trading" wordmark in Space Grotesk with cyan accent |
| Q9 | Paid hosting revisit trigger (gross profit amount) | Settings | Marc | Note shown at a third user or repeated downtime |
| Q10 | Confirm business numbers +961 76 996 697 and +963 997 556 014 before seeding | Seed data | Marc | Not seeded |
| Q11 | Is `MMM2020` the long term home, or move to a dedicated private repo later | Repo hygiene | Marc | Stay in `ss-trading-os/` folder for now |
| U1 | Cloudflare service and reachability from Syria and Lebanon | ADR-005 | Claude prepares test, partners run it | Must be tested on real devices before go live |
| U2 | Every regulatory fact in brief section 5 | Reference tables | Claude re-checks at build; professionals confirm | Stored as dated, sourced reference rows only |
