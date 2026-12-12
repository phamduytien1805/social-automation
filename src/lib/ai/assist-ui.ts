/**
 * Pure state and helpers for the composer's AI assistant UI (an in-box AI button on each caption box opening one popover with options and suggestions).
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

export interface AssistRequestInfo {
  target: AssistTarget;
  chip: ChipId;
  action: AiAction;
  label: string;
  platform?: AiPlatform;
  /** The text the request was made from (for stale detection). */
  source: string;
}
export interface AppliedInfo { target: AssistTarget; previous: string; result: string; verb: string }

/** The last result for one caption box. */
export interface BoxResult {
  runId: number;
  request: AssistRequestInfo;
  phase: "running" | "done" | "error";
  suggestions: Suggestion[];
  notice: string | null;
  error: string | null;
}

export interface AssistState {
  /** The box whose popover (desktop) or sheet (mobile) is open; only one at a time. */
  openTarget: AssistTarget | null;
  runId: number;
  boxes: Partial<Record<AssistTarget, BoxResult>>;
  applied: AppliedInfo | null;
}

export const initialAssistState: AssistState = { openTarget: null, runId: 0, boxes: {}, applied: null };

/** The request currently running (any box), or null. Only one runs at a time. */
export function runningRequest(state: AssistState): AssistRequestInfo | null {
  for (const b of Object.values(state.boxes)) if (b?.phase === "running") return b.request;
  return null;
}

/**
 * Whether the box text moved far enough from what a request was made from that its suggestions no longer fit.
 * Small edits (a few characters, whitespace) keep them; a rewrite or large add/remove drops them. Briefs never go stale.
 */
export function isStale(request: AssistRequestInfo, current: string): boolean {
  if (request.chip === "brief") return false;
  const a = request.source.replace(/\s+/g, " ").trim();
  const b = current.replace(/\s+/g, " ").trim();
  if (a === b) return false;
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const changed = Math.max(a.length, b.length) - pre - suf;
  return changed > Math.max(15, Math.round(a.length * 0.25));
}

/** The result to show for a box, or null when there is none or it is stale. */
export function visibleResult(state: AssistState, target: AssistTarget, current: string): BoxResult | null {
  const box = state.boxes[target];
  if (!box || box.phase === "running") return box ?? null;
  return isStale(box.request, current) ? null : box;
}

/** Text for the popover's aria-live region. */
export function announceFor(box: BoxResult | null): string {
  if (!box) return "";
  if (box.phase === "running") return "Working on suggestions.";
  if (box.phase === "error") return `AI assistant error: ${box.error ?? "failed"}`;
  const n = box.suggestions.length;
  return `${n} suggestion${n === 1 ? "" : "s"} ready.`;
}

export type AssistEvent =
  | { type: "open"; target: AssistTarget }
  | { type: "close" }
  | { type: "start"; runId: number; request: AssistRequestInfo }
  | { type: "success"; runId: number; target: AssistTarget; suggestions: Suggestion[]; notice?: string | null }
  | { type: "failure"; runId: number; target: AssistTarget; error: string }
  | { type: "apply"; applied: AppliedInfo }
  | { type: "undo" };

export function assistReducer(state: AssistState, e: AssistEvent): AssistState {
  switch (e.type) {
    case "open":
      return { ...state, openTarget: e.target };
    case "close":
      return state.openTarget ? { ...state, openTarget: null } : state;
    case "start":
      return {
        ...state,
        runId: e.runId,
        openTarget: e.request.target,
        applied: null,
        boxes: { ...state.boxes, [e.request.target]: { runId: e.runId, request: e.request, phase: "running", suggestions: [], notice: null, error: null } },
      };
    case "success": {
      const box = state.boxes[e.target];
      if (!box || box.runId !== e.runId) return state;
      return { ...state, boxes: { ...state.boxes, [e.target]: { ...box, phase: "done", suggestions: e.suggestions, notice: e.notice ?? null } } };
    }
    case "failure": {
      const box = state.boxes[e.target];
      if (!box || box.runId !== e.runId) return state;
      return { ...state, boxes: { ...state.boxes, [e.target]: { ...box, phase: "error", error: e.error, suggestions: [] } } };
    }
    case "apply":
      return { ...state, applied: e.applied, openTarget: null };
    case "undo":
      return state.applied ? { ...state, applied: null } : state;
  }
}
