"use client";

import { createContext, useContext, useReducer, useRef } from "react";
import { useTranslations } from "next-intl";
import { useServerMessage } from "@/i18n/client";
import { AI_MESSAGES, type AiPlatform, type Suggestion } from "@/lib/ai/assist";
import {
  applyResult,
  assistReducer,
  buildRequest,
  initialAssistState,
  runningRequest,
  QUICK_LANGUAGES,
  sourceText,
  type AssistState,
  type AssistTarget,
  type ChipId,
} from "@/lib/ai/assist-ui";
import { assistAction } from "./ai-actions";

interface AssistApi {
  configured: boolean;
  state: AssistState;
  platforms: AiPlatform[];
  texts: Partial<Record<AssistTarget, string>>;
  /** Boxes that currently exist (the base caption and the open per-platform overrides). */
  boxes: AssistTarget[];
  /** Why the last popover/sheet closed, so focus returns to the textarea after "Use this" and to the AI button otherwise. */
  closeReason: React.RefObject<"apply" | "dismiss">;
  /** Replace a box's text (used by the emoji picker as well as AI results). */
  setText: (target: AssistTarget, value: string) => void;
  openBox: (target: AssistTarget) => void;
  run: (target: AssistTarget, chip: ChipId, extra?: { brief?: string; language?: string }) => Promise<void>;
  apply: (s: Suggestion) => void;
  undo: () => void;
  close: () => void;
}

const Ctx = createContext<AssistApi | null>(null);

export function useAssist(): AssistApi {
  const api = useContext(Ctx);
  if (!api) throw new Error("useAssist must be used inside <AssistProvider>");
  return api;
}

interface ProviderProps {
  configured: boolean;
  platforms: AiPlatform[];
  texts: Partial<Record<AssistTarget, string>>;
  boxes: AssistTarget[];
  setText: (target: AssistTarget, value: string) => void;
  children: React.ReactNode;
}

/**
 * Composer-level assistant state shared by the in-box AI buttons and their popovers (one open at a time).
 * Nothing changes in a caption until `apply` is called from an explicit button press; `undo` restores the previous text.
 */
export function AssistProvider({ configured, platforms, texts, boxes, setText, children }: ProviderProps) {
  const t = useTranslations("assist");
  const tm = useServerMessage();
  const [state, dispatch] = useReducer(assistReducer, initialAssistState);
  const runRef = useRef(0);
  const closeReason = useRef<"apply" | "dismiss">("dismiss");

  const run: AssistApi["run"] = async (target, chip, extra) => {
    if (!configured || runningRequest(state)) return;
    const payload = buildRequest({ chip, target, texts, platforms, brief: extra?.brief, language: extra?.language });
    if (!payload) return;
    const runId = ++runRef.current;
    dispatch({ type: "start", runId, request: { target, chip, action: payload.action, label: chip === "translate" ? (extra?.language?.trim() ? t("translateTo", { language: QUICK_LANGUAGES.find((q) => q.value === extra.language)?.label ?? extra.language.trim() }) : t("chips.translate")) : t(`chips.${chip}`), platform: payload.platform, source: sourceText(target, texts) } });
    try {
      const r = await assistAction(payload);
      if (r.ok) dispatch({ type: "success", runId, target, suggestions: r.suggestions, notice: r.notice });
      else dispatch({ type: "failure", runId, target, error: r.error });
    } catch {
      dispatch({ type: "failure", runId, target, error: tm(AI_MESSAGES.generic) });
    }
  };

  const apply: AssistApi["apply"] = (s) => {
    const req = state.openTarget ? state.boxes[state.openTarget]?.request : undefined;
    if (!req || !boxes.includes(req.target)) return;
    const previous = texts[req.target] ?? "";
    // An empty override box was worked on from the base caption, so appending hashtags starts from that caption (Undo still restores "").
    const { next, verb } = applyResult(req.action, s, sourceText(req.target, texts));
    setText(req.target, next);
    closeReason.current = "apply";
    dispatch({ type: "apply", applied: { target: req.target, previous, result: next, verb } });
  };

  const undo = () => {
    if (!state.applied) return;
    setText(state.applied.target, state.applied.previous);
    dispatch({ type: "undo" });
  };

  const api: AssistApi = {
    configured,
    state,
    platforms,
    texts,
    boxes,
    closeReason,
    setText,
    openBox: (target) => {
      closeReason.current = "dismiss";
      dispatch({ type: "open", target });
    },
    run,
    apply,
    undo,
    close: () => dispatch({ type: "close" }),
  };
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
