/**
 * Pure state and helpers for the composer's AI assistant UI (action bars on the caption boxes, suggestions beside the preview).
 * No React and no server imports, so it is unit-tested directly.
 */
import type { AiAction, AiPlatform, AiTone, AssistInput, Suggestion } from "@/lib/ai/assist";

/** Which caption box a request works on: the base caption or one platform's override. */
export type AssistTarget = "base" | AiPlatform;

export const TARGET_LABEL: Record<AssistTarget, string> = {
  base: "Main caption",
  facebook: "Facebook caption",
  instagram: "Instagram caption",
  threads: "Threads caption",
};

export const CHIP_IDS = ["improve", "shorter", "casual", "professional", "adapt", "hashtags", "translate", "brief"] as const;
export type ChipId = (typeof CHIP_IDS)[number];

export const CHIP_LABEL: Record<ChipId, string> = {
  improve: "Improve",
  shorter: "Shorter",
  casual: "Casual",
  professional: "Professional",
  adapt: "Adapt",
  hashtags: "Hashtags",
  translate: "Translate",
  brief: "Write from brief",
};

const CHIP_SPEC: Record<ChipId, { action: AiAction; tone?: AiTone }> = {
  improve: { action: "rewrite", tone: "same" },
  shorter: { action: "rewrite", tone: "shorter" },
  casual: { action: "rewrite", tone: "casual" },
  professional: { action: "rewrite", tone: "professional" },
  adapt: { action: "adapt" },
  hashtags: { action: "hashtags" },
  translate: { action: "translate" },
  brief: { action: "generate" },
};

export const QUICK_LANGUAGES = [
  { label: "Tiếng Việt", value: "Vietnamese" },
  { label: "English", value: "English" },
] as const;

export interface BuildRequestInput {
  chip: ChipId;
  target: AssistTarget;
  /** Text currently in each caption box (missing = empty). */
  texts: Partial<Record<AssistTarget, string>>;
  /** Platforms of the selected accounts. */
  platforms: AiPlatform[];
  brief?: string;
  language?: string;
}

/** The platform a chip should work for: the override's own platform, or the only selected platform for the base caption. */
export function platformFor(target: AssistTarget, platforms: AiPlatform[]): AiPlatform | undefined {
  if (target !== "base") return target;
  return platforms.length === 1 ? platforms[0] : undefined;
}

/** The text an action works on: the box itself, or for an empty override box the base caption. */
export function sourceText(target: AssistTarget, texts: Partial<Record<AssistTarget, string>>): string {
  const own = texts[target] ?? "";
  if (own.trim() || target === "base") return own;
  return texts.base ?? "";
}

/** Whether a chip can run now (text-based chips need text; adapt needs a platform; translate needs a language; brief needs a brief). */
export function chipAvailable(chip: ChipId, target: AssistTarget, platforms: AiPlatform[]): boolean {
  return chip !== "adapt" || platformFor(target, platforms) !== undefined;
}

export function chipDisabledReason(i: BuildRequestInput): string | null {
  if (i.chip === "brief") return (i.brief ?? "").trim() ? null : "Write a short brief first.";
  if (!sourceText(i.target, i.texts).trim()) return "Write a caption first.";
  if (i.chip === "translate" && !(i.language ?? "").trim()) return "Enter a target language.";
  return null;
}

/** The server-action payload for a chip, or null when it cannot run. */
export function buildRequest(i: BuildRequestInput): AssistInput | null {
  if (chipDisabledReason(i) || !chipAvailable(i.chip, i.target, i.platforms)) return null;
  const spec = CHIP_SPEC[i.chip];
  return {
    action: spec.action,
    platform: platformFor(i.target, i.platforms),
    text: sourceText(i.target, i.texts),
    brief: i.chip === "brief" ? i.brief : "",
    tone: spec.tone ?? "same",
    language: i.chip === "translate" ? i.language : "",
  };
}

