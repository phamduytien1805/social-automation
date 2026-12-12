/** Pure helpers for the composer emoji picker. */

export interface InsertResult { value: string; caret: number }

/**
 * Insert `insert` into `value`, replacing the selection [start, end]. Offsets are UTF-16 indexes, as in the DOM.
 * Returns the new value and the caret position right after the inserted text, or null when it would exceed `maxLength`.
 */
export function insertAtCaret(value: string, start: number, end: number, insert: string, maxLength?: number): InsertResult | null {
  const s = Math.min(Math.max(0, Math.min(start, end)), value.length);
  const e = Math.min(Math.max(start, end, s), value.length);
  const next = value.slice(0, s) + insert + value.slice(e);
  if (maxLength !== undefined && next.length > maxLength) return null;
  return { value: next, caret: s + insert.length };
}

export const RECENT_EMOJI_MAX = 16;

/** Most-recent-first list without duplicates, capped. */
export function pushRecent(list: string[], emoji: string, max = RECENT_EMOJI_MAX): string[] {
  return [emoji, ...list.filter((x) => x !== emoji)].slice(0, max);
}

/** Parse the stored recents defensively (anything unexpected yields an empty list). */
export function parseRecent(raw: string | null, max = RECENT_EMOJI_MAX): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 32).slice(0, max) : [];
  } catch {
    return [];
  }
}
