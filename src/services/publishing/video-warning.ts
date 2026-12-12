import "server-only";
import { accountsNeedingVideoReconnect, canPublishVideoOf, VIDEO_RECONNECT_MESSAGE } from "@/lib/accounts";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Non-blocking warning for a post that has a video and Facebook Pages whose video permission is missing or unknown
 * (social_accounts.metadata.can_publish_video !== true). Returns null when nothing is wrong or on any lookup problem:
 * this must never block saving or publishing.
 */
export async function videoPublishWarning(userId: string, accountIds: string[], mediaIds: string[]): Promise<string | null> {
  if (!accountIds.length || !mediaIds.length) return null;
  try {
    const db = createAdminClient();
    const [{ data: media }, { data: accounts }] = await Promise.all([
      db.from("post_media").select("media_type").eq("user_id", userId).in("id", mediaIds),
      db.from("social_accounts").select("platform, display_name, platform_account_id, metadata").eq("user_id", userId).in("id", accountIds),
    ]);
    const hasVideo = (media ?? []).some((m) => m.media_type === "video");
    const bad = accountsNeedingVideoReconnect(
      (accounts ?? []).map((a) => ({ platform: a.platform, name: a.display_name ?? a.platform_account_id, canPublishVideo: canPublishVideoOf(a.metadata) })),
      hasVideo,
    );
    if (!bad.length) return null;
    return `Warning: ${VIDEO_RECONNECT_MESSAGE} (${bad.map((b) => b.name).join(", ")}); the video may fail to publish there.`;
  } catch {
    return null;
  }
}

/** Same check for a stored post (its non-cancelled targets and attached media). */
export async function videoPublishWarningForPost(userId: string, postId: string): Promise<string | null> {
  try {
    const db = createAdminClient();
    const [{ data: media }, { data: targets }] = await Promise.all([
      db.from("post_media").select("id").eq("user_id", userId).eq("post_id", postId),
      db.from("post_targets").select("social_account_id").eq("user_id", userId).eq("post_id", postId).neq("status", "cancelled"),
    ]);
    return videoPublishWarning(userId, (targets ?? []).map((t) => t.social_account_id), (media ?? []).map((m) => m.id));
  } catch {
    return null;
  }
}
