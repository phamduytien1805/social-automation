"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { log } from "@/lib/log";
import { snippetInputSchema, sortSnippets, type Snippet, type SnippetErrorCode, type SnippetInput, type SnippetResult } from "@/lib/snippets";
import { countTags, type TagCount } from "@/lib/tags";
import type { Tables } from "@/types/database";

const COLUMNS = "id, kind, name, body, use_count, last_used_at, created_at";

function toSnippet(r: Pick<Tables<"caption_snippets">, "id" | "kind" | "name" | "body" | "use_count" | "last_used_at" | "created_at">): Snippet {
  return { id: r.id, kind: r.kind === "hashtags" ? "hashtags" : "snippet", name: r.name, body: r.body, useCount: r.use_count, lastUsedAt: r.last_used_at, createdAt: r.created_at };
}

async function session() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Map a Postgres error from the user's own client to a UI code (unique name, 100-row cap). */
function dbError(error: { code?: string; message?: string }): SnippetErrorCode {
  if (error.code === "23505") return "duplicate";
  if (error.code === "23514" && /limit/i.test(error.message ?? "")) return "limit";
  if (error.code === "23514") return "invalid";
  log.error("[snippets] database error", error.code ?? "", error.message ?? "");
  return "failed";
}

const idSchema = z.uuid();

export async function listSnippetsAction(): Promise<SnippetResult<Snippet[]>> {
  const { supabase, user } = await session();
  if (!user) return { ok: false, error: "notSignedIn" };
  const { data, error } = await supabase.from("caption_snippets").select(COLUMNS).order("last_used_at", { ascending: false, nullsFirst: false }).limit(100);
  if (error) return { ok: false, error: dbError(error) };
  return { ok: true, data: sortSnippets((data ?? []).map(toSnippet)) };
}

export async function createSnippetAction(input: SnippetInput): Promise<SnippetResult<Snippet>> {
  const parsed = snippetInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { supabase, user } = await session();
  if (!user) return { ok: false, error: "notSignedIn" };
  const { data, error } = await supabase.from("caption_snippets").insert({ ...parsed.data, user_id: user.id }).select(COLUMNS).single();
  if (error || !data) return { ok: false, error: error ? dbError(error) : "failed" };
  revalidatePath("/dashboard/settings");
  return { ok: true, data: toSnippet(data) };
}

export async function updateSnippetAction(id: string, input: SnippetInput): Promise<SnippetResult<Snippet>> {
  const parsed = snippetInputSchema.safeParse(input);
  if (!parsed.success || !idSchema.safeParse(id).success) return { ok: false, error: "invalid" };
  const { supabase, user } = await session();
  if (!user) return { ok: false, error: "notSignedIn" };
  const { data, error } = await supabase.from("caption_snippets").update(parsed.data).eq("id", id).select(COLUMNS).maybeSingle();
  if (error) return { ok: false, error: dbError(error) };
  if (!data) return { ok: false, error: "notFound" };
  revalidatePath("/dashboard/settings");
  return { ok: true, data: toSnippet(data) };
}

export async function deleteSnippetAction(id: string): Promise<SnippetResult> {
  if (!idSchema.safeParse(id).success) return { ok: false, error: "invalid" };
  const { supabase, user } = await session();
  if (!user) return { ok: false, error: "notSignedIn" };
  const { error } = await supabase.from("caption_snippets").delete().eq("id", id);
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/dashboard/settings");
  return { ok: true };
}

/** Increment use_count and set last_used_at. Read-then-write on the user's own row; a lost increment is harmless. */
export async function markSnippetUsedAction(id: string): Promise<SnippetResult<{ useCount: number; lastUsedAt: string }>> {
  if (!idSchema.safeParse(id).success) return { ok: false, error: "invalid" };
  const { supabase, user } = await session();
  if (!user) return { ok: false, error: "notSignedIn" };
  const { data: row } = await supabase.from("caption_snippets").select("use_count").eq("id", id).maybeSingle();
  if (!row) return { ok: false, error: "notFound" };
  const lastUsedAt = new Date().toISOString();
  const useCount = row.use_count + 1;
  const { error } = await supabase.from("caption_snippets").update({ use_count: useCount, last_used_at: lastUsedAt }).eq("id", id);
  if (error) return { ok: false, error: dbError(error) };
  return { ok: true, data: { useCount, lastUsedAt } };
}

export interface TagSuggestions { hashtags: TagCount[]; mentions: TagCount[] }

/**
 * The signed-in user's most used hashtags (top 200) and @mentions (top 100), from their own posts, per-platform
 * overrides and hashtag-group snippets. RLS scopes every read to the user.
 */
export async function getTagSuggestionsAction(): Promise<SnippetResult<TagSuggestions>> {
  const { supabase, user } = await session();
  if (!user) return { ok: false, error: "notSignedIn" };
  const [posts, targets, groups] = await Promise.all([
    supabase.from("posts").select("caption").order("created_at", { ascending: false }).limit(500),
    supabase.from("post_targets").select("caption_override").not("caption_override", "is", null).order("created_at", { ascending: false }).limit(1000),
    supabase.from("caption_snippets").select("body").eq("kind", "hashtags").limit(100),
  ]);
  if (posts.error || targets.error || groups.error) return { ok: false, error: "failed" };
  const texts = [
    ...(posts.data ?? []).map((r) => r.caption ?? ""),
    ...(targets.data ?? []).map((r) => r.caption_override ?? ""),
    ...(groups.data ?? []).map((r) => r.body),
  ];
  return { ok: true, data: { hashtags: countTags(texts, "hashtag", 200), mentions: countTags(texts, "mention", 100) } };
}