export function requestLabel(chip: ChipId, language?: string): string {
  if (chip !== "translate") return CHIP_LABEL[chip];
  const l = QUICK_LANGUAGES.find((q) => q.value === language)?.label ?? language?.trim();
  return l ? `Translate to ${l}` : "Translate";
}

/** Appends hashtags on a new paragraph, skipping ones already in the text (case-insensitive). */
export function appendHashtags(text: string, tags: string[]): string {
  const have = new Set((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.toLowerCase()));
  const fresh = tags.filter((t) => t.trim() && !have.has(t.trim().toLowerCase())).map((t) => t.trim());
  if (!fresh.length) return text;
  const extra = fresh.join(" ");
  return text.trim() ? `${text.replace(/\s+$/, "")}\n\n${extra}` : extra;
}

/** What "Use this" does for a suggestion: replaces the caption, or (hashtags action / caption-less suggestion) appends hashtags. */
export function applyResult(action: AiAction, s: Suggestion, current: string): { next: string; verb: "Replaced" | "Added hashtags" } {
  if (action === "hashtags" || !s.caption.trim()) return { next: appendHashtags(current, s.hashtags), verb: "Added hashtags" };
  return { next: s.caption, verb: "Replaced" };
}

export interface AssistRequestInfo { target: AssistTarget; chip: ChipId; action: AiAction; label: string; platform?: AiPlatform }
export interface AppliedInfo { target: AssistTarget; previous: string; result: string; verb: string }

export interface AssistState {
  phase: "idle" | "running" | "done" | "error";
  runId: number;
  request: AssistRequestInfo | null;
  suggestions: Suggestion[];
  notice: string | null;
  error: string | null;
  /** Right column tab. */
  view: "preview" | "ai";
  /** Mobile bottom sheet. */
  sheetOpen: boolean;
  applied: AppliedInfo | null;
  /** Text for the aria-live region. */
  announce: string;
}

export const initialAssistState: AssistState = { phase: "idle", runId: 0, request: null, suggestions: [], notice: null, error: null, view: "preview", sheetOpen: false, applied: null, announce: "" };

export type AssistEvent =
  | { type: "start"; runId: number; request: AssistRequestInfo }
  | { type: "success"; runId: number; suggestions: Suggestion[]; notice?: string | null }
  | { type: "failure"; runId: number; error: string }
  | { type: "apply"; applied: AppliedInfo }
  | { type: "undo" }
  | { type: "setView"; view: AssistState["view"] }
  | { type: "closeSheet" };

export function assistReducer(state: AssistState, e: AssistEvent): AssistState {
  switch (e.type) {
    case "start":
      return { ...state, phase: "running", runId: e.runId, request: e.request, suggestions: [], notice: null, error: null, view: "ai", sheetOpen: true, applied: null, announce: `Working on suggestions for the ${TARGET_LABEL[e.request.target].toLowerCase()}.` };
    case "success": {
      if (e.runId !== state.runId) return state;
      const n = e.suggestions.length;
      const where = state.request ? ` for the ${TARGET_LABEL[state.request.target].toLowerCase()}` : "";
      return { ...state, phase: "done", suggestions: e.suggestions, notice: e.notice ?? null, announce: `${n} suggestion${n === 1 ? "" : "s"} ready${where}.` };
    }
    case "failure":
      if (e.runId !== state.runId) return state;
      return { ...state, phase: "error", error: e.error, suggestions: [], announce: `AI assistant error: ${e.error}` };
    case "apply":
      return { ...state, applied: e.applied, view: "preview", sheetOpen: false, announce: `${e.applied.verb} in the ${TARGET_LABEL[e.applied.target].toLowerCase()}. Undo is available.` };
    case "undo":
      return state.applied ? { ...state, applied: null, announce: `Undone. The ${TARGET_LABEL[state.applied.target].toLowerCase()} is restored.` } : state;
    case "setView":
      return { ...state, view: e.view };
    case "closeSheet":
      return { ...state, sheetOpen: false };
  }
}
