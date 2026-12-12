"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getServerMessage } from "@/i18n/server";
import { redactString } from "@/lib/redact";
import { parseLocationFields } from "@/lib/location";
import { normalizeNewlines } from "@/lib/validation/caption";
import { PLATFORMS, type Overrides } from "@/lib/validation/composer";
import { createClient } from "@/lib/supabase/server";
import { createDraft, publishDraft, saveDraft, validateInputForPublish, type SaveMode } from "@/services/publishing/drafts";
import { videoPublishWarning, videoPublishWarningForPost } from "@/services/publishing/video-warning";
import { duplicatePost } from "@/services/publishing/duplicate";
import { cancelScheduledPost, schedulePost, unschedulePost } from "@/services/publishing/schedule";
import { cleanTimezone, parseScheduledAt } from "@/lib/validation/schedule";
import { cancelTarget, deletePost, markTargetPublished, retryTargets, type ActionResult } from "@/services/publishing/transitions";

export type ComposerState = { error?: string };

async function currentUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Redirects with a notice/error. English service messages are translated into the request language here. */
const to = async (path: string, key: "notice" | "error", text: string): Promise<never> => {
  const tm = await getServerMessage();
  return redirect(`${path}?${key}=${encodeURIComponent(redactString(tm(text)))}`);
};

/**
 * Composer submit. intent "draft" saves as a draft (a scheduled post is unscheduled), "schedule" saves and schedules at
 * `scheduled_at` (UTC ISO computed in the browser from its local time), "publish" saves then publishes through the
 * normal dispatch path. Schedule/publish validate the platform rules BEFORE anything is saved.
 */
export async function composerAction(_prev: ComposerState, formData: FormData): Promise<ComposerState> {
  const { user } = await currentUser();
  if (!user) return { error: "Not signed in" };

  const rawIntent = formData.get("intent");
  const intent = rawIntent === "publish" ? "publish" : rawIntent === "schedule" ? "schedule" : "draft";
  const postIdRaw = String(formData.get("post_id") ?? "");
  const postId = postIdRaw ? z.uuid().safeParse(postIdRaw) : null;
  if (postId && !postId.success) return { error: "Invalid post" };
  const overrides: Overrides = {};
  for (const p of PLATFORMS) overrides[p] = normalizeNewlines(String(formData.get(`override_${p}`) ?? ""));
  const input = {
    caption: normalizeNewlines(String(formData.get("caption") ?? "")),
    accountIds: formData.getAll("account_id").map(String),
    overrides,
    // Ordered: one hidden `media_id` input per item, in display order (a single one works too).
    mediaIds: formData.getAll("media_id").map(String).filter(Boolean),
    location: parseLocationFields(formData.get("location_id"), formData.get("location_name")),
  };

  let scheduledIso = "";
  const timezone = cleanTimezone(String(formData.get("timezone") ?? ""));
  if (intent === "schedule") {
    scheduledIso = String(formData.get("scheduled_at") ?? "");
    const t = parseScheduledAt(scheduledIso);
    if ("error" in t) return { error: t.error };
  }
  if (intent !== "draft") {
    const invalid = await validateInputForPublish(user.id, input);
    if (invalid) return { error: invalid };
  }

  const mode: SaveMode = intent === "schedule" ? { kind: "scheduled", dueAt: new Date(scheduledIso), timezone } : intent === "publish" ? { kind: "keep" } : { kind: "draft" };
  let id: string;
  let version: number;
  if (postId?.success) {
    const v = Number(formData.get("version"));
    if (!Number.isInteger(v)) return { error: "Missing post version. Reload the page." };
    const r = await saveDraft(user.id, postId.data, v, input, mode);
    if (!r.ok) return { error: r.error };
    id = r.postId;
    version = r.version;
  } else {
    const r = await createDraft(user.id, input);
    if (!r.ok) return { error: r.error };
    id = r.postId;
    version = r.version;
  }
  revalidatePath("/dashboard/posts");
  // Non-blocking: a video for a Facebook Page without the video permission only adds a warning to the success notice.
  const warn = await videoPublishWarning(user.id, input.accountIds, input.mediaIds);
  const withWarn = (text: string) => (warn ? `${text} ${warn}` : text);
  if (intent === "draft") return to(`/dashboard/posts/${id}`, "notice", withWarn("Draft saved."));

  if (intent === "schedule") {
    // An existing post was scheduled atomically by save_post; a brand-new draft is scheduled right after creation.
    if (postId?.success) return to(`/dashboard/posts/${id}`, "notice", withWarn("Scheduled."));
    const s = await schedulePost(user.id, id, scheduledIso, { expectedVersion: version, timezone });
    if (!s.ok) return to(`/dashboard/posts/${id}/edit`, "error", `Saved as a draft, but not scheduled: ${s.error}`);
    return to(`/dashboard/posts/${id}`, "notice", withWarn("Scheduled."));
  }

  const pub = await publishDraft(user.id, id, undefined, { expectedVersion: version });
  if (!pub.ok) return to(`/dashboard/posts/${id}/edit`, "error", `Saved, but not published: ${pub.error}`);
  return to(`/dashboard/posts/${id}`, "notice", withWarn(pub.message));
}

