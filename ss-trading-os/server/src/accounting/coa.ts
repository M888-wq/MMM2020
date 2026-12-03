/**
 * Chart of accounts (brief 8.12) and expense categories. Structure only: no balances, prices or rates.
 * Editable later; the engine finds the accounts it needs by `system_key`, never by code.
 */
import type { DB } from "../db/connection.js";
import { newId } from "../lib/ids.js";
import { nowIso } from "../lib/time.js";
import { nextSeq } from "../sync/service.js";

type AccountType = "asset" | "liability" | "equity" | "revenue" | "cogs" | "expense";
interface Seed {
  code: string;
  en: string;
  ar: string;
  type: AccountType;
  parent?: string;
  header?: boolean;
  control?: boolean;
  key?: string;
}

export const CHART: Seed[] = [
  { code: "1000", en: "Assets", ar: "الأصول", type: "asset", header: true },
  { code: "1100", en: "Cash and wallets", ar: "النقد والمحافظ", type: "asset", parent: "1000", header: true, key: "cash_header" },
  { code: "1190", en: "Money in transit", ar: "أموال قيد التحويل", type: "asset", parent: "1000", key: "money_in_transit" },
  { code: "1200", en: "Accounts receivable", ar: "ذمم العملاء", type: "asset", parent: "1000", control: true, key: "receivables" },
  { code: "1300", en: "Inventory", ar: "المخزون", type: "asset", parent: "1000", control: true, key: "inventory" },
  { code: "1400", en: "Prepaid expenses", ar: "مصاريف مدفوعة مقدما", type: "asset", parent: "1000" },
  { code: "1500", en: "VAT receivable (only if recoverable)", ar: "ضريبة قيمة مضافة مستردة (إن وجدت)", type: "asset", parent: "1000", key: "vat_receivable" },
  { code: "1900", en: "Currency exchange clearing", ar: "حساب وسيط لتبديل العملات", type: "asset", parent: "1000", key: "fx_clearing" },
  { code: "2000", en: "Liabilities", ar: "الالتزامات", type: "liability", header: true },
  { code: "2100", en: "Accounts payable", ar: "ذمم الموردين", type: "liability", parent: "2000", control: true, key: "payables" },
  { code: "2200", en: "Accrued expenses", ar: "مصاريف مستحقة", type: "liability", parent: "2000" },
  { code: "2300", en: "Customer deposits", ar: "دفعات مقدمة من العملاء", type: "liability", parent: "2000" },
  { code: "3000", en: "Equity", ar: "حقوق الملكية", type: "equity", header: true },
  { code: "3100", en: "Partner capital", ar: "رأس مال الشركاء", type: "equity", parent: "3000", header: true, key: "partner_capital_header" },
  { code: "3200", en: "Partner draws", ar: "مسحوبات الشركاء", type: "equity", parent: "3000", header: true, key: "partner_draws_header" },
  { code: "3900", en: "Retained earnings", ar: "أرباح محتجزة", type: "equity", parent: "3000", key: "retained_earnings" },
  { code: "4000", en: "Revenue", ar: "الإيرادات", type: "revenue", header: true },
  { code: "4100", en: "Sales: engine oil", ar: "مبيعات: زيوت محركات", type: "revenue", parent: "4000" },
  { code: "4200", en: "Sales: other lubricants and fluids", ar: "مبيعات: زيوت وسوائل أخرى", type: "revenue", parent: "4000" },
  { code: "4300", en: "Sales: car parts", ar: "مبيعات: قطع سيارات", type: "revenue", parent: "4000" },
  { code: "4900", en: "Other income", ar: "إيرادات أخرى", type: "revenue", parent: "4000" },
  { code: "5000", en: "Cost of goods sold", ar: "تكلفة البضاعة المباعة", type: "cogs", header: true },
  { code: "5100", en: "Cost of goods sold", ar: "تكلفة البضاعة المباعة", type: "cogs", parent: "5000", key: "cogs" },
  { code: "6000", en: "Operating expenses", ar: "المصاريف التشغيلية", type: "expense", header: true },
  { code: "6100", en: "Transport", ar: "نقل", type: "expense", parent: "6000" },
  { code: "6110", en: "Border and crossing fees", ar: "رسوم الحدود والعبور", type: "expense", parent: "6000" },
  { code: "6120", en: "Customs duties and clearance", ar: "رسوم جمركية وتخليص", type: "expense", parent: "6000" },
  { code: "6130", en: "Storage", ar: "تخزين", type: "expense", parent: "6000" },
  { code: "6200", en: "Phone and internet", ar: "هاتف وإنترنت", type: "expense", parent: "6000" },
  { code: "6210", en: "Travel", ar: "سفر وتنقلات", type: "expense", parent: "6000" },
  { code: "6220", en: "Samples", ar: "عينات", type: "expense", parent: "6000" },
  { code: "6230", en: "Marketing", ar: "تسويق", type: "expense", parent: "6000" },
  { code: "6300", en: "Professional fees (legal, customs broker, CPA)", ar: "أتعاب مهنية (محامي، مخلص جمركي، محاسب)", type: "expense", parent: "6000" },
  { code: "6310", en: "Bank, exchange and transfer fees", ar: "رسوم مصرفية وتحويل وصرافة", type: "expense", parent: "6000", key: "transfer_fees" },
  { code: "6400", en: "FX gains and losses", ar: "أرباح وخسائر فروقات العملة", type: "expense", parent: "6000", key: "fx_gain_loss" },
  { code: "6500", en: "Losses and shrinkage", ar: "خسائر وتلف", type: "expense", parent: "6000" },
  { code: "6600", en: "Office and supplies", ar: "مكتب ولوازم", type: "expense", parent: "6000" },
  { code: "6900", en: "Other expenses", ar: "مصاريف أخرى", type: "expense", parent: "6000" },
];

