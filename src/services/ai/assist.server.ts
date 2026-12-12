import "server-only";
import OpenAI from "openai";
import { getServerEnv } from "@/lib/env.server";
import { AI_LIMITS, AI_MESSAGES, DEFAULT_AI_FALLBACK_MODELS, DEFAULT_AI_MODEL, type AiAction, type AssistResult } from "@/lib/ai/assist";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { DEFAULT_AI_LANGUAGE_SETTING, isLanguageSetting, type AiLanguageSetting } from "@/lib/ai/language";
import { runAssist, AI_TIMEOUT_MS, type AssistDeps } from "./assist";

export function aiConfigured(): boolean {
  return !!getServerEnv().OPENROUTER_API_KEY;
}

function usageStore(): AssistDeps["usage"] {
  const db = createAdminClient();
  return {
    async reserve(userId: string, action: AiAction, limit: number) {
      const { data, error } = await db.rpc("ai_usage_reserve", { p_user_id: userId, p_action: action, p_limit: limit });
      if (error) throw adminError("reserve ai usage", error);
      return (data as string | null) ?? null;
    },
    async finish(id, inputTokens, outputTokens, model) {
      const { error } = await db.from("ai_usage").update({ input_tokens: inputTokens, output_tokens: outputTokens, model }).eq("id", id);
      if (error) throw adminError("record ai usage", error);
    },
  };
}

/** The owner's AI preferences (user_config.config.brand_voice and .ai_language). Read with the service role; scoped to `userId`. */
export async function loadAiPrefs(userId: string): Promise<{ brandVoice: string | null; language: AiLanguageSetting }> {
  const { data } = await createAdminClient().from("user_config").select("config").eq("user_id", userId).maybeSingle();
  const config = (data?.config as Record<string, unknown> | null | undefined) ?? {};
  const v = config.brand_voice;
  return {
    brandVoice: typeof v === "string" && v.trim() ? v.slice(0, AI_LIMITS.brandVoice) : null,
    language: isLanguageSetting(config.ai_language) ? config.ai_language : DEFAULT_AI_LANGUAGE_SETTING,
  };
}

export async function loadBrandVoice(userId: string): Promise<string | null> {
  return (await loadAiPrefs(userId)).brandVoice;
}

/** Production entry point: real SDK client, DB-backed rate limit. Returns "not configured" without any request when the key is unset. */
export async function assistForUser(userId: string, raw: unknown): Promise<AssistResult> {
  const apiKey = getServerEnv().OPENROUTER_API_KEY;
  if (!apiKey) return { ok: false, code: "notConfigured", error: AI_MESSAGES.notConfigured };
  const env = getServerEnv();
  const client = new OpenAI({
    apiKey,
    baseURL: "https://openrouter.ai/api/v1",
    timeout: AI_TIMEOUT_MS,
    maxRetries: 1,
    defaultHeaders: { "X-Title": "Social Publisher", "HTTP-Referer": env.APP_BASE_URL },
  });
  const fallbackList = env.AI_FALLBACK_MODELS ?? DEFAULT_AI_FALLBACK_MODELS.join(",");
  const models = {
    primary: env.AI_MODEL ?? DEFAULT_AI_MODEL,
    fallbacks: fallbackList.split(",").map((m) => m.trim()).filter(Boolean),
  };
  const prefs = await loadAiPrefs(userId);
  return runAssist({ client, models, usage: usageStore() }, userId, raw, prefs.brandVoice, prefs.language);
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

/** Saves the AI output language setting, merging into user_config.config. "auto" (the default) removes the key. */
export async function saveAiLanguage(userId: string, value: AiLanguageSetting): Promise<void> {
  const db = createAdminClient();
  const { data } = await db.from("user_config").select("config").eq("user_id", userId).maybeSingle();
  const config = { ...((data?.config as Record<string, unknown> | null) ?? {}) };
  if (value === DEFAULT_AI_LANGUAGE_SETTING) delete config.ai_language;
  else config.ai_language = value;
  const { error } = await db.from("user_config").upsert({ user_id: userId, config: config as never }, { onConflict: "user_id" });
  if (error) throw adminError("save ai language", error);
}
