import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { validateCaption } from "@/lib/validation/caption";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { attachMedia } from "@/services/media/media";
import { dispatchToN8n, type DispatchResult } from "./dispatch";

const inputSchema = z.object({
  caption: z.string().max(10000),
  accountIds: z.array(z.uuid()).min(1, "Select at least one account").max(20),
  mediaId: z.uuid().nullable(),
});

export type CreatePostResult = { ok: true; postId: string; dispatch: DispatchResult } | { ok: false; error: string };

/**
 * Minimal "publish now": validate (per-platform caption rules, Instagram needs an image, media belongs to the user),
 * create the post + queued targets, then dispatch. Instagram without an image is rejected here, before anything is queued.
 */
export async function createAndPublishPost(
  userId: string,
  raw: { caption: string; accountIds: string[]; mediaId: string | null },
  dispatch: typeof dispatchToN8n = dispatchToN8n,
): Promise<CreatePostResult> {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const { caption, mediaId } = parsed.data;
  const accountIds = [...new Set(parsed.data.accountIds)];

  const db = createAdminClient();
  const { data: accounts } = await db
    .from("social_accounts")
    .select("id, platform")
    .eq("user_id", userId)
    .eq("status", "active")
    .in("platform", ["facebook", "instagram", "threads"])
    .in("id", accountIds);
  if (!accounts || accounts.length !== accountIds.length) return { ok: false, error: "Some selected accounts are not active" };

  if (mediaId) {
    const { data: m } = await db.from("post_media").select("id").eq("id", mediaId).eq("user_id", userId).is("post_id", null).maybeSingle();
    if (!m) return { ok: false, error: "The image was not found. Please upload it again." };
  }
  const errors = validateCaption({ caption, hasImage: !!mediaId, platforms: accounts.map((a) => a.platform as "facebook" | "instagram" | "threads") });
  if (errors.length) return { ok: false, error: errors[0] };

  const { data: post, error: pErr } = await db.from("posts").insert({ user_id: userId, caption: caption.trim() }).select("id").single();
  if (pErr || !post) {
    adminError("create post", pErr);
    return { ok: false, error: "Could not create the post" };
  }
  if (mediaId && !(await attachMedia(userId, mediaId, post.id))) {
    await db.from("posts").delete().eq("id", post.id);
    return { ok: false, error: "The image could not be attached. Please upload it again." };
  }

  const dispatchId = randomUUID();
  const now = new Date().toISOString();
  const { error: tErr } = await db.from("post_targets").insert(
    accounts.map((a) => ({ post_id: post.id, user_id: userId, social_account_id: a.id, platform: a.platform, status: "queued", due_at: now, dispatch_id: dispatchId })),
  );
  if (tErr) {
    adminError("queue post targets", tErr);
    return { ok: false, error: "Could not queue the post" };
  }
  await db.rpc("recompute_post_status", { p_post_id: post.id });
  return { ok: true, postId: post.id, dispatch: await dispatch(userId, dispatchId) };
}