/** Resolve a target the caller can see through RLS (ownership check), returning its post id. */
async function ownedTarget(targetId: string) {
  const { supabase, user } = await currentUser();
  if (!user || !z.uuid().safeParse(targetId).success) return null;
  const { data } = await supabase.from("post_targets").select("id, post_id").eq("id", targetId).maybeSingle();
  return data ? { userId: user.id, postId: data.post_id } : null;
}

async function ownedPost(postId: string) {
  const { supabase, user } = await currentUser();
  if (!user || !z.uuid().safeParse(postId).success) return null;
  const { data } = await supabase.from("posts").select("id").eq("id", postId).maybeSingle();
  return data ? { userId: user.id } : null;
}

async function finish(postId: string, r: ActionResult): Promise<never> {
  revalidatePath("/dashboard/posts");
  revalidatePath(`/dashboard/posts/${postId}`);
  return to(`/dashboard/posts/${postId}`, r.ok ? "notice" : "error", r.ok ? r.message : r.error);
}

export async function retryTargetAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  return finish(t.postId, await retryTargets(t.userId, t.postId, { targetIds: [targetId] }));
}

/** "Retry anyway" for an unknown target: the UI confirms the duplicate-post risk first. */
export async function retryUnknownTargetAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  return finish(t.postId, await retryTargets(t.userId, t.postId, { targetIds: [targetId], includeUnknown: true }));
}

export async function retryAllFailedAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  return finish(postId, await retryTargets(p.userId, postId, {}));
}

export async function markPublishedAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  return finish(t.postId, await markTargetPublished(t.userId, targetId, String(formData.get("url") ?? "")));
}

export async function cancelTargetAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  return finish(t.postId, await cancelTarget(t.userId, targetId));
}

export async function deletePostAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  const r = await deletePost(p.userId, postId);
  revalidatePath("/dashboard/posts");
  if (r.ok) return to("/dashboard/posts", "notice", "Post deleted from this app. Anything already published on the platforms was not removed.");
  return finish(postId, r);
}

function versionOf(formData: FormData): number | undefined {
  const v = formData.get("version");
  return v === null || v === "" ? undefined : Number.isInteger(Number(v)) ? Number(v) : undefined;
}

/** Scheduled -> draft. Fails cleanly if the dispatcher already claimed the targets. */
export async function unscheduleAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  return finish(postId, await unschedulePost(p.userId, postId, versionOf(formData)));
}

/** Scheduled -> cancelled. */
export async function cancelScheduledAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  return finish(postId, await cancelScheduledPost(p.userId, postId, versionOf(formData)));
}

/** Publish a scheduled post right now (same dispatch path). */
export async function publishNowAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  const r = await publishDraft(p.userId, postId, undefined, { expectedVersion: versionOf(formData) });
  const warn = r.ok ? await videoPublishWarningForPost(p.userId, postId) : null;
  return finish(postId, r.ok && warn ? { ...r, message: `${r.message} ${warn}` } : r);
}

/** Change only the time of a scheduled post (`scheduled_at` is the UTC instant the browser computed from its local time). */
export async function rescheduleAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  return finish(postId, await schedulePost(p.userId, postId, String(formData.get("scheduled_at") ?? ""), { expectedVersion: versionOf(formData), timezone: String(formData.get("timezone") ?? "") }));
}

/** Duplicate a post as a new draft (media is copied, not shared) and open it in the editor. */
export async function duplicatePostAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  const r = await duplicatePost(p.userId, postId);
  if (!r.ok) return to(`/dashboard/posts/${postId}`, "error", r.error);
  revalidatePath("/dashboard/posts");
  const skipped = r.skippedAccounts ? ` ${r.skippedAccounts} account${r.skippedAccounts === 1 ? " is" : "s are"} no longer connected and ${r.skippedAccounts === 1 ? "was" : "were"} left out.` : "";
  return to(`/dashboard/posts/${r.postId}/edit`, "notice", `Duplicated as a new draft. Review it, then save, schedule or publish.${skipped}`);
}
