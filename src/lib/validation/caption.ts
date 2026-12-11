export const INSTAGRAM_CAPTION_MAX = 2200;
export const INSTAGRAM_HASHTAG_MAX = 30;
export const GENERIC_CAPTION_MAX = 5000;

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
  if (!caption.trim() && !hasImage) errors.push("Write a caption or add an image.");
  if (caption.length > GENERIC_CAPTION_MAX) errors.push(`Caption is longer than ${GENERIC_CAPTION_MAX} characters.`);
  if (has.has("instagram")) {
    if (!hasImage) errors.push("Instagram needs an image.");
    if (caption.length > INSTAGRAM_CAPTION_MAX) errors.push(`Instagram captions are limited to ${INSTAGRAM_CAPTION_MAX} characters (now ${caption.length}).`);
    if (countHashtags(caption) > INSTAGRAM_HASHTAG_MAX) errors.push(`Instagram allows at most ${INSTAGRAM_HASHTAG_MAX} hashtags (now ${countHashtags(caption)}).`);
  }
  return errors;
}
