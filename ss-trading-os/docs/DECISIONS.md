# Architecture Decision Records

Each ADR states the decision, why, what was checked and when, and what would make us revisit it. Status values: PROPOSED (waiting for Marc), ACCEPTED, SUPERSEDED. Marc approved the spec on 2026-12-01 ("Approved, start Milestone 0 on LAN only"), so the ADRs below are ACCEPTED unless marked otherwise.
Versions below were read from the npm registry on 2026-12-01 and must be re-checked when the project is scaffolded.

---

## ADR-001: TypeScript everywhere, one repository folder

- **Status:** ACCEPTED, amended 2026-12-01
- **Decision:** TypeScript for server, client, MCP server and scripts. Code lives in `ss-trading-os/` inside `M888-wq/MMM2020` on branch `claude/ss-trading-os` until Marc moves it to a dedicated private repo.
- **Why:** one language for two partners and future contractors; shared types for money and sync contracts.
- **Checked 2026-12-01:** `typescript` latest is 7.0.2 (Apache-2.0). Version 7 is a major release. At scaffold time we confirm that the linter, Drizzle and Vite toolchain work with it; if not, we pin the newest 6.x or 5.x line that does and record it here.
- **Amendment 2026-12-01:** pinned **TypeScript 6.0.3**, not 7.0.2. Reason: `typescript-eslint` 8.74.0 (the linter that also enforces the dash rule) requires TypeScript below 6.1 (peer dependency `>=4.8.4 <6.1.0`, read from npm on 2026-12-01).
- **Revisit if:** typescript-eslint supports TypeScript 7.

## ADR-002: Server framework is Hono on Node.js, not Next.js

- **Status:** ACCEPTED
- **Decision:** Hono 4.x API server on Node 22 LTS that also serves the static, prebuilt PWA. Client is a Vite + React single page app.
- **Why:** the brief sets a 500 MB idle RAM budget on Marc's personal laptop. A small Hono process plus static files should use much less memory than a Next.js server with server rendering (ASSUMPTION; we measure both idle footprints in Milestone 0 and record the numbers here). Offline first apps get little benefit from server rendering because the client renders from IndexedDB anyway.
- **Checked 2026-12-01:** `hono` 4.13.23 MIT; `next` 16.4.6 MIT; `vite` 8.4.0 MIT; `react` 19.3.1 MIT; Node available: 22.x.
- **Measured 2026-12-01:** the built Hono server used **75 MB RSS after 60 seconds idle** (Linux test container, Node 22, after serving the app shell). That is 15% of the 500 MB budget, so a Next.js comparison was not needed. Re-measure on Marc's laptop.
- **Revisit if:** we move to managed hosting where Next.js features matter.

## ADR-003: Packaging on the laptop

- **Status:** ACCEPTED 2026-12-01. Marc's laptop is a **MacBook Pro** (STATED by Marc), Apple Silicon (arm64), macOS 26.5.1, **8 GB of memory** and about 120 GB free disk (as reported by the Mac itself on 2026-12-01; Marc had stated 16 GB). Decision: native launchd daemon under a dedicated `sstos` macOS user (`deploy/macos/com.sstrading.os.live.plist`, LAPTOP_SETUP.md section "macOS"). Docker Desktop is not used: its Linux VM would take more memory than the app itself (75 MB measured). FileVault must be on. Free disk and laptop age still unknown; the app plus a year of data and backups is expected to stay under a few GB (ASSUMPTION).
- **Options:**
  1. Native service under a dedicated OS user (systemd on Linux, launchd on macOS, NSSM or Task Scheduler service on Windows). Lowest memory. Isolation by OS file permissions.
  2. Docker Compose. Stronger isolation and easy rebuild, but Docker Desktop on macOS and Windows runs a VM that commonly takes 1 GB or more of RAM by itself (ASSUMPTION, to be measured), which breaks the 500 MB budget.
- **Proposed default:** option 1 on macOS and Windows, either on Linux. The app reads and writes only inside its own data folder (`SSTOS_DATA_DIR`), enforced by path checks in code and by OS permissions.
- **Revisit when:** Marc sends OS, RAM, free disk and age.

