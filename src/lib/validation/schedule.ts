/** Pure scheduling helpers (no I/O): the browser picks a LOCAL date+time, the server stores UTC. */

export const MIN_LEAD_MINUTES = 2;
export const MAX_LEAD_DAYS = 60;
/** The server accepts a little less than the UI minimum so a user who picked "now + 2 min" is not rejected by a few seconds of latency. */
const SERVER_SLACK_MS = 30_000;

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** `<input type="datetime-local">` value (browser local time, "YYYY-MM-DDTHH:mm") -> UTC ISO string, or null if invalid. */
export function localInputToIso(value: string): string | null {
  const m = LOCAL_INPUT.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const date = new Date(y, mo - 1, d, h, mi, 0, 0); // local-time constructor
  // Reject overflowed dates such as 2026-02-31 (the constructor silently rolls them over).
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || date.getHours() !== h || date.getMinutes() !== mi) return null;
  return date.toISOString();
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Date -> value for `<input type="datetime-local">` in the runtime's local time zone. */
export function toLocalInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Earliest / latest value the picker allows (local), for the `min` / `max` attributes. */
export function scheduleBounds(now: Date = new Date()): { min: string; max: string } {
  return {
    min: toLocalInput(new Date(now.getTime() + MIN_LEAD_MINUTES * 60_000)),
    max: toLocalInput(new Date(now.getTime() + MAX_LEAD_DAYS * 86_400_000)),
  };
}

/**
 * Validate a chosen instant. `strict` = UI rules (>= 2 minutes ahead); the server passes strict=false and gets 30 s of slack
 * on the minimum. Returns an error message, or null when acceptable.
 */
export function validateScheduleTime(due: Date, now: Date = new Date(), strict = true): string | null {
  if (Number.isNaN(due.getTime())) return "Pick a valid date and time.";
  const lead = due.getTime() - now.getTime();
  const min = MIN_LEAD_MINUTES * 60_000 - (strict ? 0 : SERVER_SLACK_MS);
  if (lead < min) return `Pick a time at least ${MIN_LEAD_MINUTES} minutes from now.`;
  if (lead > MAX_LEAD_DAYS * 86_400_000) return `You can schedule at most ${MAX_LEAD_DAYS} days ahead.`;
  return null;
}

/** Parse the UTC ISO string the composer submits. Returns the Date or an error message. */
export function parseScheduledAt(raw: string, now: Date = new Date()): { date: Date } | { error: string } {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(raw)) return { error: "Pick a valid date and time." };
  const date = new Date(raw);
  const error = validateScheduleTime(date, now, false);
  return error ? { error } : { date };
}

/** IANA zone name sent with the schedule (informational only; null when it looks wrong). */
export function cleanTimezone(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  return /^[A-Za-z0-9_+\-/]{1,64}$/.test(v) ? v : null;
}
