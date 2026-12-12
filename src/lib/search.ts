/** Pure helpers for list search + date filters (Posts, History). No server imports. */

export const SEARCH_MAX = 100;

/** Trimmed, whitespace-collapsed search text, capped. Empty = no search. */
export function parseSearchText(raw: string | string[] | undefined | null): string {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (v ?? "").replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX);
}

/** Escape LIKE/ILIKE wildcards so user text is matched literally (backslash is the default LIKE escape character). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * PostgREST `or=` filter for a case-insensitive "contains" search on several columns. The value is double-quoted (so commas,
 * parentheses and dots in user text cannot break out of the filter) with backslash and quote escaped for the quoting layer.
 * Returns null for an empty search.
 */
export function ilikeOrFilter(columns: string[], search: string): string | null {
  if (!search) return null;
  const pattern = `%${escapeLike(search)}%`;
  const quoted = `"${pattern.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return columns.map((c) => `${c}.ilike.${quoted}`).join(",");
}

/** ?from / ?to as YYYY-MM-DD (a real calendar date), else "". */
export function parseDateKey(raw: string | string[] | undefined | null): string {
  const v = Array.isArray(raw) ? raw[0] : raw;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? "");
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? (v as string) : "";
}

/** A valid IANA zone name from the browser, else UTC. */
export function parseTimeZone(raw: string | string[] | undefined | null): string {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (!v || v.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return v;
  } catch {
    return "UTC";
  }
}

/** Offset (ms) of `timeZone` from UTC at the instant `ms`: local wall clock minus UTC. */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The UTC instant at which calendar day `dateKey` (YYYY-MM-DD) starts in `timeZone` (DST-safe). */
export function dayStartUtc(dateKey: string, timeZone: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let t = wall - zoneOffsetMs(wall, timeZone);
  t = wall - zoneOffsetMs(t, timeZone); // second pass settles days where the offset changes (DST)
  return new Date(t);
}

/**
 * Inclusive date range chosen in the browser's zone -> half-open UTC instants for a query: [from 00:00, day after `to` 00:00).
 * A reversed range is swapped. Either side may be empty (open-ended).
 */
export function dateRangeToUtc(from: string, to: string, timeZone: string): { fromIso: string | null; toIso: string | null } {
  let a = from;
  let b = to;
  if (a && b && a > b) [a, b] = [b, a];
  const next = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    const n = new Date(Date.UTC(y, m - 1, d + 1));
    return `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, "0")}-${String(n.getUTCDate()).padStart(2, "0")}`;
  };
  return { fromIso: a ? dayStartUtc(a, timeZone).toISOString() : null, toIso: b ? dayStartUtc(next(b), timeZone).toISOString() : null };
}

/** Query string from params, omitting empty values and the given defaults (so URLs stay short and stable). */
export function queryString(params: Record<string, string | number | undefined>, defaults: Record<string, string> = {}): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "" || v === 0 || String(v) === defaults[k]) continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}
