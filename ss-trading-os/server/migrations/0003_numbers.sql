-- 0003_numbers: Lean slice of Milestone 2 (SPEC 6.3). Documents (photos), catalog, market prices,
-- exchange rates, double entry ledger, cash accounts, transfers, expenses, partner capital, agreement tracker.
-- Money is integer minor units; rates are decimal TEXT "currency per 1 USD" (ADR-021).

-- Photos and attachments, stored inside the database for the Lean Release so backups cover them (ADR-022).
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp','application/pdf')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  original_name TEXT,
  data BLOB NOT NULL,
  linked_table TEXT,
  linked_id TEXT,
  created_at TEXT NOT NULL, created_by TEXT REFERENCES users(id), deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);

-- ---------- Catalog and market ----------
CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  name_ar TEXT,
  origin_country TEXT,
  is_reference_competitor INTEGER NOT NULL DEFAULT 0 CHECK (is_reference_competitor IN (0,1)),
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX brands_seq ON brands(server_seq);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  brand_id TEXT REFERENCES brands(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  name_ar TEXT,
  sku TEXT,
  category TEXT NOT NULL DEFAULT 'engine_oil' CHECK (category IN ('engine_oil','gear_oil','hydraulic_oil','grease','coolant','brake_fluid','filter','battery','part','other')),
  viscosity TEXT,
  spec TEXT,
  pack_size TEXT,
  unit TEXT,
  units_per_carton INTEGER CHECK (units_per_carton IS NULL OR units_per_carton > 0),
  barcode TEXT,
  hs_code TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX products_seq ON products(server_seq);
CREATE INDEX products_brand ON products(brand_id);

CREATE TABLE market_prices (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES products(id),
  item_text TEXT,
  market TEXT NOT NULL CHECK (market IN ('beirut','bekaa','lebanon_other','damascus_area','syria_other')),
  price_level TEXT NOT NULL CHECK (price_level IN ('distributor','wholesale','retail','garage')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency IN ('USD','SYP','SYP_OLD','LBP')),
  unit TEXT NOT NULL CHECK (length(unit) BETWEEN 1 AND 40),
  outlet_party_id TEXT REFERENCES parties(id),
  outlet_text TEXT,
  photo_doc_id TEXT,
  lat REAL, lng REAL,
  confidence TEXT NOT NULL DEFAULT 'medium' CHECK (confidence IN ('low','medium','high')),
  observed_on TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('SOURCED','QUOTED','ASSUMPTION','ILLUSTRATIVE')),
  source_url TEXT, source_date TEXT, source_who TEXT, source_note TEXT,
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  CHECK (product_id IS NOT NULL OR length(trim(coalesce(item_text,''))) > 0),
  CHECK (source_type <> 'SOURCED' OR (length(coalesce(source_url,'')) > 0 AND length(coalesce(source_date,'')) > 0)),
  CHECK (source_type <> 'QUOTED' OR (length(coalesce(source_who,'')) > 0 AND length(coalesce(source_date,'')) > 0)),
  CHECK (source_type <> 'ASSUMPTION' OR (length(coalesce(source_who,'')) > 0 AND length(coalesce(source_note,'')) > 0))
);
CREATE INDEX market_prices_seq ON market_prices(server_seq);
CREATE INDEX market_prices_product ON market_prices(product_id, market, observed_on);

