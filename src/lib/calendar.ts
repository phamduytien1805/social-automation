/** Pure calendar helpers (no Date-in-local-zone surprises: all day maths is on UTC-based calendar dates). */

export interface MonthRef { year: number; month: number } // month 1-12
export interface GridDay { key: string; year: number; month: number; day: number; inMonth: boolean }

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKeyOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export const monthParam = ({ year, month }: MonthRef) => `${year}-${pad(month)}`;

/** Parses ?month=YYYY-MM; anything invalid falls back to `fallback`. */
export function parseMonth(value: string | undefined | null, fallback: MonthRef): MonthRef {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value ?? "");
  return m ? { year: Number(m[1]), month: Number(m[2]) } : fallback;
}

export function shiftMonth({ year, month }: MonthRef, delta: number): MonthRef {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

/** Weeks (Monday first) covering the month, padded with days of adjacent months. Always whole weeks. */
export function buildMonthGrid({ year, month }: MonthRef): GridDay[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Mon=0
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const total = Math.ceil((lead + daysInMonth) / 7) * 7;
  const weeks: GridDay[][] = [];
  for (let i = 0; i < total; i++) {
    const d = new Date(Date.UTC(year, month - 1, 1 - lead + i));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    (weeks[Math.floor(i / 7)] ??= []).push({ key: dayKeyOf(y, m, day), year: y, month: m, day, inMonth: y === year && m === month });
  }
  return weeks;
}

/** UTC query window for a month grid, widened by one day each side so any time zone's local month is covered. */
export function monthQueryRange({ year, month }: MonthRef): { from: string; to: string } {
  return {
    from: new Date(Date.UTC(year, month - 1, 1) - 86_400_000).toISOString(),
    to: new Date(Date.UTC(year, month, 1) + 86_400_000).toISOString(),
  };
}

/** Calendar day (YYYY-MM-DD) of an instant in an IANA time zone. Invalid zone falls back to UTC. */
export function dayKeyInZone(iso: string, timeZone: string): string {
  const date = new Date(iso);
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Groups entries by local day and sorts each day chronologically. */
export function bucketByDay<T extends { at: string }>(entries: T[], timeZone: string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const e of entries) {
    const k = dayKeyInZone(e.at, timeZone);
    const list = out.get(k);
    if (list) list.push(e); else out.set(k, [e]);
  }
  for (const list of out.values()) list.sort((a, b) => a.at.localeCompare(b.at));
  return out;
}

/* ---- week / day views (?view=week|day&date=YYYY-MM-DD) ---- */

export type CalendarViewKind = "month" | "week" | "day";
export const parseView = (v: string | undefined | null): CalendarViewKind => (v === "week" || v === "day" ? v : "month");

/** ?date=YYYY-MM-DD as a real calendar date, else the fallback. */
export function parseDay(value: string | undefined | null, fallback: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!m) return fallback;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? (value as string) : fallback;
}

const keyOfDate = (d: Date) => dayKeyOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
const dateOfKey = (k: string) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export function shiftDay(key: string, delta: number): string {
  const d = dateOfKey(key);
  d.setUTCDate(d.getUTCDate() + delta);
  return keyOfDate(d);
}

/** Monday of the week containing `key`. */
export function weekStart(key: string): string {
  return shiftDay(key, -((dateOfKey(key).getUTCDay() + 6) % 7));
}

/** The 7 day keys (Monday first) of the week containing `key`. */
export function weekDays(key: string): string[] {
  const s = weekStart(key);
  return Array.from({ length: 7 }, (_, i) => shiftDay(s, i));
}

/** UTC query window for a span of days, widened by one day each side so any time zone's local days are covered. */
export function daysQueryRange(firstKey: string, lastKey: string): { from: string; to: string } {
  return { from: new Date(dateOfKey(firstKey).getTime() - 86_400_000).toISOString(), to: new Date(dateOfKey(lastKey).getTime() + 2 * 86_400_000).toISOString() };
}
