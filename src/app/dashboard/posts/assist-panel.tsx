"use client";

import { useId, useState, useTransition } from "react";
import { CircleAlert, Sparkles, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PLATFORM_NAME } from "@/components/platform-icon";
import {
  ACTION_LABEL,
  AI_ACTIONS,
  AI_LIMITS,
  AI_MESSAGES,
  AI_PLATFORMS,
  AI_TONES,
  assistInputSchema,
  TONE_LABEL,
  type AiAction,
  type AiPlatform,
  type AiTone,
  type Suggestion,
} from "@/lib/ai/assist";
import { validateCaption } from "@/lib/validation/caption";
import { assistAction } from "./ai-actions";

interface Props {
  /** Accessible name of the caption this panel works on, e.g. "main caption" or "Instagram caption". */
  subject: string;
  /** Fixed platform (per-platform override panel). Absent = base caption, the platform is chosen in the panel. */
  platform?: AiPlatform;
  /** Current text of the caption box. */
  text: string;
  /** What to work on when the box is empty (an override box falls back to the base caption). */
  fallbackText?: string;
  /** Replaces the caption box content. Only ever called from an explicit button press. */
  onApply: (next: string) => void;
  configured: boolean;
}

function issuesFor(text: string, platform: AiPlatform | undefined) {
  return validateCaption({ caption: text, hasImage: true, platforms: platform ? [platform] : [] });
}

/**
 * "Assist" for one caption. Results are suggestions only: nothing changes until the user presses Replace / Add to end, and
 * the previous text is kept for one-step Undo. Results are announced through an aria-live region.
 */