/**
 * Expense categories shown when logging an expense. There is no category for bribes, facilitation or
 * "arrangements" payments, and a test keeps it that way (SPEC R8).
 */
export const EXPENSE_CATEGORIES: { key: string; code: string }[] = [
  { key: "transport", code: "6100" },
  { key: "border_fees", code: "6110" },
  { key: "customs", code: "6120" },
  { key: "storage", code: "6130" },
  { key: "phone_internet", code: "6200" },
  { key: "travel", code: "6210" },
  { key: "samples", code: "6220" },
  { key: "marketing", code: "6230" },
  { key: "professional_fees", code: "6300" },
  { key: "bank_transfer_fees", code: "6310" },
  { key: "losses", code: "6500" },
  { key: "office", code: "6600" },
  { key: "other", code: "6900" },
];

/** Creates the chart and the categories once. Safe to call on every start. */
export function ensureChart(db: DB): void {
  const has = db.prepare("SELECT COUNT(*) AS n FROM accounts").get() as { n: number };
  const t = nowIso();
  if (has.n === 0) {
    const ids = new Map<string, string>();
    const ins = db.prepare(
      "INSERT INTO accounts (id, code, name_en, name_ar, type, parent_id, is_header, is_control, system_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    );
    db.transaction(() => {
      for (const a of CHART) {
        const id = newId();
        ids.set(a.code, id);
        ins.run(id, a.code, a.en, a.ar, a.type, a.parent ? ids.get(a.parent)! : null, a.header ? 1 : 0, a.control ? 1 : 0, a.key ?? null, t, t);
      }
    })();
  }
  const cats = db.prepare("SELECT COUNT(*) AS n FROM expense_categories").get() as { n: number };
  if (cats.n === 0) {
    db.transaction(() => {
      for (const c of EXPENSE_CATEGORIES) {
        const acc = db.prepare("SELECT id, name_en, name_ar FROM accounts WHERE code = ?").get(c.code) as { id: string; name_en: string; name_ar: string };
        db.prepare("INSERT INTO expense_categories (id, key, name_en, name_ar, account_id, server_seq, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)").run(
          newId(),
          c.key,
          acc.name_en,
          acc.name_ar,
          acc.id,
          nextSeq(db),
          t,
          t,
        );
      }
    })();
  }
}

export function accountByKey(db: DB, key: string): { id: string; code: string } {
  const a = db.prepare("SELECT id, code FROM accounts WHERE system_key = ?").get(key) as { id: string; code: string } | undefined;
  if (!a) throw new Error(`Chart of accounts is missing the ${key} account.`);
  return a;
}

/** Next free code under a header, in steps of 1 (1101, 1102, ...). */
export function nextChildCode(db: DB, headerCode: string, start: number): string {
  const header = db.prepare("SELECT id FROM accounts WHERE code = ?").get(headerCode) as { id: string };
  const rows = db.prepare("SELECT code FROM accounts WHERE parent_id = ?").all(header.id) as { code: string }[];
  const used = new Set(rows.map((r) => Number(r.code)));
  let n = start;
  while (used.has(n)) n++;
  return String(n);
}
