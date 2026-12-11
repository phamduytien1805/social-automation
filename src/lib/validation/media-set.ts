import { checkInstagramAspect, type MediaKind } from "./media";

/**
 * Pure rules for an ordered set of media items (images and/or videos) against the selected platforms. Shared by the
 * browser (live hints) and the server (authoritative, before save-for-publish/schedule). No imports from server code.
 *
 * Verified against Meta docs 2026-12-11 (see docs/architecture.md "Media: multi-image + video"): Reels 3 s-15 min;
 * IG carousel up to 20 items (we cap at 10 for every platform); Threads video <= 300 s; Facebook cannot mix photos and video.
 */
export type MediaPlatform = "facebook" | "instagram" | "threads";

export interface MediaSetItem {
  type: MediaKind;
  width?: number | null;
  height?: number | null;
  /** Video length in milliseconds as measured in the browser (null/undefined = unknown). */
  durationMs?: number | null;
}

/** `platform: "all"` = applies to the post regardless of platform (e.g. more than 10 items). */
export interface MediaSetIssue {
  platform: MediaPlatform | "all";
  message: string;
  /** Zero-based index of the offending item, when the issue is about one item. */
  itemIndex?: number;
}

export const MEDIA_LIMITS = {
  maxItems: 10,
  igReelMinMs: 3_000,
  igReelMaxMs: 15 * 60_000,
  igCarouselVideoMinMs: 3_000,
  igCarouselVideoMaxMs: 60_000,
  threadsVideoMaxMs: 5 * 60_000,
} as const;

export const FB_MIX_MESSAGE = "Facebook posts can have photos or a single video, not both.";

/** True when Facebook cannot publish this set (any video together with another item). Pure rule for the UI. */
export function facebookMixViolation(items: Pick<MediaSetItem, "type">[]): boolean {
  const videos = items.filter((i) => i.type === "video").length;
  return videos > 0 && items.length > 1;
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;

export function validateMediaSet(items: MediaSetItem[], platforms: MediaPlatform[]): MediaSetIssue[] {
  const issues: MediaSetIssue[] = [];
  const has = new Set(platforms);
  if (items.length > MEDIA_LIMITS.maxItems) issues.push({ platform: "all", message: `A post can have at most ${MEDIA_LIMITS.maxItems} images or videos (now ${items.length}).` });
  if (items.length === 0) return issues;

  if (has.has("facebook") && facebookMixViolation(items)) issues.push({ platform: "facebook", message: FB_MIX_MESSAGE });

  if (has.has("instagram")) {
    const single = items.length === 1;
    items.forEach((it, i) => {
      if (it.type === "image") {
        if (it.width && it.height) {
          const e = checkInstagramAspect(it.width, it.height);
          if (e) issues.push({ platform: "instagram", message: single ? e : `Item ${i + 1}: ${e}`, itemIndex: i });
        }
        return;
      }
      const where = single ? "Reel" : `Item ${i + 1}`;
      const [min, max] = single ? [MEDIA_LIMITS.igReelMinMs, MEDIA_LIMITS.igReelMaxMs] : [MEDIA_LIMITS.igCarouselVideoMinMs, MEDIA_LIMITS.igCarouselVideoMaxMs];
      if (!it.durationMs) issues.push({ platform: "instagram", message: `${where}: could not read the video length.`, itemIndex: i });
      else if (it.durationMs < min) issues.push({ platform: "instagram", message: `${where}: video must be at least ${seconds(min)} long for Instagram.`, itemIndex: i });
      else if (it.durationMs > max) issues.push({ platform: "instagram", message: `${where}: video is too long for Instagram (max ${single ? minutes(max) : seconds(max)}).`, itemIndex: i });
    });
  }

  if (has.has("threads")) {
    items.forEach((it, i) => {
      if (it.type !== "video") return;
      const where = items.length === 1 ? "Video" : `Item ${i + 1}`;
      if (!it.durationMs) issues.push({ platform: "threads", message: `${where}: could not read the video length.`, itemIndex: i });
      else if (it.durationMs > MEDIA_LIMITS.threadsVideoMaxMs) issues.push({ platform: "threads", message: `${where}: video is too long for Threads (max ${minutes(MEDIA_LIMITS.threadsVideoMaxMs)}).`, itemIndex: i });
    });
  }
  return issues;
}

const LABEL: Record<MediaPlatform, string> = { facebook: "Facebook", instagram: "Instagram", threads: "Threads" };

/** Flat, deduplicated messages; platform-specific ones are prefixed unless the message already names the platform. */
export function mediaIssueMessages(issues: MediaSetIssue[]): string[] {
  const out = new Set<string>();
  for (const i of issues) out.add(i.platform === "all" || i.message.startsWith(LABEL[i.platform]) ? i.message : `${LABEL[i.platform]}: ${i.message}`);
  return [...out];
}
