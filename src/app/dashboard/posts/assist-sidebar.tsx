"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { Check, CircleAlert, Copy, Loader2, Sparkles } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { AiPlatform, Suggestion } from "@/lib/ai/assist";
import { TARGET_LABEL, type AssistState } from "@/lib/ai/assist-ui";
import { charStat, hashtagStat } from "@/lib/preview";
import { validateCaption } from "@/lib/validation/caption";
import { useAssist } from "./assist-context";

const MOBILE_QUERY = "(max-width: 767px)";
const subscribeMedia = (cb: () => void) => {
  const m = window.matchMedia(MOBILE_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
/** True below the md breakpoint (false on the server and during hydration). */
function useIsMobile() {
  return useSyncExternalStore(subscribeMedia, () => window.matchMedia(MOBILE_QUERY).matches, () => false);
}

function SuggestionCard({ s, index, platforms, hashtagsOnly, canApply, onUse }: { s: Suggestion; index: number; platforms: AiPlatform[]; hashtagsOnly: boolean; canApply: boolean; onUse: () => void }) {
  const [copied, setCopied] = useState(false);
  const tags = s.hashtags.join(" ");
  const text = hashtagsOnly || !s.caption ? tags : s.caption;
  const measured = hashtagsOnly || !s.caption ? null : s.caption;
  const problems = measured ? validateCaption({ caption: measured, hasImage: true, platforms }) : [];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hashtagsOnly || !s.caption ? tags : [s.caption, ...(s.caption.includes("#") || !tags ? [] : [tags])].join("\n\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <li className="space-y-2 border border-border bg-background p-3">
      <p className="type-eyebrow">Suggestion {index + 1}</p>
      {s.caption && <p className="text-sm break-words whitespace-pre-wrap">{s.caption}</p>}
      {(!s.caption || (s.hashtags.length > 0 && !s.caption.includes("#"))) && tags && <p className="text-sm break-words text-muted-foreground">{tags}</p>}
      {s.note && <p className="type-meta">{s.note}</p>}
      {measured && (
        <div className="space-y-0.5">
          {platforms.map((p) => {
            const c = charStat(p, measured);
            return (
              <p key={p} className={cn("tabular text-xs", c.over ? "font-medium text-danger" : "text-muted-foreground")}>
                {c.over && <CircleAlert aria-hidden className="mr-1 inline size-3.5 align-text-bottom" />}
                {p[0].toUpperCase() + p.slice(1)}: {c.count.toLocaleString("en-US")} / {c.limit.toLocaleString("en-US")}
                {p === "instagram" && ` · ${hashtagStat(measured).count}/${hashtagStat(measured).limit} hashtags`}
              </p>
            );
          })}
          {problems.length > 0 && <p className="text-xs text-danger">{problems.join(" ")}</p>}
        </div>
      )}
      {!measured && text && <p className="type-meta">{s.hashtags.length} hashtag{s.hashtags.length === 1 ? "" : "s"}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={onUse} disabled={!canApply}>{hashtagsOnly || !s.caption ? "Add hashtags" : "Use this"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={copy}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </li>
  );
}

/** The results of the last assistant action: loading, error, or the suggestion list for the box it was run on. */
export function SuggestionsView({ headingRef }: { headingRef?: React.Ref<HTMLHeadingElement> }) {
  const { state, platforms, open, apply } = useAssist();
  const req = state.request;
  if (!req) {
    return <p className="type-meta">Use an action under a caption box. Suggestions appear here.</p>;
  }
  const targetPlatforms: AiPlatform[] = req.target === "base" ? platforms : [req.target];
  const canApply = open.includes(req.target);
  return (
    <div className="space-y-3" aria-busy={state.phase === "running"}>
      <div className="space-y-0.5">
        <h3 ref={headingRef} tabIndex={-1} className="type-label outline-none">For: {TARGET_LABEL[req.target]}</h3>
        <p className="type-meta">{req.label}</p>
      </div>
      {state.phase === "running" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Working on suggestions…
        </p>
      )}
      {state.phase === "error" && state.error && <Notice tone="error">{state.error}</Notice>}
      {state.phase === "done" && (
        <>
          {state.notice && <Notice>{state.notice}</Notice>}
          {!canApply && <Notice>The {TARGET_LABEL[req.target].toLowerCase()} box is closed. Copy a suggestion instead.</Notice>}
          <ol className="space-y-3">
            {state.suggestions.map((s, i) => (
              <SuggestionCard key={`${state.runId}-${i}`} s={s} index={i} platforms={targetPlatforms} hashtagsOnly={req.action === "hashtags"} canApply={canApply} onUse={() => apply(s)} />
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

type Tab = AssistState["view"];
const TABS: { id: Tab; label: string }[] = [
  { id: "preview", label: "Preview" },
  { id: "ai", label: "AI suggestions" },
];

/**
 * Right column of the composer. Desktop: tabs "Preview | AI suggestions" (running an action switches to the second, applying
 * switches back). Mobile: only the preview; results open in a bottom sheet. A visually hidden live region announces results.
 */
export function AssistSidebar({ preview }: { preview: React.ReactNode }) {
  const { configured, state, setView, closeSheet } = useAssist();
  const mobile = useIsMobile();
  const sheetTitle = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ preview: null, ai: null });

  const live = <p className="sr-only" role="status" aria-live="polite">{state.announce}</p>;
  if (!configured) return preview;

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setView(TABS[next].id);
    tabRefs.current[TABS[next].id]?.focus();
  };

  if (mobile) {
    return (
      <>
        {live}
        {preview}
        <Sheet open={state.sheetOpen} onOpenChange={(o) => !o && closeSheet()}>
          <SheetContent
            side="bottom"
            className="max-h-[70vh] gap-0"
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              sheetTitle.current?.focus();
            }}
          >
            <SheetHeader className="border-b border-border">
              <SheetTitle ref={sheetTitle} tabIndex={-1} className="outline-none">AI suggestions</SheetTitle>
              <SheetDescription>Review a suggestion, then use it or copy it.</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-4"><SuggestionsView /></div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <div className="space-y-4">
      {live}
      <div role="tablist" aria-label="Preview and AI suggestions" className="flex gap-1 border-b border-border">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[t.id] = el; }}
            id={`assist-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={state.view === t.id}
            aria-controls={`assist-panel-${t.id}`}
            tabIndex={state.view === t.id ? 0 : -1}
            onClick={() => setView(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "-mb-px inline-flex h-9 items-center gap-1.5 border-b-2 px-3 text-sm font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              state.view === t.id ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.id === "ai" && <Sparkles aria-hidden className="size-3.5" />}
            {t.label}
            {t.id === "ai" && state.phase === "done" && <span className="tabular text-xs text-muted-foreground">({state.suggestions.length})</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="assist-panel-preview" aria-labelledby="assist-tab-preview" hidden={state.view !== "preview"}>{preview}</div>
      <div role="tabpanel" id="assist-panel-ai" aria-labelledby="assist-tab-ai" hidden={state.view !== "ai"}><SuggestionsView /></div>
    </div>
  );
}
