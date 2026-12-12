import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { locationSchema } from "@/lib/location";
import { cleanOverrides, PLATFORMS, validateComposer, validateDraft, type Overrides, type Platform } from "@/lib/validation/composer";
import { MEDIA_LIMITS, mediaIssueMessages, validateMediaSet, type MediaSetItem } from "@/lib/validation/media-set";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { BUCKET, setPostMedia } from "@/services/media/media";
import { dispatchToN8n } from "./dispatch";
import { log } from "@/lib/log";

export const draftInputSchema = z.object({
  caption: z.string().max(10000),
  accountIds: z.array(z.uuid()).max(20),
  overrides: z.partialRecord(z.enum(["facebook", "instagram", "threads"]), z.string().max(10000)).default({}),
  /** Ordered media ids (position = index), max 10. */
  mediaIds: z.array(z.uuid()).max(MEDIA_LIMITS.maxItems, `A post can have at most ${MEDIA_LIMITS.maxItems} images or videos.`).optional(),
  /** Legacy single media id (same as `mediaIds: [id]`); ignored when `mediaIds` is given. */
  mediaId: z.uuid().nullable().optional(),
  /** Optional place tag (Facebook `place` / Instagram `location_id`); null/absent = none. */
  location: locationSchema.nullable().optional(),
});
export type DraftInput = z.input<typeof draftInputSchema>;

export type DraftResult = { ok: true; postId: string; version: number } | { ok: false; error: string; conflict?: boolean };

const RPC_ERRORS: Record<string, string> = {
  not_found: "Post not found.",
  not_draft: "This post is no longer a draft or scheduled post, so it can't be changed. It may already be publishing.",
  not_scheduled: "This post is no longer scheduled. It may already be publishing.",
  locked: "Publishing has already started for this post, so it can't be changed any more.",
  past: "Pick a time at least 2 minutes from now.",
  too_far: "You can schedule at most 60 days ahead.",
  conflict: "This post was changed somewhere else (another tab or device). Reload the page to see the latest version, then re-apply your edits.",
  bad_account: "Some selected accounts are not connected or active.",
  bad_media: "A selected image or video was not found. Please upload it again.",
  inactive_account: "One of the selected accounts needs to be reconnected (Social Accounts).",
  nothing: "There is nothing to publish.",
};
export const rpcError = (r: string) => RPC_ERRORS[r] ?? "Something went wrong. Please try again.";

async function removeObjects(paths: string[]) {
  if (!paths.length) return;
  const { error } = await createAdminClient().storage.from(BUCKET).remove(paths);
  if (error) log.error("[media] could not remove storage objects", error.message); // row is gone; the daily orphan cleanup removes it later
}

function parse(raw: DraftInput) {
  const parsed = draftInputSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" } as const;
  const d = parsed.data;
  const accountIds = [...new Set(d.accountIds)];
  const mediaIds = d.mediaIds ?? (d.mediaId ? [d.mediaId] : []);
  if (new Set(mediaIds).size !== mediaIds.length) return { error: "The same image or video was added twice." } as const;
  const errors = validateDraft({ caption: d.caption, hasImage: mediaIds.length > 0, accountCount: accountIds.length });
  if (errors.length) return { error: errors[0] ?? "Invalid input" } as const;
  return { data: { ...d, accountIds, mediaIds, caption: d.caption.trim() } } as const;
}

