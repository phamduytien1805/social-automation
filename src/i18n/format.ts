import { INTL_LOCALE, type Locale } from "./config";

const tag = (locale: string) => INTL_LOCALE[locale as Locale] ?? INTL_LOCALE.en;
const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** "December 2026" / "Tháng 12 năm 2026" (month is 1-12). */
export function monthYearLabel(locale: string, year: number, month: number): string {
  return upperFirst(new Intl.DateTimeFormat(tag(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1))));
}

/** Short weekday names, Monday first ("Mon" / "Th 2"). */
export function weekdayLabels(locale: string): string[] {
  const f = new Intl.DateTimeFormat(tag(locale), { weekday: "short", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => upperFirst(f.format(new Date(Date.UTC(2024, 0, 1 + i))))); // 2024-01-01 is a Monday
}

/** Format a calendar day key (YYYY-MM-DD) without any time zone shift. */
export function formatDayKey(locale: string, key: string, options: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = key.split("-").map(Number);
  return upperFirst(new Intl.DateTimeFormat(tag(locale), { ...options, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d))));
}

/** HH:mm in a zone, 24-hour clock. */
export function formatClock(locale: string, iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(tag(locale), { hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).format(new Date(iso));
}

/** Locale date for a timestamp (account "Connected 12/12/2026"). */
export function formatDate(locale: string, iso: string): string {
  return new Intl.DateTimeFormat(tag(locale)).format(new Date(iso));
}

/** Locale number, e.g. 1,234 / 1.234. */
export function formatNumber(locale: string, n: number): string {
  return n.toLocaleString(tag(locale));
}
