import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { cleanOverrides, PLATFORMS, validateComposer, validateDraft, type Overrides, type Platform } from "@/lib/validation/composer";
import { checkInstagramAspect } from "@/lib/validation/media";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { attachMedia, BUCKET } from "@/services/media/media";
import { dispatchToN8n } from "./dispatch";

export const draftInputSchema = z.object({
  caption: z.string().max(10000),
  accountIds: z.array(z.uuid()).max(20),
  overrides: z.partialRecord(z.enum(["facebook", "instagram", "threads"]), z.string().max(10000)).default({}),
  mediaId: z.uuid().nullable(),
});
export type DraftInput = z.input<typeof draftInputSchema>;

export type DraftResult = { ok: true; postId: string; version: number } | { ok: false; error: string; conflict?: boolean };

const RPC_ERRORS: Record<string, string> = {
  not_found: "Post not found.",
  not_draft: "This post is no longer a draft, so it can't be edited.",
  conflict: "This draft was changed somewhere else (another tab or device). Reload the page to see the latest version, then re-apply your edits.",
  bad_account: "Some selected accounts are not connected or active.",
  bad_media: "The image was not found. Please upload it again.",
  inactive_account: "One of the selected accounts needs to be reconnected (Social Accounts).",
  nothing: "There is nothing to publish.",
};
export const rpcError = (r: string) => RPC_ERRORS[r] ?? "Something went wrong. Please try again.";

async function removeObjects(paths: string[]) {
  if (!paths.length) return;
  const { error } = await createAdminClient().storage.from(BUCKET).remove(paths);
  if (error) console.error("[media] could not remove storage objects", error.message); // row is gone; orphan cleanup is Phase 7
}

function parse(raw: DraftInput) {
  const parsed = draftInputSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" } as const;
  const d = parsed.data;
  const accountIds = [...new Set(d.accountIds)];
  const errors = validateDraft({ caption: d.caption, hasImage: !!d.mediaId, accountCount: accountIds.length });
  if (errors.length) return { error: errors[0] ?? "Invalid input" } as const;
  return { data: { ...d, accountIds, caption: d.caption.trim() } } as const;
}

/** Create a draft: post (status draft) + pending targets (with per-platform overrides). Nothing is dispatched. */
export async function createDraft(userId: string, raw: DraftInput): Promise<DraftResult> {
  const p = parse(raw);
  if (p.error !== undefined) return { ok: false, error: p.error };
  const { data: d } = p;
  const db = createAdminClient();

  const { data: accounts } = await db.from("social_accounts").select("id, platform").eq("user_id", userId).eq("status", "active").in("id", d.accountIds);
  if (!accounts || accounts.length !== d.accountIds.length) return { ok: false, error: rpcError("bad_account") };
  if (d.mediaId) {
    const { data: m } = await db.from("post_media").select("id").eq("id", d.mediaId).eq("user_id", userId).is("post_id", null).maybeSingle();
    if (!m) return { ok: false, error: rpcError("bad_media") };
  }

  const { data: post, error } = await db.from("posts").insert({ user_id: userId, caption: d.caption }).select("id, version").single();
  if (error || !post) {
    adminError("create draft", error);
    return { ok: false, error: "Could not save the draft" };
  }
  if (d.mediaId && !(await attachMedia(userId, d.mediaId, post.id))) {
    await db.from("posts").delete().eq("id", post.id);
    return { ok: false, error: rpcError("bad_media") };
  }
  const overrides = cleanOverrides(d.overrides, accounts.map((a) => a.platform as Platform));
  const { error: tErr } = await db.from("post_targets").insert(
    accounts.map((a) => ({ post_id: post.id, user_id: userId, social_account_id: a.id, platform: a.platform, status: "pending", caption_override: overrides[a.platform as Platform]?.trim() || null })),
  );
  if (tErr) {
    adminError("create draft targets", tErr);
    await db.from("posts").delete().eq("id", post.id);
    return { ok: false, error: "Could not save the draft" };
  }
  return { ok: true, postId: post.id, version: post.version };
}

/** Edit a draft (optimistic lock on posts.version). A stale version fails with a clear message and changes nothing. */
export async function saveDraft(userId: string, postId: string, expectedVersion: number, raw: DraftInput): Promise<DraftResult> {
  const p = parse(raw);
  if (p.error !== undefined) return { ok: false, error: p.error };
  const { data: d } = p;
  const db = createAdminClient();
  const { data: accounts } = await db.from("social_accounts").select("id, platform").eq("user_id", userId).in("id", d.accountIds);
  const overrides = cleanOverrides(d.overrides, (accounts ?? []).map((a) => a.platform as Platform));
  const { data, error } = await db.rpc("save_draft", {
    p_user_id: userId,
    p_post_id: postId,
    p_expected_version: expectedVersion,
    p_caption: d.caption,
    p_account_ids: d.accountIds,
    p_overrides: overrides,
    p_media_id: d.mediaId as unknown as string, // null = no image (generated type is not nullable)
  });
  const row = data?.[0];
  if (error || !row) {
    adminError("save draft", error);
    return { ok: false, error: "Could not save the draft" };
  }
  if (row.result !== "ok") return { ok: false, error: rpcError(row.result), conflict: row.result === "conflict" };
  await removeObjects(row.removed_paths ?? []);
  return { ok: true, postId, version: row.new_version };
}

export type PublishDraftResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * Publish a draft now: validate every platform with its effective caption, queue all pending targets atomically
 * (publish_draft RPC) and dispatch through the same path as every other publish (dispatchToN8n).
 */
export async function publishDraft(userId: string, postId: string, dispatch: typeof dispatchToN8n = dispatchToN8n): Promise<PublishDraftResult> {
  const db = createAdminClient();
  const { data: post } = await db.from("posts").select("id, caption, status").eq("id", postId).eq("user_id", userId).maybeSingle();
  if (!post) return { ok: false, error: rpcError("not_found") };
  if (post.status !== "draft") return { ok: false, error: rpcError("not_draft") };
  const [{ data: targets }, { data: media }] = await Promise.all([
    db.from("post_targets").select("platform, caption_override").eq("post_id", postId).eq("status", "pending"),
    db.from("post_media").select("width, height").eq("post_id", postId),
  ]);
  if (!targets?.length) return { ok: false, error: rpcError("nothing") };

  const platforms = targets.map((t) => t.platform as Platform);
  const overrides: Overrides = {};
  for (const t of targets) if (t.caption_override?.trim()) overrides[t.platform as Platform] = t.caption_override;
  const errors = validateComposer({ caption: post.caption, overrides, hasImage: !!media?.length, platforms });
  if (platforms.includes("instagram") && media?.[0]?.width && media[0].height) {
    const ratio = checkInstagramAspect(media[0].width, media[0].height);
    if (ratio) errors.push(ratio);
  }
  if (errors.length) return { ok: false, error: errors[0] };

  const dispatchId = randomUUID();
  const { data, error } = await db.rpc("publish_draft", { p_user_id: userId, p_post_id: postId, p_dispatch_id: dispatchId });
  const row = data?.[0];
  if (error || !row) {
    adminError("publish draft", error);
    return { ok: false, error: "Could not queue the post" };
  }
  if (row.result !== "ok") return { ok: false, error: rpcError(row.result) };
  const r = await dispatch(userId, dispatchId);
  return r.ok ? { ok: true, message: "Sent to n8n. Statuses update in a few seconds; reload to see the result." } : { ok: false, error: r.error };
}

export { PLATFORMS };