CREATE TABLE exchange_rates (
  id TEXT PRIMARY KEY,
  rate_date TEXT NOT NULL,
  base TEXT NOT NULL DEFAULT 'USD' CHECK (base = 'USD'),
  quote TEXT NOT NULL CHECK (quote IN ('SYP','SYP_OLD','LBP')),
  rate_type TEXT NOT NULL CHECK (rate_type IN ('official_cbs','parallel','remittance','lebanese_market','our_transaction')),
  buy TEXT,
  sell TEXT,
  rate TEXT NOT NULL,                 -- server computed: mid of buy and sell, or the one given
  source_type TEXT NOT NULL CHECK (source_type IN ('SOURCED','QUOTED','ASSUMPTION','ILLUSTRATIVE')),
  source_url TEXT, source_date TEXT, source_who TEXT, source_note TEXT,
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  CHECK (buy IS NOT NULL OR sell IS NOT NULL),
  CHECK (source_type <> 'SOURCED' OR (length(coalesce(source_url,'')) > 0 AND length(coalesce(source_date,'')) > 0)),
  CHECK (source_type <> 'QUOTED' OR (length(coalesce(source_who,'')) > 0 AND length(coalesce(source_date,'')) > 0)),
  CHECK (source_type <> 'ASSUMPTION' OR (length(coalesce(source_who,'')) > 0 AND length(coalesce(source_note,'')) > 0))
);
CREATE INDEX exchange_rates_seq ON exchange_rates(server_seq);
CREATE INDEX exchange_rates_pair ON exchange_rates(quote, rate_type, rate_date);

-- ---------- Ledger ----------
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','cogs','expense')),
  parent_id TEXT REFERENCES accounts(id),
  is_header INTEGER NOT NULL DEFAULT 0 CHECK (is_header IN (0,1)),   -- groups only, no postings
  is_control INTEGER NOT NULL DEFAULT 0 CHECK (is_control IN (0,1)),
  system_key TEXT UNIQUE,                                             -- accounts the engine looks up
  partner_user_id TEXT REFERENCES users(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT
);

CREATE TABLE fiscal_periods (
  id TEXT PRIMARY KEY CHECK (id GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','locked')),
  closed_at TEXT, closed_by TEXT,
  locked_at TEXT, locked_by TEXT
);
-- A locked period is final.
CREATE TRIGGER fiscal_periods_locked_final BEFORE UPDATE ON fiscal_periods
WHEN OLD.status = 'locked'
BEGIN SELECT RAISE(ABORT, 'period is locked'); END;

CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  entry_no INTEGER NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  period_id TEXT NOT NULL REFERENCES fiscal_periods(id),
  memo TEXT NOT NULL CHECK (length(trim(memo)) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('expense','transfer_send','transfer_receive','transfer_cancel','partner_contribution','partner_draw','manual','reversal','opening')),
  source_table TEXT,
  source_id TEXT,
  reverses_entry_id TEXT UNIQUE REFERENCES journal_entries(id),
  attachment_doc_id TEXT REFERENCES documents(id),
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  posted_at TEXT NOT NULL,
  posted_by TEXT REFERENCES users(id),
  CHECK (substr(entry_date, 1, 7) = period_id)
);
CREATE INDEX journal_entries_date ON journal_entries(entry_date);
CREATE INDEX journal_entries_source ON journal_entries(source_table, source_id);
CREATE TRIGGER journal_entries_no_update BEFORE UPDATE ON journal_entries
BEGIN SELECT RAISE(ABORT, 'posted journal entries are never changed; post a reversal'); END;
CREATE TRIGGER journal_entries_no_delete BEFORE DELETE ON journal_entries
BEGIN SELECT RAISE(ABORT, 'posted journal entries are never deleted; post a reversal'); END;
CREATE TRIGGER journal_entries_period_locked BEFORE INSERT ON journal_entries
WHEN (SELECT status FROM fiscal_periods WHERE id = NEW.period_id) = 'locked'
BEGIN SELECT RAISE(ABORT, 'period is locked'); END;