export function AssistPanel({ subject, platform: fixedPlatform, text, fallbackText, onApply, configured }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<AiAction>("rewrite");
  const [brief, setBrief] = useState("");
  const [tone, setTone] = useState<AiTone>("same");
  const [language, setLanguage] = useState("");
  const [picked, setPicked] = useState<AiPlatform | "">("");
  const [pending, startTransition] = useTransition();
  const [suggestions, setSuggestions] = useState<{ action: AiAction; platform?: AiPlatform; list: Suggestion[]; notice?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ previous: string } | null>(null);

  const platform = fixedPlatform ?? (picked || undefined);
  const payload = { action, platform, text: text.trim() ? text : (fallbackText ?? ""), brief, tone, language };
  const valid = assistInputSchema.safeParse(payload);
  const hint = !valid.success ? valid.error.issues[0]?.message : null;

  const run = () => {
    if (!configured || pending || !valid.success) return;
    setError(null);
    setSuggestions(null);
    startTransition(async () => {
      try {
        const r = await assistAction(payload);
        if (r.ok) setSuggestions({ action, platform, list: r.suggestions, notice: r.notice });
        else setError(r.error);
      } catch {
        setError(AI_MESSAGES.generic);
      }
    });
  };

  const apply = (next: string) => {
    setUndo({ previous: text });
    onApply(next);
  };
  const append = (extra: string) => apply(text.trim() ? `${text.replace(/\s+$/, "")}\n\n${extra}` : extra);

  return (
    <div className="border-l-2 border-border pl-3">
      <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls={`${uid}-panel`} onClick={() => setOpen((o) => !o)}>
        <Sparkles aria-hidden /> Assist<span className="sr-only"> for the {subject}</span>
      </Button>
      {open && (
        <div id={`${uid}-panel`} role="group" aria-label={`AI assist for the ${subject}`} className="mt-2 space-y-4">
          {!configured ? (
            <p className="text-sm text-muted-foreground">{AI_MESSAGES.notConfigured}</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={`${uid}-action`}>What should it do?</Label>
                  <Select id={`${uid}-action`} value={action} onChange={(e) => setAction(e.target.value as AiAction)}>
                    {AI_ACTIONS.map((a) => <option key={a} value={a}>{ACTION_LABEL[a]}</option>)}
                  </Select>
                </div>
                {!fixedPlatform && (
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${uid}-platform`}>Platform</Label>
                    <Select id={`${uid}-platform`} value={picked} onChange={(e) => setPicked(e.target.value as AiPlatform | "")}>
                      {action !== "adapt" && <option value="">Any platform</option>}
                      {action === "adapt" && <option value="" disabled>Choose a platform</option>}
                      {AI_PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_NAME[p]}</option>)}
                    </Select>
                  </div>
                )}
                {action === "rewrite" && (
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${uid}-tone`}>Tone</Label>
                    <Select id={`${uid}-tone`} value={tone} onChange={(e) => setTone(e.target.value as AiTone)}>
                      {AI_TONES.map((t) => <option key={t} value={t}>{TONE_LABEL[t]}</option>)}
                    </Select>
                  </div>
                )}
                {action === "translate" && (
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${uid}-language`}>Target language</Label>
                    <Input id={`${uid}-language`} value={language} maxLength={AI_LIMITS.language} placeholder="e.g. Vietnamese" onChange={(e) => setLanguage(e.target.value)} />
                  </div>
                )}
              </div>
              {action === "generate" && (
                <div className="grid gap-1.5">
                  <Label htmlFor={`${uid}-brief`}>Short brief</Label>
                  <Textarea id={`${uid}-brief`} rows={2} maxLength={AI_LIMITS.brief} value={brief} placeholder="What is the post about? Audience, offer, link, mood…" onChange={(e) => setBrief(e.target.value)} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" size="sm" onClick={run} disabled={pending || !valid.success}>{pending ? "Working…" : "Get suggestions"}</Button>
                {hint && <span className="type-meta">{hint}</span>}
                {undo && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => { onApply(undo.previous); setUndo(null); }}>
                    <Undo2 aria-hidden /> Undo last change
                  </Button>
                )}
              </div>
              <p className="type-meta">The text in this box{action === "generate" ? " is not sent; only your brief is" : " and your brand voice (Settings) are sent"} to the AI service (OpenRouter) to produce suggestions. Nothing changes until you choose one.</p>
            </>
          )}

          <div aria-live="polite" aria-busy={pending} className="space-y-3">
            {pending && <p className="type-meta">Working on suggestions…</p>}
            {error && (
              <p role="alert" className="flex items-start gap-2 text-sm text-danger">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> <span className="text-foreground">{error}</span>
              </p>
            )}
            {suggestions && (
              <>
                <p className="type-meta">{suggestions.list.length} suggestion{suggestions.list.length === 1 ? "" : "s"}. Review, then choose.</p>
                {suggestions.notice && <p className="type-meta text-foreground">{suggestions.notice}</p>}
                <ol className="space-y-3">
                  {suggestions.list.map((s, i) => {
                    const tags = s.hashtags.join(" ");
                    const problems = s.caption ? issuesFor(s.caption, suggestions.platform) : [];
                    return (
                      <li key={i} className="space-y-2 border border-border bg-surface-2 p-3">
                        <p className="type-eyebrow">Suggestion {i + 1}</p>
                        {s.caption && <p className="text-sm whitespace-pre-wrap">{s.caption}</p>}
                        {!s.caption && tags && <p className="text-sm break-words">{tags}</p>}
                        {s.note && <p className="type-meta">{s.note}</p>}
                        {problems.length > 0 && (
                          <p className="flex items-start gap-1.5 text-[13px] text-danger">
                            <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" /> <span className="text-foreground">Over the limit: {problems.join(" ")}</span>
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {s.caption && <Button type="button" size="sm" variant="outline" onClick={() => apply(s.caption)}>Replace caption</Button>}
                          {s.caption && <Button type="button" size="sm" variant="outline" onClick={() => append(s.caption)}>Add to end</Button>}
                          {!s.caption && tags && <Button type="button" size="sm" variant="outline" onClick={() => append(tags)}>Add hashtags to end</Button>}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
