import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getServerEnv } from "@/lib/env.server";
import { AI_LIMITS, AI_MESSAGES, type AiAction, type AssistResult } from "@/lib/ai/assist";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { runAssist, AI_TIMEOUT_MS, type AssistDeps } from "./assist";

export function aiConfigured(): boolean {
  return !!getServerEnv().ANTHROPIC_API_KEY;
}

function usageStore(): AssistDeps["usage"] {
  const db = createAdminClient();
  return {
    async reserve(userId: string, action: AiAction, limit: number) {
      const { data, error } = await db.rpc("ai_usage_reserve", { p_user_id: userId, p_action: action, p_limit: limit });
      if (error) throw adminError("reserve ai usage", error);
      return (data as string | null) ?? null;
    },
    async finish(id, inputTokens, outputTokens) {
      const { error } = await db.from("ai_usage").update({ input_tokens: inputTokens, output_tokens: outputTokens }).eq("id", id);
      if (error) throw adminError("record ai usage", error);
    },
  };
}

/** The owner's optional brand voice (user_config.config.brand_voice). Read with the service role; scoped to `userId`. */
export async function loadBrandVoice(userId: string): Promise<string | null> {
  const { data } = await createAdminClient().from("user_config").select("config").eq("user_id", userId).maybeSingle();
  const v = (data?.config as Record<string, unknown> | null | undefined)?.brand_voice;
  return typeof v === "string" && v.trim() ? v.slice(0, AI_LIMITS.brandVoice) : null;
}

/** Production entry point: real SDK client, DB-backed rate limit. Returns "not configured" without any request when the key is unset. */
export async function assistForUser(userId: string, raw: unknown): Promise<AssistResult> {
  const apiKey = getServerEnv().ANTHROPIC_API_KEY;
  if (!apiKey) return { ok: false, code: "notConfigured", error: AI_MESSAGES.notConfigured };
  const client = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: 1 });
  return runAssist({ client, usage: usageStore() }, userId, raw, await loadBrandVoice(userId));
}

/** Saves (or clears, when blank) the brand voice, merging into user_config.config so other keys survive. */
export async function saveBrandVoice(userId: string, value: string): Promise<void> {
  const db = createAdminClient();
  const { data } = await db.from("user_config").select("config").eq("user_id", userId).maybeSingle();
  const config = { ...((data?.config as Record<string, unknown> | null) ?? {}) };
  const v = value.trim();
  if (v) config.brand_voice = v;
  else delete config.brand_voice;
  const { error } = await db.from("user_config").upsert({ user_id: userId, config: config as never }, { onConflict: "user_id" });
  if (error) throw adminError("save brand voice", error);
}
