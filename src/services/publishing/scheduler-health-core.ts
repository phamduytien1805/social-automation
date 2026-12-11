/** Pure scheduler-health evaluation (no env, no server-only) so it can be unit tested. */
export const HEARTBEAT_DISPATCHER = "dispatcher";
/** pg_cron fires every minute; 5 minutes without a successful cycle means something is broken. */
export const SCHEDULER_STALE_AFTER_MS = 5 * 60_000;

export interface HeartbeatRow {
  last_ok_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
}

export interface SchedulerHealth {
  /** ISO time of the last successful dispatch cycle, null when none was ever recorded. */
  lastOkAt: string | null;
  /** True when lastOkAt is null or older than 5 minutes. */
  stale: boolean;
  /** Most recent error message, only when it is newer than the last OK cycle. */
  lastError: string | null;
  lastErrorAt: string | null;
}

export function evaluateSchedulerHealth(row: HeartbeatRow | null | undefined, now: Date): SchedulerHealth {
  const lastOkAt = row?.last_ok_at ?? null;
  const okMs = lastOkAt ? new Date(lastOkAt).getTime() : NaN;
  const stale = !Number.isFinite(okMs) || now.getTime() - okMs > SCHEDULER_STALE_AFTER_MS;
  const errMs = row?.last_error_at ? new Date(row.last_error_at).getTime() : NaN;
  const errorIsCurrent = !!row?.last_error && Number.isFinite(errMs) && (!Number.isFinite(okMs) || errMs > okMs);
  return { lastOkAt, stale, lastError: errorIsCurrent ? (row?.last_error ?? null) : null, lastErrorAt: errorIsCurrent ? (row?.last_error_at ?? null) : null };
}