/** Create a draft: post (status draft) + pending targets (with per-platform overrides). Nothing is dispatched. */
export async function createDraft(userId: string, raw: DraftInput): Promise<DraftResult> {
  const p = parse(raw);
  if (p.error !== undefined) return { ok: false, error: p.error };
  const { data: d } = p;
  const db = createAdminClient();

  const { data: accounts } = await db.from("social_accounts").select("id, platform").eq("user_id", userId).eq("status", "active").in("id", d.accountIds);
  if (!accounts || accounts.length !== d.accountIds.length) return { ok: false, error: rpcError("bad_account") };
  if (d.mediaIds.length) {
    const { data: m } = await db.from("post_media").select("id").in("id", d.mediaIds).eq("user_id", userId).is("post_id", null);
    if (m?.length !== d.mediaIds.length) return { ok: false, error: rpcError("bad_media") };
  }

  const { data: post, error } = await db.from("posts").insert({ user_id: userId, caption: d.caption, location_id: d.location?.id ?? null, location_name: d.location?.name ?? null }).select("id, version").single();
  if (error || !post) {
    adminError("create draft", error);
    return { ok: false, error: "Could not save the draft" };
  }
  if (d.mediaIds.length && !(await setPostMedia(userId, post.id, d.mediaIds))) {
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

/**
 * What an edit does to the post's state: `draft` = save as draft (a scheduled post is unscheduled), `scheduled` = save and
 * schedule at `dueAt` (UTC), `keep` = save the content and leave the draft/scheduled state and time as they are.
 */
export type SaveMode = { kind: "draft" } | { kind: "keep" } | { kind: "scheduled"; dueAt: Date; timezone?: string | null };

/**
 * Edit a draft or a scheduled post (optimistic lock on posts.version; a scheduled post is also refused once any target
 * left `pending`). A stale version fails with a clear message and changes nothing.
 */
export async function saveDraft(userId: string, postId: string, expectedVersion: number, raw: DraftInput, mode: SaveMode = { kind: "draft" }): Promise<DraftResult> {
  const p = parse(raw);
  if (p.error !== undefined) return { ok: false, error: p.error };
  const { data: d } = p;
  const db = createAdminClient();
  const { data: accounts } = await db.from("social_accounts").select("id, platform").eq("user_id", userId).in("id", d.accountIds);
  const overrides = cleanOverrides(d.overrides, (accounts ?? []).map((a) => a.platform as Platform));
  const { data, error } = await db.rpc("save_post", {
    p_user_id: userId,
    p_post_id: postId,
    p_expected_version: expectedVersion,
    p_caption: d.caption,
    p_account_ids: d.accountIds,
    p_overrides: overrides,
    p_media_ids: d.mediaIds, // ordered; [] = no media
    p_mode: mode.kind,
    ...(d.location ? { p_location_id: d.location.id, p_location_name: d.location.name } : {}),
    ...(mode.kind === "scheduled" ? { p_due_at: mode.dueAt.toISOString(), p_timezone: mode.timezone ?? undefined } : {}),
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

/** Media columns needed to validate a set against the platforms. */
const MEDIA_COLUMNS = "id, media_type, width, height, duration_ms";
type MediaRow = { media_type: string; width: number | null; height: number | null; duration_ms: number | null };
const toItems = (rows: MediaRow[]): MediaSetItem[] =>
  rows.map((m) => ({ type: m.media_type === "video" ? "video" : "image", width: m.width, height: m.height, durationMs: m.duration_ms }));

/** Platform rules for publishing (limits, media set rules per platform), shared by publish-now and schedule. */
export function publishErrors(input: { caption: string; overrides: Overrides; platforms: Platform[]; media: MediaSetItem[] }): string[] {
  const errors = validateComposer({ caption: input.caption, overrides: input.overrides, hasImage: input.media.length > 0, platforms: input.platforms });
  errors.push(...mediaIssueMessages(validateMediaSet(input.media, input.platforms)));
  return errors;
}

/**
 * Validate what the user is about to publish/schedule from the composer's raw input, BEFORE anything is saved
 * (so a failed schedule never leaves invalid content on a scheduled post). Returns an error message or null.
 * Drafts are not validated against platform media rules (they may be incomplete); publish/schedule are.
 */
export async function validateInputForPublish(userId: string, raw: DraftInput): Promise<string | null> {
  const p = parse(raw);
  if (p.error !== undefined) return p.error;
  const { data: d } = p;
  const db = createAdminClient();
  const { data: accounts } = await db.from("social_accounts").select("id, platform").eq("user_id", userId).eq("status", "active").in("id", d.accountIds);
  if (!accounts || accounts.length !== d.accountIds.length) return rpcError("bad_account");
  const platforms = [...new Set(accounts.map((a) => a.platform as Platform))];
  let media: MediaSetItem[] = [];
  if (d.mediaIds.length) {
    const { data } = await db.from("post_media").select(MEDIA_COLUMNS).in("id", d.mediaIds).eq("user_id", userId);
    if (data?.length !== d.mediaIds.length) return rpcError("bad_media");
    const byId = new Map(data.map((m) => [m.id, m]));
    media = toItems(d.mediaIds.map((id) => byId.get(id)!));
  }
  return publishErrors({ caption: d.caption, overrides: cleanOverrides(d.overrides, platforms), platforms, media })[0] ?? null;
}

/** Validate a stored draft/scheduled post for publishing from what is in the database. Returns an error message or null. */
export async function validateStoredPost(userId: string, postId: string): Promise<string | null> {
  const db = createAdminClient();
  const { data: post } = await db.from("posts").select("id, caption, status").eq("id", postId).eq("user_id", userId).maybeSingle();
  if (!post) return rpcError("not_found");
  if (post.status !== "draft" && post.status !== "scheduled") return rpcError("not_draft");
  const [{ data: targets }, { data: media }] = await Promise.all([
    db.from("post_targets").select("platform, caption_override").eq("post_id", postId).eq("status", "pending"),
    db.from("post_media").select(MEDIA_COLUMNS).eq("post_id", postId).order("position").order("created_at"),
  ]);
  if (!targets?.length) return rpcError("nothing");
  const overrides: Overrides = {};
  for (const t of targets) if (t.caption_override?.trim()) overrides[t.platform as Platform] = t.caption_override;
  return publishErrors({ caption: post.caption, overrides, platforms: targets.map((t) => t.platform as Platform), media: toItems(media ?? []) })[0] ?? null;
}

/**
 * Publish a draft or scheduled post now: validate every platform with its effective caption, queue all pending targets
 * atomically (publish_draft RPC, which fails cleanly if the dispatcher already claimed a scheduled post) and dispatch
 * through the same path as every other publish (dispatchToN8n).
 */
export async function publishDraft(userId: string, postId: string, dispatch: typeof dispatchToN8n = dispatchToN8n, opts: { expectedVersion?: number } = {}): Promise<PublishDraftResult> {
  const invalid = await validateStoredPost(userId, postId);
  if (invalid) return { ok: false, error: invalid };
  const db = createAdminClient();
  const dispatchId = randomUUID();
  const { data, error } = await db.rpc("publish_draft", { p_user_id: userId, p_post_id: postId, p_dispatch_id: dispatchId, ...(opts.expectedVersion !== undefined ? { p_expected_version: opts.expectedVersion } : {}) });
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
