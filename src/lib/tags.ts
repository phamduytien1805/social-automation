/**
 * Hashtag and @mention helpers for the caption box: extraction (Unicode aware, Vietnamese diacritics), diacritic-
 * insensitive matching, "is the caret inside a #/@ token", highlight segmentation and hashtag-group merging.
 * Pure functions; nothing here touches the DOM.
 */

/** Characters allowed inside a hashtag: letters (any script), combining marks (decomposed Vietnamese), digits, underscore. */
const TAG_BODY = String.raw`[\p{L}\p{M}\p{N}_]`;
/** A hashtag may not directly follow a word character or another #/& (so "a#b" and "&#39;" are not hashtags). */
const HASHTAG_RE = new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}_#&])#(${TAG_BODY}+)`, "gu");
/** Mentions: `@[A-Za-z0-9._]+`, not glued to a preceding word character or dot (an e-mail address is not a mention). */
const MENTION_RE = /(?<![\p{L}\p{M}\p{N}_.@])@([A-Za-z0-9._]+)/gu;

const stripTrailingDots = (s: string) => s.replace(/\.+$/, "");

/** NFC so a decomposed "a" + U+0323 (some input methods) equals the precomposed letter. */
const nfc = (s: string) => s.normalize("NFC");

/** Lower-case, no diacritics, d for the Vietnamese d-bar: the key used for matching only (never inserted). */
export function foldForMatch(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
}

/** Hashtags in `text` without the leading "#", in order of appearance (duplicates kept). */
export function extractHashtags(text: string): string[] {
  return [...nfc(text).matchAll(HASHTAG_RE)].map((m) => m[1]);
}

/** @mentions in `text` without the "@", trailing sentence dots removed. */
export function extractMentions(text: string): string[] {
  return [...nfc(text).matchAll(MENTION_RE)].map((m) => stripTrailingDots(m[1])).filter(Boolean);
}

export interface TagCount { tag: string; count: number }

/**
 * Count tags across many texts. Tags are merged case- and diacritic-sensitively on NFC lower-case (so #Cafe and #cafe
 * are one tag but #cafe and #café stay separate: they are different words); the most frequent spelling is reported.
 * Sorted by count, then alphabetically; cut to `limit`.
 */
