import { useApp, useLive } from "../state/app.js";
import type { BrandRecord, CashAccountRecord, ExchangeRateRecord, ExpenseCategoryRecord, ExpenseRecord, MarketPriceRecord, ProductRecord } from "../../../shared/sync.js";
import { DEFAULT_STALE_DAYS, daysBetween, type Currency } from "../../../shared/money.js";
import { formatMoney, formatNumber, type FormatPrefs } from "./format.js";
import { today } from "./data.js";

export const useRates = () => {
  const { localDb } = useApp();
  return useLive(() => localDb.exchange_rates.toArray(), [], [] as ExchangeRateRecord[]);
};
export const useCashAccounts = () => {
  const { localDb } = useApp();
  return useLive(() => localDb.cash_accounts.toArray(), [], [] as CashAccountRecord[]);
};
export const useCategories = () => {
  const { localDb } = useApp();
  return useLive(() => localDb.expense_categories.toArray(), [], [] as ExpenseCategoryRecord[]);
};
export const useBrands = () => {
  const { localDb } = useApp();
  return useLive(() => localDb.brands.toArray(), [], [] as BrandRecord[]);
};
export const useProducts = () => {
  const { localDb } = useApp();
  return useLive(() => localDb.products.toArray(), [], [] as ProductRecord[]);
};
export const useMarketPrices = () => {
  const { localDb } = useApp();
  return useLive(() => localDb.market_prices.toArray(), [], [] as MarketPriceRecord[]);
};
export const useExpenses = () => {
  const { localDb } = useApp();
  return useLive(() => localDb.expenses.orderBy("expense_date").reverse().limit(200).toArray(), [], [] as ExpenseRecord[]);
};

/** Staleness window in days (server setting, cached on the device). */
export function useStaleDays(): number {
  const { localDb } = useApp();
  return useLive(async () => (await localDb.getMeta<number>("staleDays")) ?? DEFAULT_STALE_DAYS, [], DEFAULT_STALE_DAYS);
}

export const isStale = (date: string, staleDays: number) => daysBetween(date, today()) > staleDays;

/** Rates usable in the books (not ILLUSTRATIVE, not demo) for a currency, newest first. */
export function usableRates(rates: ExchangeRateRecord[], currency: string): ExchangeRateRecord[] {
  return rates
    .filter((r) => r.quote === currency && r.source_type !== "ILLUSTRATIVE" && !r.is_demo && !r.deleted_at)
    .sort((a, b) => b.rate_date.localeCompare(a.rate_date) || b.created_at.localeCompare(a.created_at));
}

export const money = (minor: number, currency: Currency | string, p: FormatPrefs) => formatMoney(minor, currency, 2, p);
export const usd = (minor: number, p: FormatPrefs) => formatMoney(minor, "USD", 2, p);
export const rateText = (rate: string, p: FormatPrefs) => formatNumber(Number(rate), p, { maximumFractionDigits: 8 });

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}