## ADR-004: Database is SQLite (WAL) through Drizzle ORM

- **Status:** ACCEPTED, amended 2026-12-01
- **Decision:** SQLite in WAL mode with `synchronous=FULL` for crash safety, `foreign_keys=ON`, `PRAGMA integrity_check` on startup, checkpoint on clean shutdown. Accessed through Drizzle ORM with `better-sqlite3`. Schema written so it also runs on PostgreSQL (UUID text keys, ISO 8601 UTC timestamps, integer money).
- **Why:** zero cost, one file to back up, survives power cuts well when configured this way, and Drizzle supports both SQLite and Postgres so moving to the cloud later is a config change plus a tested migration script.
- **Checked 2026-12-01:** `drizzle-orm` 0.45.4 Apache-2.0; `drizzle-kit` 0.31.11 MIT; `better-sqlite3` 13.2.0 MIT.
- **Note:** `synchronous=FULL` costs some write speed; with two users this is irrelevant.
- **Amendment 2026-12-01 (Drizzle deferred):** Milestone 0 uses plain prepared statements in small service modules, with hand written SQL migrations that each have a `.down.sql` file (versioned and reversible, as the brief requires). Reason: the Milestone 0 schema is small, and hand written migrations let us add the triggers that make the audit log append only. All SQL stays inside service modules and uses portable syntax. We revisit Drizzle at Lean task L.12 (ledger), where typed queries pay off. Postgres portability is unchanged.
- **Power loss evidence:** `test/server/db.test.ts` kills a writer process with SIGKILL mid write; every acknowledged commit survives and the integrity check passes.

## ADR-005: Remote access for Ihsan

