"use client";

import { useId, useRef, useState } from "react";
import { Languages, Loader2, PenLine, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AI_LIMITS, AI_MESSAGES } from "@/lib/ai/assist";
import { CHIP_LABEL, chipAvailable, chipDisabledReason, QUICK_LANGUAGES, TARGET_LABEL, type AssistTarget, type ChipId } from "@/lib/ai/assist-ui";
import { useAssist } from "./assist-context";

const ONE_CLICK: ChipId[] = ["improve", "shorter", "casual", "professional", "adapt", "hashtags"];

/**
 * One-click AI actions attached to a caption box. Chips run immediately; "Translate" and "Write from brief" open a small
 * panel below the row (not a floating popover, so the horizontally scrolling row never clips it).
 */
export function AssistBar({ target }: { target: AssistTarget }) {
  const uid = useId();
  const { configured, state, platforms, texts, run, undo } = useAssist();
  const [panel, setPanel] = useState<"translate" | "brief" | null>(null);
  const [language, setLanguage] = useState("");
  const [brief, setBrief] = useState("");
  const translateBtn = useRef<HTMLButtonElement>(null);
  const briefBtn = useRef<HTMLButtonElement>(null);

  const subject = TARGET_LABEL[target].toLowerCase();
  if (!configured) return <p className="type-meta">{AI_MESSAGES.notConfigured}</p>;

  const running = state.phase === "running";
  const base = { target, texts, platforms };
  const reason = (chip: ChipId, extra?: { brief?: string; language?: string }) => chipDisabledReason({ chip, ...base, ...extra });
  const isRunning = (chip: ChipId) => running && state.request?.target === target && state.request.chip === chip;
  const closePanel = (restore?: boolean) => {
    const was = panel;
    setPanel(null);
    if (restore) setTimeout(() => (was === "translate" ? translateBtn : briefBtn).current?.focus(), 0);
  };
  const go = (chip: ChipId, extra?: { brief?: string; language?: string }) => {
    setPanel(null);
    void run(target, chip, extra);
  };
  const onPanelKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePanel(true);
    }
  };
  const noText = !!reason("improve");
  const appliedHere = state.applied && state.applied.target === target && (texts[target] ?? "") === state.applied.result ? state.applied : null;

  const chipBtn = (chip: ChipId, onClick: () => void, extra?: { expanded?: boolean; icon?: React.ReactNode; ref?: React.Ref<HTMLButtonElement> }) => (
    <Button
      key={chip}
      ref={extra?.ref}
      type="button"
      size="sm"
      variant="outline"
      className="shrink-0"
      disabled={running || (chip !== "brief" && noText)}
      aria-expanded={extra?.expanded}
      aria-controls={extra?.expanded !== undefined ? `${uid}-${chip}` : undefined}
      aria-busy={isRunning(chip) || undefined}
      onClick={onClick}
    >
      {isRunning(chip) ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : extra?.icon}
      {CHIP_LABEL[chip]}
      {isRunning(chip) && <span className="sr-only"> (working)</span>}
    </Button>
  );

  return (
    <div role="group" aria-label={`AI actions for the ${subject}`} className="space-y-2">
      <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 py-1">
        {ONE_CLICK.filter((c) => chipAvailable(c, target, platforms)).map((c) => chipBtn(c, () => go(c)))}
        {chipBtn("translate", () => setPanel((p) => (p === "translate" ? null : "translate")), { expanded: panel === "translate", icon: <Languages aria-hidden />, ref: translateBtn })}
        {chipBtn("brief", () => setPanel((p) => (p === "brief" ? null : "brief")), { expanded: panel === "brief", icon: <PenLine aria-hidden />, ref: briefBtn })}
      </div>

      {panel === "translate" && (
        <div id={`${uid}-translate`} role="group" aria-label="Translate" onKeyDown={onPanelKey} className="space-y-2 border border-border bg-surface-2 p-3">
          <Label htmlFor={`${uid}-lang`}>Translate to</Label>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_LANGUAGES.map((l) => (
              <Button key={l.value} type="button" size="sm" variant="outline" disabled={running || noText} onClick={() => go("translate", { language: l.value })}>{l.label}</Button>
            ))}
          </div>
          <div className="flex gap-2">
            <Input
              id={`${uid}-lang`}
              autoFocus
              value={language}
              maxLength={AI_LIMITS.language}
              placeholder="Another language, e.g. Français"
              onChange={(e) => setLanguage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault(); // inside the composer <form>: Enter must not submit the post
                  if (!reason("translate", { language })) go("translate", { language });
                }
              }}
            />
            <Button type="button" size="sm" className="h-10 shrink-0" disabled={running || !!reason("translate", { language })} onClick={() => go("translate", { language })}>Translate</Button>
          </div>
        </div>
      )}

      {panel === "brief" && (
        <div id={`${uid}-brief`} role="group" aria-label="Write from brief" onKeyDown={onPanelKey} className="space-y-2 border border-border bg-surface-2 p-3">
          <Label htmlFor={`${uid}-brief-text`}>Short brief</Label>
          <Textarea
            id={`${uid}-brief-text`}
            autoFocus
            rows={3}
            maxLength={AI_LIMITS.brief}
            value={brief}
            placeholder="What is the post about? Audience, offer, link, mood…"
            onChange={(e) => setBrief(e.target.value)}
          />
          <div className="flex items-center gap-3">
            <Button type="button" size="sm" disabled={running || !!reason("brief", { brief })} onClick={() => go("brief", { brief })}>Generate</Button>
            <span className="type-meta">Only the brief is sent, not the caption.</span>
          </div>
        </div>
      )}

      {noText && !panel && <p className="type-meta">Write a caption to use these actions, or choose Write from brief.</p>}

      {appliedHere && (
        <p className="flex items-center gap-3 border-l-2 border-success bg-surface-2 py-1.5 pl-3 text-sm">
          <span>Applied · {appliedHere.verb.toLowerCase()}</span>
          <Button type="button" size="sm" variant="ghost" onClick={undo}><Undo2 aria-hidden /> Undo</Button>
        </p>
      )}
    </div>
  );
}
