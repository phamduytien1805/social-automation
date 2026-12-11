"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { PLATFORMS, type Overrides } from "@/lib/validation/composer";
import { createClient } from "@/lib/supabase/server";
import { createDraft, publishDraft, saveDraft } from "@/services/publishing/drafts";
import { cancelTarget, deletePost, markTargetPublished, retryTargets, type ActionResult } from "@/services/publishing/transitions";

export type ComposerState = { error?: string };

async function currentUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

const to = (path: string, key: "notice" | "error", text: string): never => redirect(`${path}?${key}=${encodeURIComponent(text)}`);

/** Composer submit: intent "draft" saves, intent "publish" saves then publishes through the normal dispatch path. */
export async function composerAction(_prev: ComposerState, formData: FormData): Promise<ComposerState> {
  const { user } = await currentUser();
  if (!user) return { error: "Not signed in" };

  const intent = formData.get("intent") === "publish" ? "publish" : "draft";
  const postIdRaw = String(formData.get("post_id") ?? "");
  const postId = postIdRaw ? z.uuid().safeParse(postIdRaw) : null;
  if (postId && !postId.success) return { error: "Invalid post" };
  const media = formData.get("media_id");
  const overrides: Overrides = {};
  for (const p of PLATFORMS) overrides[p] = String(formData.get(`override_${p}`) ?? "");
  const input = {
    caption: String(formData.get("caption") ?? ""),
    accountIds: formData.getAll("account_id").map(String),
    overrides,
    mediaId: typeof media === "string" && media ? media : null,
  };

  let id: string;
  if (postId?.success) {
    const version = Number(formData.get("version"));
    if (!Number.isInteger(version)) return { error: "Missing draft version. Reload the page." };
    const r = await saveDraft(user.id, postId.data, version, input);
    if (!r.ok) return { error: r.error };
    id = r.postId;
  } else {
    const r = await createDraft(user.id, input);
    if (!r.ok) return { error: r.error };
    id = r.postId;
  }
  revalidatePath("/dashboard/posts");
  if (intent === "draft") return to(`/dashboard/posts/${id}`, "notice", "Draft saved.");

  const pub = await publishDraft(user.id, id);
  if (!pub.ok) return to(`/dashboard/posts/${id}/edit`, "error", `Saved as a draft, but not published: ${pub.error}`);
  return to(`/dashboard/posts/${id}`, "notice", pub.message);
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

function finish(postId: string, r: ActionResult): never {
  revalidatePath("/dashboard/posts");
  revalidatePath(`/dashboard/posts/${postId}`);
  return to(`/dashboard/posts/${postId}`, r.ok ? "notice" : "error", r.ok ? r.message : r.error);
}

export async function retryTargetAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  finish(t.postId, await retryTargets(t.userId, t.postId, { targetIds: [targetId] }));
}

/** "Retry anyway" for an unknown target: the UI confirms the duplicate-post risk first. */
export async function retryUnknownTargetAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  finish(t.postId, await retryTargets(t.userId, t.postId, { targetIds: [targetId], includeUnknown: true }));
}

export async function retryAllFailedAction(formData: FormData) {
  const postId = String(formData.get("post_id") ?? "");
  const p = await ownedPost(postId);
  if (!p) return to("/dashboard/posts", "error", "Post not found.");
  finish(postId, await retryTargets(p.userId, postId, {}));
}

export async function markPublishedAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  finish(t.postId, await markTargetPublished(t.userId, targetId, String(formData.get("url") ?? "")));
}

export async function cancelTargetAction(formData: FormData) {
  const targetId = String(formData.get("target_id") ?? "");
  const t = await ownedTarget(targetId);
  if (!t) return to("/dashboard/posts", "error", "Target not found.");
  finish(t.postId, await cancelTarget(t.userId, targetId));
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