- **Status:** DECIDED FOR NOW 2026-12-01: **LAN only** (Marc: "start Milestone 0 on LAN only"). Remote access for Ihsan stays open; options A and B below still need Marc's choice before go live.
- **Update 2026-12-02:** Marc chose **option B (free route)**. Plan in [GO_LIVE.md](GO_LIVE.md) section 1: eu.org domain, Cloudflare free DNS and a named tunnel; Cloudflare Access left off because its signup may require a card (unverified), so the app's own password plus authenticator remains the lock. The app now treats an `https://` public address as secure (secure `__Host-` cookie and HSTS, tested). If eu.org does not approve within 2 weeks, option A needs Marc's approval.
- **What we checked on 2026-12-01:**
  - **Cloudflare Tunnel + Cloudflare Access:** Cloudflare lists a Zero Trust Free plan at $0 for up to 50 users, aimed at small teams ([pricing](https://www.cloudflare.com/plans/sase-zero-trust.md), [plans blog](https://blog.cloudflare.com/teams-plans)). A *named* tunnel with a stable hostname needs a domain on Cloudflare DNS ([tunnel docs](https://developers.cloudflare.com/tunnel/concepts/)). The free option without a domain, "Quick Tunnels" on `trycloudflare.com`, gives a random hostname that changes each time it starts, has no uptime guarantee, and is meant for testing ([quick tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)). We still need to read Cloudflare's Self-Serve Subscription Agreement for business use wording, and Cloudflare's own sanctions policy toward Syria based users ([Cloudflare on sanctions](https://blog.cloudflare.com/the-challenges-of-sanctioning-the-internet)).
  - **Tailscale:** the Personal plan is free but described by Tailscale as only suitable for non-commercial use ([pricing](https://tailscale.com/pricing?plan=personal), [FAQ](https://tailscale.com/docs/reference/faq/pricing)). **Excluded** for this business, as the brief requires.
  - **Self hosted WireGuard or Headscale:** free and open source, but needs a reachable public IP and port forwarding. Home and mobile networks in Damascus and Lebanon often sit behind carrier grade NAT (ASSUMPTION, to be tested). Also, it would open a port on Marc's personal laptop, which the brief forbids.
- **Why the random Quick Tunnel hostname does not work for us:** a PWA's offline database, install and service worker are tied to the exact web address (origin). A hostname that changes on every restart would wipe each phone's offline data and break the installed app after every power cut. Passkeys also need a stable origin.
- **Options for Marc:**
  | Option | Cash cost | Reliability | Notes |
  |---|---|---|---|
  | A. Buy one cheap domain, put it on Cloudflare, use a named tunnel + Access | About $10 to $15 per year (ASSUMPTION, check registrar price before buying) | Good | Recommended. Smallest spend that makes remote access dependable. |
  | B. Free domain from a free registry that Cloudflare accepts (for example `eu.org`) | $0 | Good once approved | Approval can take weeks and is not guaranteed; terms to be read. Needs verification. |
  | C. LAN only for now | $0 | Ihsan has no access | Fine during development; not acceptable for go live. |
- **Recommendation:** start with C during Milestone 0 development, apply for B in parallel, and if B is not approved within 2 weeks, take A. Marc approves any purchase or account creation.
- **Must test before go live (SPEC U1):** Ihsan from Lebanon and Marc from Syria (or the US), on mobile data and home Wi Fi, reach the app through the tunnel.

## ADR-006: Offline first sync with an outbox and immutable money records

- **Status:** ACCEPTED. Built for tasks in Milestone 0; tested with a lost response retry (`test/web/sync.test.ts`) and with a real browser offline, reload, reconnect run (`e2e/core.spec.ts`).
- **Decision:**
  - Client stores its working set and an outbox in IndexedDB using Dexie 4.x. Every change is an operation with a client generated UUIDv7 record id and an idempotency key. The server records processed keys, so a retried sync never duplicates a sale or payment.
  - Simple fields (notes, tags, status) use last write wins by server receive time, with the overwritten value kept in the audit log.
  - Money records (journal entries, payments, invoices, stock movements) are **append only once posted**. A correction is a reversal plus a new entry, never an edit. This removes silent overwrites by design. Drafts can conflict; a conflict screen shows both versions.
- **Why:** simplest model that meets "money records must never be silently overwritten" and is easy to audit.
- **Checked 2026-12-01:** `dexie` 4.4.7 Apache-2.0; `vite-plugin-pwa` 2.0.0 MIT.

## ADR-007: Money and FX arithmetic

- **Status:** PROPOSED
- **Decision:** all amounts are integers in minor units (USD cents; SYP and LBP in whole units unless a minor unit is confirmed). Exchange rates are stored as decimal strings and handled as scaled integers (rate x 10^8) with `BigInt` math and half even rounding, written in one small module with property based tests. Allocation of a total across lines uses the largest remainder method so parts always sum exactly to the total. SYP_OLD converts to SYP by integer division by 100; a remainder (under 100 old pounds) is reported, not dropped.
- **Why:** no floating point in money; exact and testable.
- **Checked 2026-12-01:** `fast-check` 4.11.0 MIT for property based tests.

## ADR-008: Gapless invoice numbers with offline devices

- **Status:** PROPOSED (applies from Milestone 3)
- **Decision:** offline devices create invoices as drafts with a temporary reference (for example `D-<device>-<n>`). The final legal number is assigned by the server in one transaction at sync, from a single sequence per document type and year. No number blocks per device, because a lost phone would leave gaps.
- **Trade off:** an invoice created offline has no final number until sync. The PDF shows "DRAFT" until then. If a customer needs a final invoice on the spot while offline, the partner shares it after sync.

## ADR-009: Authentication

- **Status:** ACCEPTED. Built in Milestone 0.
- **Decision:** password hashing with argon2id (`@node-rs/argon2`, prebuilt binaries, no compiler needed on the laptop), mandatory TOTP 2FA (`otplib`), 10 one time recovery codes, server side sessions in SQLite with `HttpOnly`, `Secure`, `SameSite=Strict` cookies, invite links that expire. Passkeys (`@simplewebauthn/server`) added once a stable domain exists (ADR-005).
- **Checked 2026-12-01:** `@node-rs/argon2` 2.2.2 MIT; `otplib` 13.6.0 MIT; `@simplewebauthn/server` 14.1.0 MIT.

## ADR-010: OFAC SDN data source and matching

- **Status:** PROPOSED
- **Decision:** download the SDN list from OFAC's Sanctions List Service. The export path found on 2026-12-01 is `https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_ENHANCED.XML` (plus CSV files `SDN.CSV`, `ALT.CSV`, `ADD.CSV`) ([OFAC SDN download page](https://sanctionslist.ofac.treas.gov/Home/static/sdn.html)). Exact URLs and formats are confirmed again when the importer is built. Each import stores the file hash, publish date and row counts.
- **Matching:** normalize (case, punctuation, Arabic normalization, transliteration variants), then score with token based Jaro Winkler across primary names and aliases. Results above a threshold are "possible match" and need a human decision with a written reason. Nothing is cleared automatically. The official OFAC Sanctions List Search link is always shown for a manual second check.
- **Limit stated in the UI:** a tool match is a screening aid, not legal advice. Edge cases go to a US sanctions attorney.

## ADR-011: Inventory costing is FIFO

- **Status:** PROPOSED (applies from Milestone 3), default from the brief
- **Why:** lot tracking for authenticity already ties each sale line to a lot; FIFO follows the physical flow and keeps lot level margins honest. Weighted average stays configurable later only with a new ADR.

## ADR-012: PDF generation with correct Arabic

- **Status:** PROPOSED, to be proven by a spike before Milestone 3
- **Options:** (a) render bilingual HTML with the self hosted fonts and print to PDF with headless Chromium through Playwright; correct Arabic shaping and RTL come from the browser engine; Chromium starts only when a PDF is requested and exits after, so idle RAM is unaffected. (b) `pdfmake` 0.3.15 or `@react-pdf/renderer` 4.9.2, lighter, but Arabic shaping and bidi support must be proven.
- **Plan:** a spike renders one bilingual invoice with each option; we choose the one that shapes Arabic correctly and record it here.

## ADR-013: Backups with `age` encryption, one key per partner

- **Status:** ACCEPTED. Built in Milestone 0 with the `age-encryption` npm package 0.3.1 (BSD-3-Clause, TypeScript implementation of the age format, X25519 keys), so no separate `age` program is needed on the laptop. The `age` command line tool can also decrypt these files.
- **Decision:** hourly local snapshots with SQLite's online backup API plus a copy of the documents folder; before every migration. Daily archive encrypted with `age` (open source) to **two recipients**: Marc's public key and Ihsan's public key. Either partner can restore with their own private key, no shared secret is stored anywhere near the backup. Copies go to (1) an external drive and (2) a cloud sync folder of an account the partners already own (to be chosen; its terms for business files must be checked).
- **Test:** restore onto a second machine before launch, documented in `RUNBOOK_RESTORE.md`.

## ADR-014: Strategy Desk transport

- **Status:** PROPOSED (applies from Milestone 5)
- **Decision:** the MCP server runs over **stdio**, launched by Claude Desktop or Claude Code on the laptop, instead of an HTTP port. That means no network listener at all, which is safer than binding to localhost. It opens SQLite with `readonly: true` and exposes only read tools. Model names and SDK details are re-checked against the official docs before Milestone 5.
- **Checked 2026-12-01:** `@modelcontextprotocol/sdk` 1.32.2 MIT; `@anthropic-ai/sdk` 1.16.0 Apache-2.0 (API mode only, disabled while budget is $0).

## ADR-015: Charts

- **Status:** PROPOSED
- **Decision:** Apache ECharts 6.x (Apache-2.0) for charts, with RTL handled by mirroring axes and legends in our wrapper. Takeaway titles and provenance labels in tooltips.
- **Checked 2026-12-01:** `echarts` 6.1.0 Apache-2.0.

## ADR-016: Testing stack

- **Status:** ACCEPTED
- **Decision:** Vitest for unit and integration tests, fast-check for property tests, Playwright for end to end tests in both languages on a mobile viewport and with network throttling and offline mode.
- **Checked 2026-12-01:** `vitest` 5.1.2 MIT; `@playwright/test` 1.65.2 Apache-2.0.

## ADR-017: Client side stack details

- **Status:** ACCEPTED 2026-12-01
- **Decision:** `wouter` 3.13.0 for routing (tiny, Unlicense), `i18next` with JSON files for Arabic and English including Arabic plural forms (zero, one, two, few, many, other), `@fontsource` packages for self hosted fonts (SIL OFL 1.1), importing only the Latin and Arabic subsets so the offline cache stays small (711 KB total precache). The service worker caches only the app shell; business data offline lives in IndexedDB, never in the HTTP cache.
- **Updates:** a new app version waits for the user to accept a reload, so a half filled form is never lost.

## ADR-018: HTTPS on the LAN with a local certificate authority

- **Status:** ACCEPTED 2026-12-01
- **Why:** browsers only allow service workers (offline app, install to home screen) on HTTPS or on `localhost`. A LAN address like `http://192.168.1.20` would not work offline on phones.
- **Decision:** `mkcert` creates a local certificate authority and a certificate for the laptop's fixed LAN address. The root certificate is installed on each partner's phone (LAPTOP_SETUP.md section 6). The server reads `SSTOS_TLS_CERT` and `SSTOS_TLS_KEY`.
- **Risk:** the root key on the laptop must stay private (SECURITY.md).

## ADR-019: Sanctions name matching method

- **Status:** ACCEPTED 2026-12-01 (Milestone 1)
- **Context:** the brief asks for fuzzy matching of party names, including Arabic transliteration variants, against the OFAC SDN list, with every possible match reviewed by a person and nothing cleared automatically.
- **Decision:**
  - Data: `SDN.CSV` (primary names) and `ALT.CSV` (aliases) from OFAC's Sanctions List Service, downloaded weekly, or uploaded as files when OFAC cannot be reached. Individuals ("LAST, First") are indexed in both orders. Names of the two latest imports are kept.
  - Names checked per party: legal, trade and Arabic names, plus every contact person at the party (owners are often the sanctioned link).
  - Score: tokens after normalization (Arabic letter unification, transliteration, company words such as "LLC" and "trading" removed). Two way, weighted token coverage: how much of the query is found in the listed name counts double, how much of the listed name is found in the query counts once. Rare tokens weigh more than common ones ("bank", "commercial", "Ahmad"), using inverse document frequency from the list itself. Arabic script names are also compared by consonant skeleton (Arabic omits short vowels). Threshold 0.85 means "possible match".
  - A possible match needs a person to decide: clearing requires a written reason (10+ characters, enforced in the database) and confirmation that the official OFAC Sanctions List Search was checked by hand. A confirmed match blocks. A later re-screen with the same candidates shows the earlier decision so it can be repeated in one step, still by a person.
  - A changed list makes every party due for re-screening at once; otherwise every 90 days.
- **Revised after the Milestone 1 review (same day):** Arabic articles ("al-", "el-", "ال") are dropped, "Abd al-/Abdel/Abdul" forms are unified, common given names (Muhammad, Ahmad, Husain, Mahmud) have one spelling, Arabic consonant skeletons must be identical (first letter kept), and a second path flags any party whose name contains every word of a listed name including a rare word ("Hamsho Lubricants SARL" for "HAMSHO INTERNATIONAL GROUP"; a one word listed name must match exactly).
- **Measured on the real list published 2026-11-20 (19,629 entries):** 21 of 23 known listed names found, including Arabic script ("ماهر الأسد", "بشار الأسد", "رامي مخلوف"), names without the article ("Maher Assad", "Bashar Assad") and listed names inside trade names ("Hamsho Lubricants SARL", "Al-Assad Maher Garage and Lubricants"). 12 of 26 known clean names were flagged for review, mostly short brand like names ("Castrol" vs "ASTROL-1", "Liqui Moly HQ" vs "MOLLY"). About 0.4 s per party.
- **Known gap:** a business named only with the SURNAME of a listed person ("Makhlouf Oils") is not flagged unless the business itself is listed; flagging every family name would bury real matches in noise. Mitigation: add the owner as a person on the contact so the full name is screened.
- **Safeguards added after the review:** renaming a party or adding or renaming a person makes its screening due at once; every earlier name is checked again on re-screening; a confirmed match stays blocked whatever later screenings say; blocked parties are never in the bulk "screen all" queue; only an Owner or Partner can mark a supplier screened, approved or active, and only while its screening is clear.
- **Trade off:** we accept false flags (minutes of review) to avoid misses (legal exposure). The tool is a screening aid, not legal advice; edge cases go to a US sanctions attorney.
- **Reachability:** OFAC redirects downloads to a US government AWS storage host. Whether that is reachable from Syria and Lebanon is not known yet; the file upload path covers the case where it is not.

## ADR-020: Pipeline stages and party types stored on the party

- **Status:** ACCEPTED 2026-12-01
- **Decision:** party types are a JSON array column on `parties` (instead of a `party_type_links` table), and the sales and supplier pipeline stages are columns on `parties` (instead of separate `opportunities` and `supplier_onboarding` tables). Reason: both partners work offline on phones; one synced record per party is simpler and conflict free enough for two users. Deal values, probabilities and multiple deals per party arrive with quotes and orders in Milestone 3, as an `opportunities` table, without changing this.

## ADR-021: Money, rates and currency arithmetic

- **Status:** ACCEPTED 2026-12-02 (Milestone 2)
- **Decision:**
  - Amounts are integers in minor units with a currency code. Every currency (USD, SYP, SYP_OLD, LBP) is stored with 2 minor digits. This is a storage convention, not a claim about which coins exist.
  - A rate is a decimal string meaning "units of the currency per 1 US dollar", up to 8 decimals, handled as a BigInt scaled by 10^8 (`shared/money.ts`). No floating point touches an amount or a rate.
  - A rate row has buy and/or sell. Conversions use the mid of the two, or the one given; the value used is stored on every journal line with its rate type, rate date and rate row id.
  - USD conversion rounds half up to the cent. Lines in one entry that share a currency and rate get their USD value from one conversion split by amount (largest remainder), so an entry balances exactly in USD and in each currency.
  - SYP_OLD is its own currency with its own rate rows. The 100 to 1 redenomination is **not** applied automatically until the reference is verified.
  - Rate rows are frozen once the books use them (no edit, no delete); a correction is a new rate row. ILLUSTRATIVE and DEMO rates are refused by the posting engine.
- **Why:** the brief forbids assumed rates and requires USD reports with the rate label. Exact integer arithmetic makes the invariants testable (property tests run random sequences of expenses, transfers, contributions and reversals).

## ADR-022: Photos and attachments stored inside the database (Lean Release)

- **Status:** ACCEPTED 2026-12-02 (Milestone 2)
- **Decision:** receipt photos, shelf photos and journal attachments are stored as BLOBs in a `documents` table (8 MB limit, type detected from the file's bytes: JPEG, PNG, WebP, PDF). Phones shrink photos to 1600 px JPEG before upload. A photo taken offline is kept on the phone with its final id and uploaded before the record that points at it.
- **Why:** the hourly snapshots and encrypted daily archives already cover the database, so photos are backed up with no extra moving parts. At Lean volumes (hundreds of photos of about 200 KB) the database stays small.
- **Revisit:** when the documents vault arrives (Milestone 3 or later), or if the database passes about 1 GB.

## ADR-023: Transfers, currency exchange and realized FX results

- **Status:** ACCEPTED 2026-12-02 (Milestone 2)
- **Decision:**
  - Money moved between our own accounts is booked in two steps: sent (to "Money in transit") and received (out of it). Until someone confirms receipt, the money shows as in transit on the Command Center.
  - Same currency: a shortfall on arrival is a "Bank, exchange and transfer fees" expense at the send rate.
  - Different currencies: the exchange goes through a "Currency exchange clearing" account so each currency still balances. The received amount is valued either at a stored market rate chosen by the person, or at the rate implied by the two amounts, which is then saved as an "our own exchange" (QUOTED) rate row. The difference from the carrying value is posted as a realized FX gain or loss using zero amount lines in the foreign currency. The clearing account always ends at zero in USD (tested).
  - Unrealized revaluation of cash balances at period end is not posted in the Lean Release. Instead the Command Center values cash at the latest rate of a chosen type (parallel by default) next to the book value, with the rate date.
  - The rate picker defaults to the latest parallel market rate, because a browser test showed that "newest rate of any type" silently picked the official rate.
- **Needs confirmation:** a CPA should confirm the treatment of FX results for US reporting.

## ADR-024: Desktop design: frosted glass over a steppe wallpaper

- **Status:** SUPERSEDED the same day by ADR-025 (colors, type and motion); the layout, grouping and glass card decisions still hold. Direction from Marc: "frosted glass over a desert wallpaper", a real type scale, one card style, actions at the top, a rewarding main button, the Cmd K palette, and none of the generic "AI dashboard" look.
- **Decision:**
  - The wallpaper is a hand drawn SVG of layered dunes, dawn in the light theme and night in the dark theme. It is self hosted, so it is free and works offline.
  - Every panel is one card style: translucent glass with a blur. Where the browser cannot blur, solid panels are used instead.
  - The menu is a floating glass panel in four groups (Today; Money and prices; Deals and compliance; System). The phone bottom bar keeps the first four items.
  - Type is one family (IBM Plex Sans with IBM Plex Sans Arabic) on a 1.2 scale. Amounts use tabular figures in the text face.
  - The accent is a deep petrol teal. In light mode, warning and success colors are one step darker.
  - Each page has its title and date on the start side and its actions on the end side.
  - Only the main button has hover motion: a lift and a single sheen. It is off when the device asks for reduced motion.
- **Accessibility:** token pairs are tested at WCAG AA. Glass contrast was computed against the darkest and lightest points of both wallpapers, and every text color stays at or above 4.5:1. That is why the night glass is 80% opaque, not 74%. Axe scans pass on every screen in both languages, on phone and desktop.

## ADR-025: Apple color system, 3D wallpaper and motion

- **Status:** ACCEPTED 2026-12-02, partly replaced by ADR-026 on 2026-12-03 (background, title font, motion). Marc asked for "the color themes of Apple", animations and 3D design.
- **Source of the colors:** Apple's Human Interface Guidelines color page (the June 2025 update), read on 2026-12-02 from Apple's own data file. Values used:
  - Gray 6 #F2F2F7 and #1C1C1E, separators, system blue #0088FF (light) and #0091FF (dark).
  - Apple's increased contrast variants: blue #1E6EF4 and #5CB8FF, orange #C55300 and #FFA056, green #008932 and #4AD968, red #FF6165, gray #6C6C70 and #AEAEB2.
- **Where we depart from Apple's defaults, and why:**
  - Apple's standard blue with white text is 3.5:1, and its light increased contrast colors reach 4.5:1 only on pure white. Text tones therefore use the deeper values apple.com itself uses: link blue #0066CC, red #D70015, plus orange #A85000 and green #007A2E.
  - Filled buttons are #0066CC with white text (5.6:1).
  - Every pair passes WCAG AA, including on the glass over the brightest and darkest parts of the wallpaper (computed; light glass is 75% opaque because 72% left gray text at 4.49:1).
- **Type:** San Francisco through the system font on Apple devices (it cannot be shipped with the app under Apple's font license), IBM Plex Sans and Plex Sans Arabic elsewhere.
- **Shape and material:** capsule buttons, 22 px card corners, "glass" panels with a 30 px blur, saturation, a light top edge and a soft shadow.
- **3D and motion:**
  - **Wallpaper:** a 3D scene (sky, three slowly drifting Apple colored lights, four dune layers at different depths) that tilts a few degrees towards the mouse, like Apple TV parallax.
  - **Key numbers:** tiles that lean towards the pointer with a moving highlight.
  - **Pages:** cross fade and settle with a small spring (View Transitions API, falls back to instant).
  - **Buttons:** spring on press; the main button lifts on hover.
  - **Accessibility:** all motion is off when the device asks for reduced motion. Parallax and tilt are mouse and trackpad only, so phones stay static and save battery.
- **Charts:** Apple blue, orange and green (increased contrast in light, deepened in dark), validated for colorblind separation and 3:1 against the surface.

## ADR-026: One color background, rounded titles, Apple style motion

- **Status:** ACCEPTED 2026-12-03.
  - Marc first rejected a music streaming style redesign; it was reverted the same day and is kept only in git history (commit 52a1be3).
  - He then asked to keep the Apple design and make three changes:
    - menu items that jump under the mouse;
    - a single color, see-through Apple style background;
    - titles in a different, thicker font, and more motion, desktop first.
  - He chose background option B out of three he was shown.
- **Background:** one soft blue, #E3ECFA in light and #0B1A33 in dark, under the existing glass panels. The 3D desert wallpaper is removed. Light gray text moved from #6C6C70 to #636366 to keep 4.5:1 on the new color (contrast test).
- **Type:**
  - Titles and key numbers use a heavy rounded face: SF Pro Rounded on Apple devices (through `ui-rounded`), Nunito elsewhere, Tajawal for Arabic. All of these are free: the first ships with Apple devices, and the bundled ones use the SIL Open Font License.
  - Body text stays San Francisco on Apple devices and IBM Plex elsewhere.
  - Page titles are 2.6rem at weight 900 on a desktop.
- **Motion research:** Apple's guidance is to use motion only to show what changed, and to prefer springs over fixed curves ([HIG Motion](https://developer.apple.com/design/human-interface-guidelines/motion), [WWDC23 Animate with springs](https://developer.apple.com/videos/play/wwdc2023/10158/)). Two springs are computed from Apple's duration and bounce model:
  - snappy: 0.4 s, bounce 0.15;
  - bouncy: 0.5 s, bounce 0.3.
- **What moves (all off under reduced motion; hover effects only with a mouse or trackpad):**
  - Page sections rise into place one after another. Alerts slide in from the reading side.
  - Menu items lift and their icons pop and tilt. Their neighbours rise a little, like the Dock.
  - Cards lift under the pointer unless you are typing in them. Key number tiles tilt and grow a little.
  - Key numbers count up to their value. The exact value is always in the page for screen readers.
  - Search opens like Spotlight over a blurred page. Toasts pop in like notifications.
  - Ticking a task pops the check. The sync icon turns while syncing. Badges grow in.
  - Button icons react: the plus turns, the search glass tilts.
- **Readability:** entrances move things but never fade them, so text is readable (and passes the automated accessibility check) from the first frame.
- **Also fixed:**
  - Line charts draw at their shown width, so labels no longer stretch on a wide screen.
  - The page area no longer shows a focus ring after a dialog closes.
- **Demo:** docs/demo/ss-trading-os-motion.mp4 (about 32 s).

## ADR-027: Pipeline board redesign

- **Status:** ACCEPTED 2026-12-03. Marc found the pipeline page "not professional".
- **Problems seen in the old board:**
  - Only four and a half of eight columns fit, and the rest were cut off without any cue.
  - Each card carried a full size dropdown and an underlined link.
  - Empty columns stretched to full height.
  - The Sales / Suppliers switch did not show which board was open.
  - A move the compliance rule forbids could be tried and was then refused by the server.
- **New layout:**
  - **Header:** title, plus a one line summary (on the board, ordering or approved, lost or rejected).
  - **Switch:** an Apple style Sales / Suppliers switch with a sliding thumb.
  - **Stage strip:** a strip showing every stage with its count. Its colour runs from light to full blue as stages progress, green for wins and red for losses. Clicking a stage scrolls to its column.
  - **Columns:** glass columns with arrow buttons and fades at edges that have more beyond them.
  - **Cards:** name, tags, screening state as a coloured dot with text, and a small "Move to..." menu.
- **Moving cards:**
  - Drag and drop with a mouse or trackpad. The menu does the same with a keyboard, a touch screen or a screen reader.
  - Every move shows a confirmation with Undo.
- **Compliance rule shown up front:**
  - Screened, Approved and Active need a clear OFAC screening and an Owner or Partner. These columns say so.
  - The menu disables these options with the reason, and a drop on them is refused with the reason.
  - The rule lives in one shared constant used by both the server and the board (`STAGES_NEEDING_CLEAR_SCREENING`).
- **Tests:** the M1 browser test now checks that Approved is locked before screening and open after a clear screening.
