# Data Model

Status: v0.2, 2026-12-01. Tables marked **[L]** are built in the Lean Release; the rest are designed now so later milestones need no rework.

**Built so far:** migration `0001_init` (Milestone 0: users, sessions, devices, recovery codes, invites, audit log, settings, idempotency keys, sync counter, tasks, backup runs) and `0002_crm_compliance` (Milestone 1). Deviations from the plan below, both in ADR-020: party types are a JSON array on `parties`, and pipeline stages are columns on `parties` (no `party_type_links`, `opportunities` or `supplier_onboarding` tables yet). Comments have a `comment_reads` table for handoff read receipts. SDN names live in `sdn_names` with normalized tokens.

`0003_numbers` (Milestone 2): `documents` (BLOBs, ADR-022), `brands`, `products`, `market_prices`, `exchange_rates` (buy, sell and computed `rate`), `accounts` (with `system_key` and `is_header`), `fiscal_periods`, `journal_entries` (gapless `entry_no`, `kind`), `journal_lines`, `cash_accounts`, `expense_categories`, `expenses`, `transfers` (one row per transfer, instead of a separate `transfers_in_transit` table), `partner_equity_txns`, `partnership_agreement` (one row). Triggers block changes to posted entries and lines, posting into locked periods, posting to header accounts, and reopening a locked period. Allocation of profit to partners waits for a signed agreement.

## Conventions (every table)

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT (UUIDv7) | Generated on the client so offline creation works |
| `created_at`, `updated_at` | TEXT ISO 8601 UTC | |
| `created_by`, `updated_by` | TEXT FK users | |
| `deleted_at` | TEXT nullable | Soft delete |
| `is_demo` | INTEGER 0/1 | Demo rows are badged and excluded from real totals |

- **Money:** `amount_minor` INTEGER plus `currency` TEXT. Never floating point.
- **Rates:** `rate` TEXT decimal, plus `rate_type`, `rate_date`, `rate_id` (FK exchange_rates).
- **Provenance block** (on every price, rate, duty, fee, market figure): `source_type` (SOURCED, QUOTED, ASSUMPTION, ILLUSTRATIVE), `source_url`, `source_date`, `source_who`, `source_note`, `effective_date`. Check constraint: SOURCED needs url and date; QUOTED needs who and date; ASSUMPTION needs who and note.
- **Audit:** every write appends to `audit_log` (table, row id, action, before JSON, after JSON, user, device, time, request id). Nobody can update or delete it; a trigger blocks it.