CREATE TABLE journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  line_no INTEGER NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  side TEXT NOT NULL CHECK (side IN ('debit','credit')),
  currency TEXT NOT NULL CHECK (currency IN ('USD','SYP','SYP_OLD','LBP')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  rate TEXT NOT NULL,
  rate_type TEXT,
  rate_date TEXT,
  rate_id TEXT REFERENCES exchange_rates(id),
  usd_minor INTEGER NOT NULL CHECK (usd_minor >= 0),
  party_id TEXT REFERENCES parties(id),
  memo TEXT,
  UNIQUE (entry_id, line_no),
  -- USD lines carry no rate; any other line with an amount must point at a stored rate row (invariant 8).
  CHECK ((currency = 'USD' AND rate = '1' AND rate_id IS NULL AND amount_minor = usd_minor)
      OR (currency <> 'USD' AND (rate_id IS NOT NULL OR amount_minor = 0)))
);
CREATE INDEX journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX journal_lines_account ON journal_lines(account_id);
CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'posted journal lines are never changed'); END;
CREATE TRIGGER journal_lines_no_delete BEFORE DELETE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'posted journal lines are never deleted'); END;
CREATE TRIGGER journal_lines_no_header BEFORE INSERT ON journal_lines
WHEN (SELECT is_header FROM accounts WHERE id = NEW.account_id) = 1
BEGIN SELECT RAISE(ABORT, 'cannot post to a header account'); END;

-- ---------- Cash, expenses, transfers, partners ----------
CREATE TABLE cash_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  name_ar TEXT,
  method TEXT NOT NULL CHECK (method IN ('cash_usd','cash_syp','cash_lbp','sham_cash','bank','card','hawala_exchange','other')),
  currency TEXT NOT NULL CHECK (currency IN ('USD','SYP','SYP_OLD','LBP')),
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  holder_user_id TEXT REFERENCES users(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX cash_accounts_seq ON cash_accounts(server_seq);

CREATE TABLE expense_categories (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX expense_categories_seq ON expense_categories(server_seq);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  expense_date TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES expense_categories(id),
  cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency IN ('USD','SYP','SYP_OLD','LBP')),
  rate_id TEXT REFERENCES exchange_rates(id),
  payee_party_id TEXT REFERENCES parties(id),
  payee_text TEXT,
  receipt_doc_id TEXT,
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 500),
  journal_entry_id TEXT REFERENCES journal_entries(id),   -- server set: the current posting
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  CHECK (currency = 'USD' OR rate_id IS NOT NULL)
);
CREATE INDEX expenses_seq ON expenses(server_seq);
CREATE INDEX expenses_date ON expenses(expense_date);

-- Money moved between our own cash accounts (hand carry, hawala, exchange office), tracked until received.
CREATE TABLE transfers (
  id TEXT PRIMARY KEY,
  from_cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
  to_cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  send_rate_id TEXT REFERENCES exchange_rates(id),
  sent_on TEXT NOT NULL,
  received_amount_minor INTEGER CHECK (received_amount_minor IS NULL OR received_amount_minor > 0),
  received_currency TEXT,
  receive_rate_id TEXT REFERENCES exchange_rates(id),
  received_on TEXT,
  status TEXT NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','received','cancelled')),
  via TEXT,
  note TEXT,
  send_entry_id TEXT REFERENCES journal_entries(id),
  receive_entry_id TEXT REFERENCES journal_entries(id),
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  CHECK (from_cash_account_id <> to_cash_account_id)
);

CREATE TABLE partner_equity_txns (
  id TEXT PRIMARY KEY,
  partner_user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('contribution','draw')),
  txn_date TEXT NOT NULL,
  cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  rate_id TEXT REFERENCES exchange_rates(id),
  note TEXT,
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  reversed_entry_id TEXT REFERENCES journal_entries(id),
  created_at TEXT NOT NULL, created_by TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);

-- One row. Red badge until status is 'signed' (brief 8.13).
CREATE TABLE partnership_agreement (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  status TEXT NOT NULL DEFAULT 'none' CHECK (status IN ('none','draft','lawyer_review','signed')),
  signed_on TEXT,
  document_id TEXT REFERENCES documents(id),
  lawyer TEXT,
  capital_terms TEXT, profit_split TEXT, roles TEXT, decision_rights TEXT, dispute_resolution TEXT, exit_terms TEXT,
  updated_at TEXT NOT NULL, updated_by TEXT,
  CHECK (status <> 'signed' OR signed_on IS NOT NULL)
);
INSERT INTO partnership_agreement (id, status, updated_at) VALUES (1, 'none', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
