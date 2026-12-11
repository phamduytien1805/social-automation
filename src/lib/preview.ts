import { countHashtags, GENERIC_CAPTION_MAX, INSTAGRAM_CAPTION_MAX, INSTAGRAM_HASHTAG_MAX, threadsLength, THREADS_TEXT_MAX } from "@/lib/validation/caption";

export const FACEBOOK_TEXT_MAX = 63206;

export interface CharStat { count: number; limit: number; over: boolean }

/** Character count against the platform's limit (Threads counts emoji by byte size; the others by UTF-16 length like validateCaption). */
export function charStat(platform: "facebook" | "instagram" | "threads", text: string): CharStat {
  if (platform === "threads") return { count: threadsLength(text), limit: THREADS_TEXT_MAX, over: threadsLength(text) > THREADS_TEXT_MAX };
  const limit = platform === "instagram" ? INSTAGRAM_CAPTION_MAX : FACEBOOK_TEXT_MAX;
  // The app-wide cap (GENERIC_CAPTION_MAX) applies to every platform and is stricter than Facebook's own limit.
  const effective = platform === "instagram" ? limit : Math.min(limit, GENERIC_CAPTION_MAX);
  return { count: text.length, limit: effective, over: text.length > effective };
}

export function hashtagStat(text: string): { count: number; limit: number; over: boolean } {
  const count = countHashtags(text);
  return { count, limit: INSTAGRAM_HASHTAG_MAX, over: count > INSTAGRAM_HASHTAG_MAX };
}
