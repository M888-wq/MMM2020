import { useTranslation } from "react-i18next";
import { useApp } from "../state/app.js";
import { formatDateTime } from "../lib/format.js";
import { Icon } from "./Icon.js";

/** Always visible sync state (SPEC 6.1): synced, syncing, offline with N pending, error. Tapping syncs now. */
export function SyncIndicator() {
  const { t } = useTranslation();
  const { syncStatus: s, sync, offline, refresh, prefs } = useApp();
  const state = offline ? "offline" : s.state;
  let label: string;
  let cls: string;
  if (state === "offline") {
    label = s.pending > 0 ? t("sync.offlinePending", { count: s.pending }) : t("sync.offline");
    cls = "badge-warn";
  } else if (state === "error" || s.failed > 0) {
    label = s.failed > 0 ? t("sync.failed", { count: s.failed }) : t("sync.error");
    cls = "badge-danger";
  } else if (state === "syncing") {
    label = t("sync.syncing");
    cls = "badge-info";
  } else if (s.pending > 0) {
    label = t("sync.pending", { count: s.pending });
    cls = "badge-warn";
  } else {
    label = t("sync.synced");
    cls = "badge-ok";
  }
  const title = s.lastSyncAt ? t("sync.lastSync", { when: formatDateTime(s.lastSyncAt, prefs) }) : t("sync.syncNow");
  return (
    <button
      type="button"
      className="sync-pill"
      data-testid="sync-indicator"
      data-state={state}
      data-pending={s.pending}
      title={title}
      aria-label={`${label}. ${title}`}
      onClick={() => (offline ? void refresh() : void sync.sync())}
    >
      {state === "offline" ? <span className={cls}><Icon name="cloudOff" /></span> : <span className={`dot ${cls}`} aria-hidden />}
      <span>{label}</span>
    </button>
  );
}
