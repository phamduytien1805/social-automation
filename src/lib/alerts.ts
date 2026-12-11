/**
 * Pure alert evaluation for the dashboard banner and sidebar badges (no env, no I/O).
 * `alerts_ack_at` (profiles) is the "Dismiss" time: an item is hidden when it became relevant at or before that time.
 */
export const ALERT_WINDOW_MS = 7 * 24 * 3600 * 1000;
export const TOKEN_EXPIRY_WARN_MS = 7 * 24 * 3600 * 1000;
/** Scheduler "stale" has no timestamp of its own when never OK: a dismissal then hides it for this long. */
export const SCHEDULER_ACK_TTL_MS = 6 * 3600 * 1000;

export interface AlertInput {
  now: Date;
  ackAt: string | null;
  /** failed/unknown targets updated within the last 7 days: their updated_at timestamps. */
  problemTargets: string[];
  /** accounts in needs_reconnect: their updated_at (when they were flagged). */
  reconnectAccounts: { id: string; name: string | null; platform: string; updatedAt: string }[];
  /** active Threads accounts with token_expires_at set. */
  threadsTokens: { id: string; name: string | null; expiresAt: string }[];
  scheduler: { stale: boolean; lastOkAt: string | null } | null;
}

export interface AlertItem {
  key: "failed_targets" | "reconnect" | "token_expiring" | "scheduler_stale";
  count: number;
  label: string;
  href: string;
}

export interface AlertSummary {
  items: AlertItem[];
  /** Sidebar badges. */
  postsBadge: number;
  accountsBadge: number;
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

export function evaluateAlerts(i: AlertInput): AlertSummary {
  const now = i.now.getTime();
  const ack = ms(i.ackAt);
  const acked = (becameRelevantAt: number) => Number.isFinite(ack) && ack >= becameRelevantAt;
  const items: AlertItem[] = [];

  const failed = i.problemTargets.filter((t) => {
    const at = ms(t);
    return Number.isFinite(at) && now - at <= ALERT_WINDOW_MS && !acked(at);
  }).length;
  if (failed > 0) {
    items.push({ key: "failed_targets", count: failed, label: failed === 1 ? "1 post failed or has an unknown outcome" : `${failed} posts failed or have an unknown outcome`, href: "/dashboard/posts" });
  }

  const reconnect = i.reconnectAccounts.filter((a) => !acked(ms(a.updatedAt)));
  if (reconnect.length > 0) {
    items.push({ key: "reconnect", count: reconnect.length, label: reconnect.length === 1 ? "1 account needs to be reconnected" : `${reconnect.length} accounts need to be reconnected`, href: "/dashboard/social-accounts" });
  }

  // A token "became relevant" 7 days before it expires.
  const expiring = i.threadsTokens.filter((t) => {
    const exp = ms(t.expiresAt);
    return Number.isFinite(exp) && exp - now <= TOKEN_EXPIRY_WARN_MS && !acked(exp - TOKEN_EXPIRY_WARN_MS);
  });
  if (expiring.length > 0) {
    items.push({ key: "token_expiring", count: expiring.length, label: expiring.length === 1 ? "1 Threads connection expires within 7 days" : `${expiring.length} Threads connections expire within 7 days`, href: "/dashboard/social-accounts" });
  }

  if (i.scheduler?.stale) {
    const okMs = ms(i.scheduler.lastOkAt);
    const hidden = Number.isFinite(okMs) ? acked(okMs + 5 * 60_000) : Number.isFinite(ack) && now - ack < SCHEDULER_ACK_TTL_MS;
    if (!hidden) items.push({ key: "scheduler_stale", count: 1, label: "The scheduler has not run recently, so scheduled posts may be late", href: "/dashboard/activity" });
  }

  const count = (k: AlertItem["key"]) => items.find((x) => x.key === k)?.count ?? 0;
  return { items, postsBadge: count("failed_targets"), accountsBadge: count("reconnect") + count("token_expiring") };
}
