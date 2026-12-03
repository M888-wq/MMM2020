import type { TFunction } from "i18next";

const KNOWN = new Set([
  "snapshot_missing",
  "snapshot_failed",
  "snapshot_stale",
  "archive_not_configured",
  "archive_failed",
  "archive_stale",
  "recovery_codes_low",
  "twofa_failures",
  "sdn_missing",
  "sdn_stale",
  "sdn_fetch_failed",
  "parties_unscreened",
  "screenings_review",
  "agreement_unsigned",
  "rate_missing",
  "rate_stale",
]);

/** Server alerts carry a code; the client shows them in the user's language. Unknown codes fall back to the server text. */
export function alertText(t: TFunction, a: { code: string; message: string; params?: Record<string, string> }): string {
  return KNOWN.has(a.code) ? t(`alerts.${a.code}`, a.params ?? {}) : a.message;
}