export function countTags(texts: Iterable<string>, kind: "hashtag" | "mention", limit: number): TagCount[] {
  const groups = new Map<string, { total: number; forms: Map<string, number> }>();
  for (const text of texts) {
    for (const tag of kind === "hashtag" ? extractHashtags(text) : extractMentions(text)) {
      const key = tag.toLowerCase();
      const g = groups.get(key) ?? { total: 0, forms: new Map() };
      g.total += 1;
      g.forms.set(tag, (g.forms.get(tag) ?? 0) + 1);
      groups.set(key, g);
    }
  }
  return [...groups.values()]
    .map((g) => ({ tag: [...g.forms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0], count: g.total }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}

export interface TagToken {
  kind: "#" | "@";
  /** The typed part before the caret, without the trigger character. */
  query: string;
  /** Index of the trigger character. */
  start: number;
  /** End of the whole token (it may continue after the caret). */
  end: number;
}

const isTagChar = (ch: string) => /[\p{L}\p{M}\p{N}_]/u.test(ch);
const isMentionChar = (ch: string) => /[A-Za-z0-9._]/.test(ch);
const isWordLike = (ch: string) => /[\p{L}\p{M}\p{N}_]/u.test(ch);

/**
 * If the caret sits inside (or right after) a `#token` or `@token`, describe it; otherwise null. A trigger only counts at
 * the start of the text or after a non-word character, so "a#b", "me@x.com" and "&#39;" are not tokens.
 */
export function tokenAtCaret(value: string, caret: number): TagToken | null {
  if (caret < 0 || caret > value.length) return null;
  for (const kind of ["#", "@"] as const) {
    const ok = kind === "#" ? isTagChar : isMentionChar;
    let i = caret;
    while (i > 0 && ok(value[i - 1])) i--;
    // For hashtags a combining mark may sit in front of the run; ok() already accepts marks.
    if (i === 0 || value[i - 1] !== kind) continue;
    const start = i - 1;
    const before = start > 0 ? value[start - 1] : "";
    if (before && (isWordLike(before) || before === "#" || before === "&" || (kind === "@" && (before === "." || before === "@")))) continue;
    let end = caret;
    while (end < value.length && ok(value[end])) end++;
    return { kind, query: value.slice(start + 1, caret), start, end };
  }
  return null;
}

/** Suggestions whose folded text starts with the folded query (diacritics ignored for matching only), best first. */
export function filterSuggestions(list: readonly TagCount[], query: string, limit = 6, exclude: ReadonlySet<string> = new Set()): TagCount[] {
  const q = foldForMatch(nfc(query));
  const out: TagCount[] = [];
  for (const item of list) {
    if (exclude.has(item.tag.toLowerCase())) continue;
    if (foldForMatch(item.tag).startsWith(q)) out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export interface Segment { text: string; kind: "plain" | "hashtag" | "mention" }

/** Split text into plain / #hashtag / @mention runs for the highlight layer. Concatenating the texts gives back `text`. */
export function highlightSegments(text: string): Segment[] {
  const hits: { start: number; end: number; kind: Segment["kind"] }[] = [];
  // Matching on the raw string keeps offsets aligned with the textarea (NFC normalisation could change lengths).
  for (const m of text.matchAll(HASHTAG_RE)) hits.push({ start: m.index!, end: m.index! + m[0].length, kind: "hashtag" });
  for (const m of text.matchAll(MENTION_RE)) {
    const full = "@" + stripTrailingDots(m[1]);
    if (full.length > 1) hits.push({ start: m.index!, end: m.index! + full.length, kind: "mention" });
  }
  hits.sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.start < pos) continue;
    if (h.start > pos) out.push({ text: text.slice(pos, h.start), kind: "plain" });
    out.push({ text: text.slice(h.start, h.end), kind: h.kind });
    pos = h.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), kind: "plain" });
  return out;
}

export interface InsertPlan {
  /** Text to insert at the selection (already includes any separators). */
  text: string;
  /** Hashtags of a group that were left out because the caption already has them. */
  skipped: number;
}

/**
 * Work out what to insert for a saved snippet at selection [start, end].
 * Snippets go in as written. Hashtag groups drop tags the caption already contains (case-insensitive, outside the
 * replaced selection) and get a separator: a blank line when appended to the end of existing text, a space when
 * placed next to other text, nothing at the start. Returns null when a group adds nothing new.
 */
export function planSnippetInsert(value: string, start: number, end: number, kind: "snippet" | "hashtags", body: string): InsertPlan | null {
  if (kind === "snippet") return { text: body, skipped: 0 };
  const s = Math.max(0, Math.min(start, end, value.length));
  const e = Math.min(value.length, Math.max(start, end));
  const before = value.slice(0, s);
  const after = value.slice(e);
  const present = new Set(extractHashtags(before + " " + after).map((t) => t.toLowerCase()));
  const kept: string[] = [];
  let skipped = 0;
  for (const token of body.split(/\s+/).filter(Boolean)) {
    const tag = extractHashtags(token).length === 1 && /^#/.test(nfc(token)) ? extractHashtags(token)[0].toLowerCase() : null;
    if (tag && present.has(tag)) {
      skipped++;
      continue;
    }
    if (tag) present.add(tag);
    kept.push(token);
  }
  if (kept.length === 0) return null;
  let text = kept.join(" ");
  if (before.trim() && !/\s$/.test(before)) text = (after.trim() ? " " : "\n\n") + text;
  if (after && !/^\s/.test(after)) text += " ";
  return { text, skipped };
}
