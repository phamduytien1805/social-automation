import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { APIConnectionTimeoutError, APIError, AuthenticationError, BadRequestError, PermissionDeniedError, RateLimitError } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { log } from "@/lib/log";
import {
  AI_HOURLY_LIMIT,
  AI_MESSAGES,
  AI_MODEL,
  assistInputSchema,
  assistOutputSchema,
  buildSystemBlocks,
  buildUserMessage,
  type AiAction,
  type AssistResult,
  type Suggestion,
} from "@/lib/ai/assist";

/** Everything the assistant needs from the outside, so tests can inject a mocked SDK client and usage store. */
export interface AssistDeps {
  client: Pick<Anthropic, "beta">;
  usage: {
    /** Reserve one request slot for the user; null when the hourly limit is reached. */
    reserve(userId: string, action: AiAction, limit: number): Promise<string | null>;
    finish(id: string, inputTokens: number, outputTokens: number): Promise<void>;
  };
}

export const AI_TIMEOUT_MS = 30_000;
const MAX_TOKENS = 4096; // thinking tokens count against this; captions are small

/** Map SDK errors to a friendly message. Most specific class first. The raw error is logged (redacted), never shown. */
export function friendlyError(e: unknown): { error: string; code: keyof typeof AI_MESSAGES } {
  if (e instanceof APIConnectionTimeoutError) return { error: AI_MESSAGES.timeout, code: "timeout" };
  if (e instanceof RateLimitError) return { error: AI_MESSAGES.busy, code: "busy" };
  if (e instanceof AuthenticationError || e instanceof PermissionDeniedError) return { error: AI_MESSAGES.auth, code: "auth" };
  if (e instanceof BadRequestError) return { error: AI_MESSAGES.badRequest, code: "badRequest" };
  if (e instanceof APIError) return { error: e.status === 529 || e.status === 503 ? AI_MESSAGES.busy : AI_MESSAGES.generic, code: e.status === 529 || e.status === 503 ? "busy" : "generic" };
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

export async function runAssist(deps: AssistDeps, userId: string, raw: unknown, brandVoice: string | null): Promise<AssistResult> {
  const parsed = assistInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message ?? "Invalid request." };
  const input = parsed.data;

  const slot = await deps.usage.reserve(userId, input.action, AI_HOURLY_LIMIT);
  if (!slot) return { ok: false, code: "rateLimited", error: AI_MESSAGES.rateLimited };

  let message;
  try {
    // Opus 5.5: thinking is always on (never send `thinking: disabled` or budget_tokens); depth is set by effort. No
    // prefill, no temperature/top_p/top_k. create() instead of parse(): parse() throws on a refusal's non-JSON text
    // before stop_reason can be checked, so the structured output is validated here after the refusal check.
    message = await deps.client.beta.messages.create(
      {
        model: AI_MODEL,
        max_tokens: MAX_TOKENS,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [{ type: "text", text: buildSystemBlocks(brandVoice), cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: buildUserMessage(input) }],
        output_config: { effort: "low", format: zodOutputFormat(assistOutputSchema) },
      },
      { timeout: AI_TIMEOUT_MS, maxRetries: 1 },
    );
  } catch (e) {
    const f = friendlyError(e);
    log.error("[ai] request failed:", e instanceof APIError ? `${e.status ?? "connection"} ${e.name}` : e instanceof Error ? e.name : "unknown error");
    return { ok: false, ...f };
  }

  const inputTokens = message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0);
  const outputTokens = message.usage.output_tokens;
  await deps.usage.finish(slot, inputTokens, outputTokens).catch((e: unknown) => log.warn("[ai] could not record token usage:", e instanceof Error ? e.message : "unknown"));
  log.info(`[ai] ${input.action} ok in=${inputTokens} out=${outputTokens}`);

  if (message.stop_reason === "refusal") return { ok: false, code: "refusal", error: AI_MESSAGES.refusal };
  if (message.stop_reason === "max_tokens") return { ok: false, code: "truncated", error: AI_MESSAGES.truncated };

  const text = message.content.find((b) => b.type === "text");
  let suggestions: Suggestion[] = [];
  if (text && text.type === "text") {
    try {
      const out = assistOutputSchema.safeParse(JSON.parse(text.text));
      if (out.success) suggestions = cleanSuggestions(out.data.suggestions);
    } catch {
      // not JSON: handled as "no usable suggestion"
    }
  }
  if (!suggestions.length) return { ok: false, code: "empty", error: AI_MESSAGES.empty };
  return { ok: true, suggestions, inputTokens, outputTokens };
}
