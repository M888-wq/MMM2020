-- 0002_crm_compliance: parties (CRM), contacts, interactions, visits, comments, WhatsApp templates,
-- OFAC SDN list and screenings, registrations, advisor confirmations, research leads.
-- Synced tables (version, server_seq) can be read and written offline by the app.

CREATE TABLE parties (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL CHECK (length(legal_name) BETWEEN 1 AND 300),
  trade_name TEXT,
  name_ar TEXT,
  types TEXT NOT NULL DEFAULT '[]',            -- JSON array: supplier, customer, prospect, carrier, ...
  advisor_kind TEXT CHECK (advisor_kind IN ('lawyer','customs_broker','sanctions_attorney','cpa','other')),
  country TEXT,
  city TEXT,
  area TEXT,
  lat REAL,
  lng REAL,
  phones TEXT NOT NULL DEFAULT '[]',           -- JSON array of strings, international format preferred
  whatsapp TEXT,
  email TEXT,
  website TEXT,
  preferred_language TEXT CHECK (preferred_language IN ('ar','en')),
  preferred_channel TEXT CHECK (preferred_channel IN ('whatsapp','call','visit','email')),
  how_met TEXT,
  referred_by_party_id TEXT REFERENCES parties(id),
  owner_user_id TEXT REFERENCES users(id),
  tags TEXT NOT NULL DEFAULT '[]',
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','archived')),
  sales_stage TEXT CHECK (sales_stage IN ('lead','contacted','visited','sample_given','quote_sent','first_order','repeat_customer','lost')),
  supplier_stage TEXT CHECK (supplier_stage IN ('identified','contacted','price_list_received','authorization_verified','screened','approved','active','rejected')),
  lost_reason TEXT,
  notes TEXT,
  name_key TEXT NOT NULL DEFAULT '',            -- search key (server computed)
  phone_keys TEXT NOT NULL DEFAULT '[]',        -- digits only (server computed)
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX parties_seq ON parties(server_seq);
CREATE INDEX parties_name_key ON parties(name_key);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  name_ar TEXT,
  role TEXT,
  phones TEXT NOT NULL DEFAULT '[]',
  whatsapp TEXT,
  is_decision_maker INTEGER NOT NULL DEFAULT 0 CHECK (is_decision_maker IN (0,1)),
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX contacts_seq ON contacts(server_seq);
CREATE INDEX contacts_party ON contacts(party_id);

CREATE TABLE interactions (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id),
  contact_id TEXT REFERENCES contacts(id),
  channel TEXT NOT NULL CHECK (channel IN ('call','whatsapp','visit','email','meeting','note')),
  occurred_at TEXT NOT NULL,
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 4000),
  outcome TEXT,
  next_step TEXT,
  next_step_due TEXT,
  template_key TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX interactions_seq ON interactions(server_seq);
CREATE INDEX interactions_party ON interactions(party_id, occurred_at);

CREATE TABLE visits (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id),
  planned_for TEXT,                              -- YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','skipped')),
  checked_in_at TEXT,
  lat REAL,
  lng REAL,
  outcome TEXT CHECK (outcome IN ('interested','follow_up','sample_given','order','not_interested','not_available')),
  samples_given TEXT,
  notes TEXT,
  interaction_id TEXT REFERENCES interactions(id),
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX visits_seq ON visits(server_seq);
CREATE INDEX visits_day ON visits(planned_for, status);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  record_table TEXT NOT NULL,
  record_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  mentions TEXT NOT NULL DEFAULT '[]',           -- JSON array of user ids
  is_handoff INTEGER NOT NULL DEFAULT 0 CHECK (is_handoff IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX comments_seq ON comments(server_seq);
CREATE INDEX comments_record ON comments(record_table, record_id);

CREATE TABLE comment_reads (
  comment_id TEXT NOT NULL REFERENCES comments(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  read_at TEXT NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

CREATE TABLE whatsapp_templates (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('ar','en')),
  purpose TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  UNIQUE (key, language)
);
CREATE INDEX whatsapp_templates_seq ON whatsapp_templates(server_seq);

CREATE TABLE sdn_imports (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,                          -- download URL or "file upload"
  publish_date TEXT,                             -- from the OFAC publication path when known
  file_hash TEXT NOT NULL,
  entries INTEGER NOT NULL,
  names INTEGER NOT NULL,
  imported_at TEXT NOT NULL,
  imported_by TEXT
);

CREATE TABLE sdn_names (
  import_id TEXT NOT NULL REFERENCES sdn_imports(id),
  ent_num INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,                            -- primary, aka, fka, nka
  sdn_type TEXT,
  programs TEXT,
  tokens TEXT NOT NULL                           -- space separated normalized tokens
);
CREATE INDEX sdn_names_import ON sdn_names(import_id);

CREATE TABLE screenings (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id),
  list_name TEXT NOT NULL DEFAULT 'OFAC SDN',
  import_id TEXT NOT NULL REFERENCES sdn_imports(id),
  query_used TEXT NOT NULL,                      -- JSON array of names checked
  result TEXT NOT NULL CHECK (result IN ('no_match','possible_match','confirmed_match')),
  candidates TEXT NOT NULL DEFAULT '[]',
  decision TEXT CHECK (decision IN ('cleared','confirmed')),
  decision_reason TEXT,
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  manual_check_done INTEGER NOT NULL DEFAULT 0 CHECK (manual_check_done IN (0,1)),
  evidence_note TEXT,
  screened_at TEXT NOT NULL,
  next_due TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  server_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  -- A possible match is never cleared without a written reason.
  CHECK (decision IS NULL OR (decision_reason IS NOT NULL AND length(trim(decision_reason)) >= 10))
);
CREATE INDEX screenings_seq ON screenings(server_seq);
CREATE INDEX screenings_party ON screenings(party_id, screened_at);

CREATE TABLE registrations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  authority TEXT,
  number TEXT,
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','submitted','active','expired','rejected')),
  issue_date TEXT,
  expiry_date TEXT,
  responsible_user_id TEXT REFERENCES users(id),
  advisor_party_id TEXT REFERENCES parties(id),
  advisor_must_confirm INTEGER NOT NULL DEFAULT 1 CHECK (advisor_must_confirm IN (0,1)),
  notes TEXT,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);

CREATE TABLE advisor_confirmations (
  id TEXT PRIMARY KEY,
  advisor_party_id TEXT NOT NULL REFERENCES parties(id),
  subject TEXT NOT NULL,
  statement TEXT NOT NULL,
  confirmed_on TEXT NOT NULL,
  linked_table TEXT,
  linked_id TEXT,
  evidence_note TEXT,
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);

CREATE TABLE research_leads (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  raw_json TEXT NOT NULL,
  name TEXT NOT NULL,
  lead_type TEXT,
  area TEXT,
  contact_channel TEXT,
  evidence_url TEXT,
  source_date TEXT,
  confidence TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','converted','rejected')),
  duplicate_of_party_id TEXT REFERENCES parties(id),
  converted_party_id TEXT REFERENCES parties(id),
  created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1))
);
CREATE INDEX research_leads_batch ON research_leads(batch_id);
