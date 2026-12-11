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
