/** Pure helpers about connected accounts (no server imports). */

export const VIDEO_RECONNECT_MESSAGE = "Reconnect this Page to allow video publishing";

/** social_accounts.metadata.can_publish_video: true / false, or null when unknown (connected before the check existed). */
export function canPublishVideoOf(metadata: unknown): boolean | null {
  const v = (metadata as Record<string, unknown> | null | undefined)?.can_publish_video;
  return typeof v === "boolean" ? v : null;
}

/** Facebook accounts that can not (or not provably) publish video, when the post has a video. */
export function accountsNeedingVideoReconnect<T extends { platform: string; canPublishVideo: boolean | null }>(accounts: T[], hasVideo: boolean): T[] {
  if (!hasVideo) return [];
  return accounts.filter((a) => a.platform === "facebook" && a.canPublishVideo !== true);
}
