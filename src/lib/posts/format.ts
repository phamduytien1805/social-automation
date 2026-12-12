/**
 * Timestamps render in the viewer's LOCAL time via the <LocalTime> client component. These helpers are pure:
 * `formatUtc` is the server/first-paint fallback (so server HTML and the hydration render agree) and `formatLocal`
 * is used once hydrated in the browser.
 */
const base: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };
/** Date format per UI language: English keeps the day-first 24h form ("15 Dec 2026, 14:30"); Vietnamese uses vi-VN. */
const DATE_LOCALE: Record<string, string> = { en: "en-GB", vi: "vi-VN" };
const tag = (locale: string) => DATE_LOCALE[locale] ?? DATE_LOCALE.en;

export const formatUtc = (iso: string | null | undefined, locale = "en") =>
  iso ? `${new Intl.DateTimeFormat(tag(locale), { ...base, timeZone: "UTC" }).format(new Date(iso))} UTC` : "";
/** e.g. "15 Dec 2026, 14:30 GMT+7" in the zone of the runtime this executes in. */
export const formatLocal = (iso: string | null | undefined, timeZone?: string, locale = "en") =>
  iso ? new Intl.DateTimeFormat(tag(locale), { ...base, timeZoneName: "short", ...(timeZone ? { timeZone } : {}) }).format(new Date(iso)) : "";

export function snippet(text: string, max = 120, empty = "(no caption)"): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t || empty;
}

export const PLATFORM_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", threads: "Threads" };
