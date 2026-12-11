/**
 * Timestamps render in the viewer's LOCAL time via the <LocalTime> client component. These helpers are pure:
 * `formatUtc` is the server/first-paint fallback (so server HTML and the hydration render agree) and `formatLocal`
 * is used once hydrated in the browser.
 */
const base: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };
const utc = new Intl.DateTimeFormat("en-GB", { ...base, timeZone: "UTC" });

export const formatUtc = (iso: string | null | undefined) => (iso ? `${utc.format(new Date(iso))} UTC` : "");
/** e.g. "15 Dec 2026, 14:30 GMT+7" in the zone of the runtime this executes in. */
export const formatLocal = (iso: string | null | undefined, timeZone?: string) =>
  iso ? new Intl.DateTimeFormat("en-GB", { ...base, timeZoneName: "short", ...(timeZone ? { timeZone } : {}) }).format(new Date(iso)) : "";

export function snippet(text: string, max = 120): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t || "(no caption)";
}

export const PLATFORM_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", threads: "Threads" };
