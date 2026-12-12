import "server-only";
import { z } from "zod";
import { APIConnectionTimeoutError, APIError, AuthenticationError, BadRequestError, PermissionDeniedError, RateLimitError } from "openai";
import type { ChatCompletion, ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import { log } from "@/lib/log";
import {
  AI_HOURLY_LIMIT,
  AI_MESSAGES,
  assistInputSchema,
  assistOutputSchema,
  buildSystemBlocks,
  buildUserMessage,
  type AiAction,
  type AssistResult,
  type Suggestion,
} from "@/lib/ai/assist";
import { detectLanguage, resolveOutputLanguage, type AiLanguageSetting, type LanguageCode } from "@/lib/ai/language";

/** Everything the assistant needs from the outside, so tests can inject a mocked SDK client and usage store. */
export interface AssistDeps {
  /** The part of the `openai` client we use (OpenRouter is OpenAI-compatible). */
  client: { chat: { completions: { create(params: ChatCompletionCreateParamsNonStreaming): PromiseLike<ChatCompletion> } } };
  /** Primary model plus OpenRouter fallbacks (tried in order by OpenRouter itself). */
  models: { primary: string; fallbacks: readonly string[] };
  usage: {
    /** Reserve one request slot for the user; null when the hourly limit is reached. */
    reserve(userId: string, action: AiAction, limit: number): Promise<string | null>;
    finish(id: string, inputTokens: number, outputTokens: number, model: string | null): Promise<void>;
  };
}

export const AI_TIMEOUT_MS = 30_000;
const MAX_TOKENS = 1200; // three short captions plus hashtags fit comfortably

/** OpenRouter-only request fields. Not in the OpenAI SDK types, so they are typed here and spread into the params. */
interface OpenRouterExtras {
  /** Fallback routing: tried in order when the first model errors, is rate limited or refuses. */
  models: string[];
  provider: { require_parameters: boolean; data_collection: "deny" | "allow" };
}

/** JSON Schema for strict structured output, derived from the zod schema (all properties required, no additional ones). */
function buildJsonSchema(): Record<string, unknown> {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node && typeof node === "object") {
      return Object.fromEntries(
        Object.entries(node).filter(([k]) => k !== "$schema" && k !== "minItems" && k !== "maxItems").map(([k, v]) => [k, strip(v)]),
      );
    }
    return node;
  };
  return strip(z.toJSONSchema(assistOutputSchema, { target: "draft-7" })) as Record<string, unknown>;
}
const JSON_SCHEMA = buildJsonSchema();

/** Map SDK errors to a friendly message. Most specific class first. The raw error is logged (redacted), never shown. */
export function friendlyError(e: unknown): { error: string; code: keyof typeof AI_MESSAGES } {
  if (e instanceof APIConnectionTimeoutError) return { error: AI_MESSAGES.timeout, code: "timeout" };
  if (e instanceof RateLimitError) return { error: AI_MESSAGES.busy, code: "busy" };
  if (e instanceof AuthenticationError || e instanceof PermissionDeniedError) return { error: AI_MESSAGES.auth, code: "auth" };
  if (e instanceof BadRequestError) return { error: AI_MESSAGES.badRequest, code: "badRequest" };
  if (e instanceof APIError) {
    if (e.status === 402) return { error: AI_MESSAGES.credits, code: "credits" };
    const busy = e.status === 529 || e.status === 503 || e.status === 502;
    return { error: busy ? AI_MESSAGES.busy : AI_MESSAGES.generic, code: busy ? "busy" : "generic" };
  }
  return { error: AI_MESSAGES.generic, code: "generic" };
}

