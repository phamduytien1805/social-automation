import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { locationIdForTarget } from "@/lib/location";
import { signedMediaForPosts, type SignedMedia } from "@/services/media/media";

export interface JobTarget {
  target_id: string;
  post_id: string;
  platform: string;
  social_account_id: string;
  platform_account_id: string;
  caption: string;
  attempt_count: number;
  platform_container_id: string | null;
  media: SignedMedia[];
  /** Facebook location page id for this target, or null (Threads, Facebook video and posts without a location never get one). */
  location_id: string | null;
}

/** Atomic queued -> publishing claim via RPC. A repeat call returns []. */
export async function claimDispatch(userId: string, dispatchId: string): Promise<JobTarget[]> {
  const { data, error } = await createAdminClient().rpc("claim_dispatch", { p_user_id: userId, p_dispatch_id: dispatchId });
  if (error) throw adminError("claim dispatch", error);
  const claimed = data ?? [];
  // Signed URLs are created at claim time (~1 h, C7), only for this user's media.
  const media = await signedMediaForPosts(userId, [...new Set(claimed.map((t) => t.post_id))]);
  const postIds = [...new Set(claimed.map((t) => t.post_id))];
  const locations = new Map<string, string | null>();
  if (postIds.length) {
    const { data: posts, error: pErr } = await createAdminClient().from("posts").select("id, location_id").eq("user_id", userId).in("id", postIds);
    if (pErr) throw adminError("load post locations", pErr);
    for (const p of posts ?? []) locations.set(p.id, p.location_id);
  }
  return claimed.map((t) => {
    const items = media.get(t.post_id) ?? [];
    return { ...t, media: items, location_id: locationIdForTarget(t.platform, items, locations.get(t.post_id)) };
  });
}