## Entity relationship diagram (core)

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ devices : registers
  parties ||--o{ party_type_links : "is of type"
  parties ||--o{ contacts : employs
  parties ||--o{ interactions : about
  parties ||--o{ opportunities : "sales pipeline"
  parties ||--o{ supplier_onboarding : "supplier pipeline"
  parties ||--o{ visits : visited
  parties ||--o{ screenings : screened
  parties ||--o| party_terms : terms
  parties }o--o| parties : referred_by
  sdn_imports ||--o{ sdn_entries : contains
  screenings }o--o{ sdn_entries : "possible matches"
  advisors ||--o{ advisor_confirmations : confirms
  brands ||--o{ products : makes
  products ||--o{ market_prices : observed
  exchange_rates ||--o{ journal_lines : "used by"
  accounts ||--o{ journal_lines : posts
  journal_entries ||--|{ journal_lines : contains
  fiscal_periods ||--o{ journal_entries : in
  cash_accounts ||--|| accounts : "backed by"
  expenses ||--|| journal_entries : posts
  partner_equity_txns ||--|| journal_entries : posts
  research_leads }o--o| parties : "converted to"
  tasks }o--o| parties : linked
  suppliers_po["purchase_orders"] ||--|{ po_lines : has
  shipments ||--o{ shipment_costs : incurs
  shipment_costs ||--o{ landed_cost_allocations : allocated
  stock_lots ||--o{ stock_movements : moves
  invoices ||--|{ invoice_lines : has
  invoice_lines }o--|| stock_lots : "sold from"
  payments_received ||--o{ payment_allocations : allocates
  payment_allocations }o--|| invoices : settles
```

## Tables

### Identity and audit **[L]**
- `users` (name, email optional, role, language, digits pref, time zone, totp secret encrypted, status)
- `sessions`, `devices` (last sync time, revoked), `recovery_codes` (hashed)
- `audit_log` (append only), `idempotency_keys` (key, user, first seen, result ref)
- `settings` (key, JSON value, updated_by) for staleness window, margin floors, cash buffer, AI budget, approval thresholds

### Parties and CRM **[L]**
- `parties`: legal_name, trade_name, name_ar, name_norm (search), country, city, area, lat, lng, phones (JSON), whatsapp, email, website, social (JSON), preferred_language, preferred_channel, how_met, referred_by_party_id, owner_user_id, tags (JSON), rating, status, notes
- `party_type_links`: party_id, type (supplier, customer, prospect, carrier, contractor, employee, advisor, payment_intermediary, official_body, competitor)
- `contacts`: party_id, name, name_ar, role, phones, whatsapp, is_decision_maker
- `interactions`: party_id, contact_id, channel (call, whatsapp, visit, email, meeting, note), occurred_at, summary, outcome, next_step, next_step_due, template_id (if from WhatsApp template), logged_by
- `opportunities`: party_id, stage, value_estimate_minor, currency, probability, expected_close, lost_reason
- `supplier_onboarding`: party_id, stage, price_request_sent_at, reply_received_at, authorization_verified (evidence doc), notes
- `visits`: party_id, planned_at, checked_in_at, lat, lng, outcome, samples_given, follow_up_task_id
- `party_terms`: credit_allowed, credit_limit_minor, currency, payment_terms_days, price_list_id
- `whatsapp_templates`: key, language, body with `{{variables}}`, purpose
- `research_leads`: raw row JSON, name, type, area, contact_channel, evidence_url, source_date, confidence, screening_status, converted_party_id, batch_id

### Compliance **[L]**
- `sdn_imports`: source_url, file_hash, publish_date, imported_at, row_count
- `sdn_entries`: import_id, uid, name, name_norm, type, programs, aliases (JSON), addresses (JSON)
- `screenings`: party_id, list_name, import_id, query_used, result (no_match, possible_match, confirmed_match), match_details JSON, reviewer, decision, decision_reason, evidence_doc_id, screened_at, next_due
- `registrations_licenses`: type, authority, number, status, issue_date, expiry_date, responsible_user, advisor_id, documents
- `advisors`: party_id, kind (lawyer, customs_broker, sanctions_attorney, cpa), jurisdiction
- `advisor_confirmations`: advisor_id, subject, statement, confirmed_on, document_id, linked table and row
- `compliance_flags`: table, row id, flag, note, raised_by, resolved_by

### Catalog and market **[L]** (products minimal in Lean)
- `brands`: name, origin_country, is_reference_competitor
- `products`: sku, brand_id, line, category, viscosity, specs (JSON), base_oil, pack_size, unit, units_per_carton, barcode, hs_code, country_of_origin, brand_origin, export_control_flag, shelf_life_months, storage_notes, authenticity_guidance
- `vehicle_fitment` (later)
- `market_prices`: product_id or item_text, market (beirut, bekaa, damascus_area, other), price_level (distributor, wholesale, retail, garage), amount_minor, currency, unit, outlet_party_id, photo_doc_id, lat, lng, confidence, provenance block
- `exchange_rates`: rate_date, base, quote, rate_type (official_cbs, parallel, remittance, lebanese_market, our_transaction), buy, sell, provenance block
- `hs_duty_rates` (later): hs_code, description, duty_rate, effective_date, advisor_confirmation_id, provenance block. Empty until a licensed customs broker confirms.

### Accounting **[L]** (core)
- `accounts`: code, name_en, name_ar, type (asset, liability, equity, revenue, cogs, expense), parent_id, currency (nullable), is_control, active
- `fiscal_periods`: start, end, status (open, closed, locked)
- `journal_entries`: entry_date, period_id, memo, source_table, source_id, reverses_entry_id, posted_at, attachment_doc_id
- `journal_lines`: entry_id, account_id, debit_minor or credit_minor, currency, amount_minor (transaction currency), rate, rate_type, rate_date, rate_id, usd_minor, party_id
- `cash_accounts`: name, method (cash_usd, cash_syp, cash_lbp, sham_cash, bank, card, hawala_exchange, other), currency, account_id, holder_user_id
- `transfers_in_transit`: from cash account, to cash account, sent_at, confirmed_at
- `expense_categories`: name_en, name_ar, account_id. **No bribe or facilitation category exists, enforced by a test.**
- `expenses`: date, category_id, cash_account_id, amount_minor, currency, rate_id, payee_party_id, receipt_doc_id, note, journal_entry_id
- `partner_equity_txns`: partner_user_id, kind (contribution, draw, allocation), amount_minor, currency, rate_id, journal_entry_id
- `partnership_agreement`: status (none, draft, lawyer_review, signed), document_id, capital_terms, profit_split, roles, decision_rights, dispute_resolution, exit_terms
- `reconciliations` (later), `payroll_lite` (later)

### Purchasing, logistics, inventory (later)
`rfqs`, `supplier_quotes`, `purchase_orders`, `po_lines`, `supplier_invoices`, `supplier_payments`, `shipments`, `shipment_events`, `shipment_costs` (with receipt and provenance), `border_status_log`, `incidents`, `landed_cost_allocations`, `locations`, `stock_lots` (batch number, production date, expiry, unit landed cost, authenticity evidence), `stock_movements`, `stock_counts`.

### Sales and receivables (later)
`price_lists`, `price_list_items`, `quotes`, `sales_orders`, `invoices` (final_number assigned at sync, see ADR-008), `invoice_lines` (lot_id required), `delivery_notes`, `credit_notes`, `payments_received`, `payment_allocations`, `collections_actions`, `authenticity_certificates` (public token, no prices).

### Collaboration and planning (tasks and comments **[L]**)
`tasks`, `comments` (mentions JSON), `activity_feed`, `handoffs` (read receipts), `approvals` (two step), `decisions`, `goals` (phase, metric, target, deadline, kill criteria), `scenarios`, `risks`, `documents` (path inside the app data folder, hash, mime, linked records, expiry), `notifications`.

## Invariants (tested)

1. Every journal entry balances: sum of debits equals sum of credits in USD and in each transaction currency.
2. Trial balance sums to zero.
3. Posted journal entries are never updated; corrections are reversals.
4. Locked periods reject inserts dated inside them.
5. Inventory sub ledger equals the inventory control account (from Milestone 3).
6. Receivables sub ledger equals the receivables control account (from Milestone 3).
7. ILLUSTRATIVE and `is_demo = 1` rows never appear in real totals.
8. No conversion happens without a stored rate row.