/** Hashtag cleanup: leading #, no spaces, unique (case-insensitive), capped. */
export function cleanHashtags(tags: string[], max = 30): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const core = t.trim().replace(/^#+/, "").replace(/\s+/g, "");
    if (!core || seen.has(core.toLowerCase())) continue;
    seen.add(core.toLowerCase());
    out.push(`#${core}`);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanSuggestions(list: Suggestion[]): Suggestion[] {
  return list
    .slice(0, 3)
    .map((s) => ({ caption: s.caption.trim(), hashtags: cleanHashtags(s.hashtags), note: s.note.trim().slice(0, 200) }))
    .filter((s) => s.caption || s.hashtags.length);
}

type CallResult = { ok: true; suggestions: Suggestion[]; inputTokens: number; outputTokens: number } | Extract<AssistResult, { ok: false }>;

/** One model request: builds params, records token usage on `slot`, parses and cleans the answer. */
async function callModel(deps: AssistDeps, slot: string, action: AiAction, system: string, user: string): Promise<CallResult> {
  const extras: OpenRouterExtras = {
    models: [deps.models.primary, ...deps.models.fallbacks],
    provider: { require_parameters: true, data_collection: "deny" },
  };
  const params: ChatCompletionCreateParamsNonStreaming = {
    model: deps.models.primary,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: { name: "caption_suggestions", strict: true, schema: JSON_SCHEMA } },
    max_tokens: MAX_TOKENS,
    ...extras, // spread: excess-property checks do not apply, so OpenRouter fields pass without any cast
  };

  let completion: ChatCompletion;
  try {
    completion = await deps.client.chat.completions.create(params);
  } catch (e) {
    const f = friendlyError(e);
    log.error("[ai] request failed:", e instanceof APIError ? `${e.status ?? "connection"} ${e.name}` : e instanceof Error ? e.name : "unknown error", `model=${deps.models.primary}`);
    return { ok: false, ...f };
  }

  const inputTokens = completion.usage?.prompt_tokens ?? 0;
  const outputTokens = completion.usage?.completion_tokens ?? 0;
  const usedModel = completion.model || null;
  await deps.usage.finish(slot, inputTokens, outputTokens, usedModel).catch((e: unknown) => log.warn("[ai] could not record token usage:", e instanceof Error ? e.message : "unknown"));
  log.info(`[ai] ${action} ok model=${usedModel ?? "unknown"} in=${inputTokens} out=${outputTokens}`);

  const choice = completion.choices[0];
  if (!choice) return { ok: false, code: "unexpected", error: AI_MESSAGES.unexpected };
  if (choice.message.refusal || choice.finish_reason === "content_filter") return { ok: false, code: "refusal", error: AI_MESSAGES.refusal };
  if (choice.finish_reason === "length") return { ok: false, code: "truncated", error: AI_MESSAGES.truncated };

  let suggestions: Suggestion[] = [];
  try {
    const out = assistOutputSchema.safeParse(JSON.parse(choice.message.content ?? ""));
    if (!out.success) return { ok: false, code: "unexpected", error: AI_MESSAGES.unexpected };
    suggestions = cleanSuggestions(out.data.suggestions);
  } catch {
    return { ok: false, code: "unexpected", error: AI_MESSAGES.unexpected };
  }
  if (!suggestions.length) return { ok: false, code: "empty", error: AI_MESSAGES.empty };
  return { ok: true, suggestions, inputTokens, outputTokens };
}

/**
 * True when most non-empty suggestions are clearly in the opposite language to `expected`. Unknown (null) detections never count
 * as wrong, so short or no-diacritic text is never retried. Hashtag-only suggestions are judged by their hashtag words.
 */
export function isWrongLanguage(list: Suggestion[], expected: LanguageCode): boolean {
  const judged = list
    .map((s) => (s.caption.trim() ? s.caption : s.hashtags.map((h) => h.replace(/^#+/, "")).join(" ")))
    .filter((t) => t.trim())
    .map((t) => detectLanguage(t));
  if (!judged.length) return false;
  const wrong = judged.filter((d) => d !== null && d !== expected).length;
  return wrong > judged.length / 2;
}

/** The language the answer should be in (ignored for translate, which has its own target). */
export function expectedLanguage(input: { action: AiAction; text: string; brief: string }, setting: AiLanguageSetting): LanguageCode {
  return resolveOutputLanguage(setting, input.action === "generate" ? input.brief : input.text);
}

export async function runAssist(deps: AssistDeps, userId: string, raw: unknown, brandVoice: string | null, languageSetting: AiLanguageSetting = "auto"): Promise<AssistResult> {
  const parsed = assistInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message ?? "Invalid request." };
  const input = parsed.data;

  const slot = await deps.usage.reserve(userId, input.action, AI_HOURLY_LIMIT);
  if (!slot) return { ok: false, code: "rateLimited", error: AI_MESSAGES.rateLimited };

  const lang = expectedLanguage(input, languageSetting);
  const system = buildSystemBlocks(brandVoice);
  const first = await callModel(deps, slot, input.action, system, buildUserMessage(input, lang));
  if (!first.ok || input.action === "translate" || !isWrongLanguage(first.suggestions, lang)) return first;

  // Wrong language: one retry with a firmer instruction. It takes its own rate-limit slot and usage row.
  log.warn(`[ai] ${input.action} answered in the wrong language (expected ${lang}), retrying once`);
  const slot2 = await deps.usage.reserve(userId, input.action, AI_HOURLY_LIMIT);
  if (!slot2) return { ...first, notice: AI_MESSAGES.wrongLanguage };
  const second = await callModel(deps, slot2, input.action, system, buildUserMessage(input, lang, { strict: true }));
  if (!second.ok) return { ...first, notice: AI_MESSAGES.wrongLanguage };
  const tokens = { inputTokens: first.inputTokens + second.inputTokens, outputTokens: first.outputTokens + second.outputTokens };
  return isWrongLanguage(second.suggestions, lang)
    ? { ok: true, suggestions: second.suggestions, ...tokens, notice: AI_MESSAGES.wrongLanguage }
    : { ok: true, suggestions: second.suggestions, ...tokens };
}
