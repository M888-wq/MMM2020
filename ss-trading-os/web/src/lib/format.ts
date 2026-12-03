export interface FormatPrefs {
  language: "ar" | "en";
  digits: "latn" | "arab";
  timeZone: string;
}

function locale(p: FormatPrefs): string {
  // Arabic UI uses Syrian Arabic conventions; digits follow the user's choice, not the locale default.
  return p.language === "ar" ? `ar-SY-u-nu-${p.digits}` : `en-US-u-nu-${p.digits}`;
}

export function formatNumber(n: number, p: FormatPrefs, opts: Intl.NumberFormatOptions = {}): string {
  return new Intl.NumberFormat(locale(p), opts).format(n);
}

/** Money is always shown with its currency code (SPEC 6.1), from integer minor units. */
export function formatMoney(minor: number, currency: string, minorDigits: number, p: FormatPrefs): string {
  const value = minor / 10 ** minorDigits;
  const n = formatNumber(value, p, { minimumFractionDigits: minorDigits, maximumFractionDigits: minorDigits, useGrouping: true });
  return `${n} ${currency}`;
}

export function formatDateTime(iso: string, p: FormatPrefs, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }): string {
  return new Intl.DateTimeFormat(locale(p), { ...opts, timeZone: p.timeZone, calendar: "gregory" }).format(new Date(iso));
}

export function formatDate(isoDate: string, p: FormatPrefs): string {
  // A plain date (YYYY-MM-DD) has no time zone; format it as UTC so it never shifts by a day.
  return new Intl.DateTimeFormat(locale(p), { dateStyle: "medium", timeZone: "UTC", calendar: "gregory" }).format(new Date(`${isoDate}T00:00:00Z`));
}

export function formatBytes(bytes: number, p: FormatPrefs): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${formatNumber(v, p, { maximumFractionDigits: 1 })} ${units[i]}`;
}
