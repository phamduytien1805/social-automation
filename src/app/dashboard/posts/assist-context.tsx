"use client";

import { createContext, useContext, useReducer, useRef } from "react";
import { AI_MESSAGES, type AiPlatform, type Suggestion } from "@/lib/ai/assist";
import {
  applyResult,
  assistReducer,
  buildRequest,
  initialAssistState,
  requestLabel,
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
  open: AssistTarget[];
  run: (target: AssistTarget, chip: ChipId, extra?: { brief?: string; language?: string }) => Promise<void>;
  apply: (s: Suggestion) => void;
  undo: () => void;
  setView: (view: AssistState["view"]) => void;
  closeSheet: () => void;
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
  open: AssistTarget[];
  setText: (target: AssistTarget, value: string) => void;
  children: React.ReactNode;
}

/**
 * Composer-level assistant state shared by the action bars (under each caption box) and the suggestions tab / sheet.
 * Nothing changes in a caption until `apply` is called from an explicit button press; `undo` restores the previous text.
 */
export function AssistProvider({ configured, platforms, texts, open, setText, children }: ProviderProps) {
  const [state, dispatch] = useReducer(assistReducer, initialAssistState);
  const runRef = useRef(0);

  const run: AssistApi["run"] = async (target, chip, extra) => {
    if (!configured || state.phase === "running") return;
    const payload = buildRequest({ chip, target, texts, platforms, brief: extra?.brief, language: extra?.language });
    if (!payload) return;
    const runId = ++runRef.current;
    dispatch({ type: "start", runId, request: { target, chip, action: payload.action, label: requestLabel(chip, extra?.language), platform: payload.platform } });
    try {
      const r = await assistAction(payload);
      if (r.ok) dispatch({ type: "success", runId, suggestions: r.suggestions, notice: r.notice });
      else dispatch({ type: "failure", runId, error: r.error });
    } catch {
      dispatch({ type: "failure", runId, error: AI_MESSAGES.generic });
    }
  };

  const apply: AssistApi["apply"] = (s) => {
    const req = state.request;
    if (!req || !open.includes(req.target)) return;
    const previous = texts[req.target] ?? "";
    // An empty override box was worked on from the base caption, so appending hashtags starts from that caption (Undo still restores "").
    const { next, verb } = applyResult(req.action, s, sourceText(req.target, texts));
    setText(req.target, next);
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
    open,
    run,
    apply,
    undo,
    setView: (view) => dispatch({ type: "setView", view }),
    closeSheet: () => dispatch({ type: "closeSheet" }),
  };
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
