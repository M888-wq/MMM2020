import Dexie, { type Table } from "dexie";
import type {
  BrandRecord,
  CashAccountRecord,
  CommentRecord,
  ContactRecord,
  ExchangeRateRecord,
  ExpenseCategoryRecord,
  ExpenseRecord,
  InteractionRecord,
  MarketPriceRecord,
  PartyRecord,
  ProductRecord,
  ScreeningRecord,
  SyncEntity,
  SyncOp,
  TaskRecord,
  TemplateRecord,
  VisitRecord,
} from "../../../shared/sync.js";

/** A photo taken offline, waiting to be uploaded. Its id is already referenced by the record. */
export interface PendingFileRow {
  id: string;
  blob: Blob;
  name: string;
  linkedTable: string | null;
  linkedId: string | null;
  createdAt: string;
  attempts: number;
  lastError: string | null;
}

export interface OutboxRow extends SyncOp {
  seq?: number;
  attempts: number;
  lastError: string | null;
}

export interface FailedOpRow extends SyncOp {
  seq?: number;
  code: string;
  message: string;
  failedAt: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

/** Local offline store. One per browser profile; cleared when a different user signs in on the device. */
export class LocalDB extends Dexie {
  tasks!: Table<TaskRecord, string>;
  parties!: Table<PartyRecord, string>;
  contacts!: Table<ContactRecord, string>;
  interactions!: Table<InteractionRecord, string>;
  visits!: Table<VisitRecord, string>;
  comments!: Table<CommentRecord, string>;
  whatsapp_templates!: Table<TemplateRecord, string>;
  screenings!: Table<ScreeningRecord, string>;
  brands!: Table<BrandRecord, string>;
  products!: Table<ProductRecord, string>;
  market_prices!: Table<MarketPriceRecord, string>;
  exchange_rates!: Table<ExchangeRateRecord, string>;
  expenses!: Table<ExpenseRecord, string>;
  cash_accounts!: Table<CashAccountRecord, string>;
  expense_categories!: Table<ExpenseCategoryRecord, string>;
  pendingFiles!: Table<PendingFileRow, string>;
  outbox!: Table<OutboxRow, number>;
  failedOps!: Table<FailedOpRow, number>;
  meta!: Table<MetaRow, string>;

  constructor(name = "sstos") {
    super(name);
    this.version(1).stores({
      tasks: "id, server_seq, status, owner_user_id, due_date",
      outbox: "++seq, idempotencyKey, id",
      failedOps: "++seq, id",
      meta: "key",
    });
    this.version(2).stores({
      parties: "id, server_seq, name_key, sales_stage, supplier_stage, *types",
      contacts: "id, server_seq, party_id",
      interactions: "id, server_seq, party_id, occurred_at, next_step_due",
      visits: "id, server_seq, party_id, planned_for, status",
      comments: "id, server_seq, [record_table+record_id], created_at",
      whatsapp_templates: "id, server_seq, [key+language]",
      screenings: "id, server_seq, party_id, screened_at",
    });
    this.version(3).stores({
      brands: "id, server_seq",
      products: "id, server_seq, brand_id",
      market_prices: "id, server_seq, product_id, observed_on, market",
      exchange_rates: "id, server_seq, [quote+rate_type], rate_date",
      expenses: "id, server_seq, expense_date",
      cash_accounts: "id, server_seq",
      expense_categories: "id, server_seq, key",
      pendingFiles: "id",
    });
  }

  /** The Dexie table for a synced entity. */
  entityTable(entity: SyncEntity): Table<{ id: string; version: number }, string> {
    return this.table(entity) as unknown as Table<{ id: string; version: number }, string>;
  }

  businessTables(): Table[] {
    return [
      this.tasks,
      this.parties,
      this.contacts,
      this.interactions,
      this.visits,
      this.comments,
      this.whatsapp_templates,
      this.screenings,
      this.brands,
      this.products,
      this.market_prices,
      this.exchange_rates,
      this.expenses,
      this.cash_accounts,
      this.expense_categories,
      this.pendingFiles,
    ];
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.meta.get(key))?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.meta.put({ key, value });
  }

  /**
   * Wipes all business data and the device id, and marks the device as signed out so cached data can never
   * be shown offline again. Used on sign out, on a 401 (revoked or expired), and when another user signs in.
   * A new device id is created on the next start, so the next person can sign in on this device.
   */
  async clearBusinessData(opts: { pendingLogout?: boolean } = {}): Promise<void> {
    await this.transaction("rw", [...this.businessTables(), this.outbox, this.failedOps, this.meta], async () => {
      await Promise.all([...this.businessTables().map((t) => t.clear()), this.outbox.clear(), this.failedOps.clear(), this.meta.clear()]);
      await this.meta.put({ key: "signedOut", value: true });
      if (opts.pendingLogout) await this.meta.put({ key: "pendingLogout", value: true });
    });
  }
}
