export const INSTAGRAM_CAPTION_MAX = 2200;
export const INSTAGRAM_HASHTAG_MAX = 30;
export const GENERIC_CAPTION_MAX = 5000;
export const THREADS_TEXT_MAX = 500;

/** Threads counts emoji by their UTF-8 byte length (Meta docs); everything else as one character per code point. */
export function threadsLength(text: string): number {
  let n = 0;
  for (const ch of text) n += /\p{Extended_Pictographic}/u.test(ch) ? new TextEncoder().encode(ch).length : 1;
  return n;
}

export function countHashtags(text: string): number {
  return (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
}

export interface CaptionCheckInput {
  caption: string;
  hasImage: boolean;
  platforms: ("facebook" | "instagram" | "threads")[];
}

/** Per-platform validation errors (empty = valid). */
export function validateCaption({ caption, hasImage, platforms }: CaptionCheckInput): string[] {
  const errors: string[] = [];
  const has = new Set(platforms);
  if (!caption.trim() && !hasImage) errors.push("Write a caption or add an image or video.");
  if (caption.length > GENERIC_CAPTION_MAX) errors.push(`Caption is longer than ${GENERIC_CAPTION_MAX} characters.`);
  if (has.has("instagram")) {
    if (!hasImage) errors.push("Instagram needs at least one image or video.");
    if (caption.length > INSTAGRAM_CAPTION_MAX) errors.push(`Instagram captions are limited to ${INSTAGRAM_CAPTION_MAX} characters (now ${caption.length}).`);
    if (countHashtags(caption) > INSTAGRAM_HASHTAG_MAX) errors.push(`Instagram allows at most ${INSTAGRAM_HASHTAG_MAX} hashtags (now ${countHashtags(caption)}).`);
  }
  if (has.has("threads") && threadsLength(caption) > THREADS_TEXT_MAX) {
    errors.push(`Threads posts are limited to ${THREADS_TEXT_MAX} characters (now ${threadsLength(caption)}; emoji count as their byte size).`);
  }
  return errors;
}

/**
 * Browsers submit textarea line breaks as CRLF in form posts. Store a single "\n" per break: every line break and blank
 * line is kept as typed, only the encoding is normalised.
 */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}
