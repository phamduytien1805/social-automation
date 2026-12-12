"use client";

import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, ChevronUp, CircleAlert, Copy, Languages, Loader2, PenLine, Smile, Sparkles, Undo2, X } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useServerMessage } from "@/i18n/client";
import { formatNumber } from "@/i18n/format";
import { AI_LIMITS, AI_MESSAGES, type AiPlatform, type Suggestion } from "@/lib/ai/assist";
import {
  chipAvailable,
  chipDisabledReason,
  QUICK_LANGUAGES,
  runningRequest,
  visibleResult,
  type AssistTarget,
  type ChipId,
} from "@/lib/ai/assist-ui";
import { insertAtCaret } from "@/lib/emoji";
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

function LoadingEmoji() {
  const t = useTranslations("assist");
  return <p className="flex h-72 items-center justify-center text-sm text-muted-foreground">{t("emojiLoading")}</p>;
}

const EmojiPickerBody = dynamic(() => import("./emoji-picker"), {
  ssr: false,
  loading: () => <LoadingEmoji />,
});

const ICON_BUTTON =
  "absolute top-1 inline-flex size-10 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** Emoji button + picker (popover on desktop, bottom sheet below md) that inserts at the textarea caret. */
function EmojiControl({ target, wrap }: { target: AssistTarget; wrap: React.RefObject<HTMLDivElement | null> }) {
  const t = useTranslations("assist");
  const locale = useLocale();
  const targetLabel = t(`targets.${target}`);
  const { setText } = useAssist();
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const caret = useRef<{ start: number; end: number } | null>(null);
  const restore = useRef<number | null>(null);
  const subject = targetLabel.toLocaleLowerCase(locale);
  const textarea = () => wrap.current?.querySelector("textarea") ?? null;

  const onOpenChange = (o: boolean) => {
    if (o) {
      const ta = textarea();
      // A blurred textarea keeps its selection; fall back to the end of the text.
      caret.current = ta ? { start: ta.selectionStart, end: ta.selectionEnd } : null;
      restore.current = null;
    }
    setOpen(o);
  };
  const pick = (emoji: string) => {
    const ta = textarea();
    if (!ta) return;
    const sel = caret.current ?? { start: ta.value.length, end: ta.value.length };
    const r = insertAtCaret(ta.value, sel.start, sel.end, emoji, ta.maxLength >= 0 ? ta.maxLength : undefined);
    if (!r) return; // would exceed the caption limit: keep the picker open, change nothing
    setText(target, r.value);
    caret.current = { start: r.caret, end: r.caret };
    restore.current = r.caret;
    setOpen(false);
  };
  const onCloseAutoFocus = (e: Event) => {
    const c = restore.current;
    if (c === null) return; // dismissed: focus goes back to the emoji button
    e.preventDefault();
    restore.current = null;
    requestAnimationFrame(() => {
      const ta = textarea();
      ta?.focus();
      ta?.setSelectionRange(c, c);
    });
  };

  const button = (
    <button type="button" aria-label={t("insertEmojiIn", { subject })} aria-haspopup="dialog" onClick={mobile ? () => onOpenChange(true) : undefined} className={cn(ICON_BUTTON, "right-11", open && "bg-surface-2 text-foreground")}>
      <Smile aria-hidden className="size-4" />
    </button>
  );
  const tip = (trigger: React.ReactNode) => (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent>{t("insertEmoji")}</TooltipContent>
    </Tooltip>
  );

  if (mobile) {
    return (
      <>
        {tip(button)}
        <Sheet open={open} onOpenChange={onOpenChange}>
          <SheetContent side="bottom" showCloseButton={false} className="max-h-[80vh] gap-0" onCloseAutoFocus={onCloseAutoFocus}>
            <SheetTitle className="sr-only">{t("emojiTitle", { target: targetLabel })}</SheetTitle>
            <SheetDescription className="sr-only">{t("emojiDescription")}</SheetDescription>
            <div className="flex items-center justify-between border-b border-border py-2 pr-2 pl-4">
              <p className="type-label flex items-center gap-1.5"><Smile aria-hidden className="size-3.5" /> {t("emojiTitle", { target: targetLabel })}</p>
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => onOpenChange(false)}><X aria-hidden /><span className="sr-only">{t("emojiClose")}</span></Button>
            </div>
            {open && <EmojiPickerBody onPick={pick} />}
          </SheetContent>
        </Sheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal>
      {tip(<PopoverTrigger asChild>{button}</PopoverTrigger>)}
      <PopoverContent side="bottom" align="end" aria-label={t("emojiTitle", { target: targetLabel })} className="w-84 overflow-hidden p-0" onCloseAutoFocus={onCloseAutoFocus}>
        <EmojiPickerBody onPick={pick} />
      </PopoverContent>
    </Popover>
  );
}

const ONE_CLICK: ChipId[] = ["improve", "shorter", "casual", "professional", "adapt", "hashtags"];

function SuggestionItem({ s, index, platforms, hashtagsOnly, onUse }: { s: Suggestion; index: number; platforms: AiPlatform[]; hashtagsOnly: boolean; onUse: () => void }) {
  const t = useTranslations("assist");
  const tm = useServerMessage();
  const locale = useLocale();
  const [copied, setCopied] = useState(false);
  const tags = s.hashtags.join(" ");
  const tagsOnly = hashtagsOnly || !s.caption;
  const measured = tagsOnly ? null : s.caption;
  const problems = measured ? validateCaption({ caption: measured, hasImage: true, platforms }) : [];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(tagsOnly ? tags : [s.caption, ...(s.caption.includes("#") || !tags ? [] : [tags])].join("\n\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <li className="space-y-2 border border-border bg-background p-3">
      <p className="type-eyebrow">{t("suggestion", { n: index + 1 })}</p>
      {s.caption && <p className="text-sm break-words whitespace-pre-wrap">{s.caption}</p>}
      {(tagsOnly || (s.hashtags.length > 0 && !s.caption.includes("#"))) && tags && <p className="text-sm break-words text-muted-foreground">{tags}</p>}
      {s.note && <p className="type-meta">{s.note}</p>}
      {measured && (
        <div className="space-y-0.5">
          {platforms.map((p) => {
            const c = charStat(p, measured);
            return (
              <p key={p} className={cn("tabular text-xs", c.over ? "font-medium text-danger" : "text-muted-foreground")}>
                {c.over && <CircleAlert aria-hidden className="mr-1 inline size-3.5 align-text-bottom" />}
                {p[0].toUpperCase() + p.slice(1)}: {formatNumber(locale, c.count)} / {formatNumber(locale, c.limit)}
                {p === "instagram" && ` · ${t("hashtagMeter", { count: hashtagStat(measured).count, limit: hashtagStat(measured).limit })}`}
              </p>
            );
          })}
          {problems.length > 0 && <p className="text-xs text-danger">{problems.map((m) => tm(m)).join(" ")}</p>}
        </div>
      )}
      {!measured && tags && <p className="type-meta">{t("hashtagCount", { count: s.hashtags.length })}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={onUse}>{tagsOnly ? t("addHashtags") : t("useThis")}</Button>
        <Button type="button" size="sm" variant="outline" onClick={copy}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? t("copied") : t("copy")}
        </Button>
      </div>
    </li>
  );
}

/** Popover / sheet body: options on top, results below. */
function AssistPanel({ target, onClose }: { target: AssistTarget; onClose: () => void }) {
  const t = useTranslations("assist");
  const tm = useServerMessage();
  const uid = useId();
  const { state, platforms, texts, run, apply } = useAssist();
  const [translateOpen, setTranslateOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [language, setLanguage] = useState("");
  const [brief, setBrief] = useState("");
  const [optionsOpen, setOptionsOpen] = useState<boolean | null>(null);

  const subject = t(`targets.${target}`);
  const current = texts[target] ?? "";
  const box = visibleResult(state, target, current);
  const busy = !!runningRequest(state);
  const runningChip = box?.phase === "running" ? box.request.chip : null;
  const hasResult = !!box && box.phase !== "error";
  const optionsShown = optionsOpen ?? !hasResult;
  const base = { target, texts, platforms };
  const reason = (chip: ChipId, extra?: { brief?: string; language?: string }) => chipDisabledReason({ chip, ...base, ...extra });
  const noText = !!reason("improve");

  const go = (chip: ChipId, extra?: { brief?: string; language?: string }) => {
    setOptionsOpen(false);
    void run(target, chip, extra);
  };
  const inputKey = (e: React.KeyboardEvent<HTMLInputElement>, fn: () => void) => {
    if (e.key === "Enter") {
      e.preventDefault(); // never submit the composer <form>
      fn();
    }
  };
  const optionBtn = (chip: ChipId, onClick: () => void, extra?: { icon?: React.ReactNode; expanded?: boolean; always?: boolean }) => (
    <Button
      key={chip}
      type="button"
      size="sm"
      variant="outline"
      className="justify-start"
      disabled={busy || (!extra?.always && noText)}
      aria-expanded={extra?.expanded}
      aria-busy={runningChip === chip || undefined}
      onClick={onClick}
    >
      {runningChip === chip ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : extra?.icon}
      {t(`chips.${chip}`)}
      {runningChip === chip && <span className="sr-only"> {t("working")}</span>}
    </Button>
  );

  const targetPlatforms: AiPlatform[] = target === "base" ? platforms : [target];

  return (
    <div className="flex max-h-[inherit] min-h-0 flex-col" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }}>
      <div className="flex items-center justify-between gap-2 border-b border-border py-2 pr-2 pl-4">
        <p className="type-label flex items-center gap-1.5"><Sparkles aria-hidden className="size-3.5" /> {t("panelTitle", { subject })}</p>
        <Button type="button" variant="ghost" size="icon-sm" onClick={onClose}><X aria-hidden /><span className="sr-only">{t("close")}</span></Button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {hasResult && (
          <div className="flex items-center justify-between gap-2">
            <p className="type-meta truncate">{t("last", { label: box.request.label })}</p>
            <Button type="button" size="sm" variant="ghost" aria-expanded={optionsShown} aria-controls={`${uid}-options`} onClick={() => setOptionsOpen(!optionsShown)}>
              {t("otherOptions")} {optionsShown ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
            </Button>
          </div>
        )}

        {optionsShown && (
          <div id={`${uid}-options`} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {ONE_CLICK.filter((c) => chipAvailable(c, target, platforms)).map((c) => optionBtn(c, () => go(c)))}
              {optionBtn("translate", () => { setTranslateOpen((o) => !o); setBriefOpen(false); }, { icon: <Languages aria-hidden />, expanded: translateOpen })}
              {optionBtn("brief", () => { setBriefOpen((o) => !o); setTranslateOpen(false); }, { icon: <PenLine aria-hidden />, expanded: briefOpen, always: true })}
            </div>
            {noText && !briefOpen && <p className="type-meta">{t("writeFirst")}</p>}

            {translateOpen && (
              <div role="group" aria-label={t("translateGroup")} className="space-y-2 border border-border bg-surface-2 p-3">
                <Label htmlFor={`${uid}-lang`}>{t("translateLabel")}</Label>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_LANGUAGES.map((l) => (
                    <Button key={l.value} type="button" size="sm" variant="outline" disabled={busy || noText} onClick={() => go("translate", { language: l.value })}>{l.label}</Button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Input
                    id={`${uid}-lang`}
                    autoFocus
                    value={language}
                    maxLength={AI_LIMITS.language}
                    placeholder={t("languagePlaceholder")}
                    onChange={(e) => setLanguage(e.target.value)}
                    onKeyDown={(e) => inputKey(e, () => { if (!busy && !reason("translate", { language })) go("translate", { language }); })}
                  />
                  <Button type="button" size="sm" className="h-10 shrink-0" disabled={busy || !!reason("translate", { language })} onClick={() => go("translate", { language })}>{t("chips.translate")}</Button>
                </div>
              </div>
            )}

            {briefOpen && (
              <div role="group" aria-label={t("briefGroup")} className="space-y-2 border border-border bg-surface-2 p-3">
                <Label htmlFor={`${uid}-brief`}>{t("briefLabel")}</Label>
                <Textarea
                  id={`${uid}-brief`}
                  autoFocus
                  rows={3}
                  maxLength={AI_LIMITS.brief}
                  value={brief}
                  placeholder={t("briefPlaceholder")}
                  onChange={(e) => setBrief(e.target.value)}
                />
                <div className="flex items-center gap-3">
                  <Button type="button" size="sm" disabled={busy || !!reason("brief", { brief })} onClick={() => go("brief", { brief })}>{t("generate")}</Button>
                  <span className="type-meta">{t("briefOnly")}</span>
                </div>
              </div>
            )}
          </div>
        )}

        <div role="status" aria-live="polite" className="space-y-3" aria-busy={box?.phase === "running"}>
          <p className="sr-only">{!box ? "" : box.phase === "running" ? t("announceRunning") : box.phase === "error" ? t("announceError", { error: tm(box.error ?? "failed") }) : t("announceReady", { n: box.suggestions.length })}</p>
          {box?.phase === "running" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> {t("workingOn")}
            </p>
          )}
          {box?.phase === "error" && box.error && <Notice tone="error">{tm(box.error)}</Notice>}
          {box?.phase === "done" && (
            <>
              {box.notice && <Notice>{tm(box.notice)}</Notice>}
              <ol className="space-y-3">
                {box.suggestions.map((s, i) => (
                  <SuggestionItem key={`${box.runId}-${i}`} s={s} index={i} platforms={targetPlatforms} hashtagsOnly={box.request.action === "hashtags"} onUse={() => apply(s)} />
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A caption box with the AI button in its top-right corner. The child is the textarea (it gets right padding via the
 * wrapper's `[&_textarea]:pr-24`, room for the emoji and AI buttons). Desktop: popover anchored to the button. Below md: the same panel in a bottom sheet.
 */
export function AssistField({ target, children }: { target: AssistTarget; children: React.ReactNode }) {
  const t = useTranslations("assist");
  const tm = useServerMessage();
  const locale = useLocale();
  const { configured, state, boxes, closeReason, openBox, close } = useAssist();
  const mobile = useIsMobile();
  const wrap = useRef<HTMLDivElement>(null);
  const subject = t(`targets.${target}`).toLocaleLowerCase(locale);
  const open = configured && state.openTarget === target && boxes.includes(target);
  const working = open ? false : state.boxes[target]?.phase === "running";

  const onOpenChange = (o: boolean) => (o ? openBox(target) : close());
  const onCloseAutoFocus = (e: Event) => {
    if (closeReason.current === "apply") {
      e.preventDefault();
      wrap.current?.querySelector("textarea")?.focus();
    }
  };

  const button = (
    <button
      type="button"
      aria-label={t("buttonFor", { subject })}
      aria-disabled={!configured || undefined}
      aria-busy={working || undefined}
      aria-haspopup="dialog"
      onClick={mobile ? () => configured && openBox(target) : undefined}
      className={cn(
        ICON_BUTTON,
        "right-1",
        !configured && "cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted-foreground",
        open && "bg-surface-2 text-foreground",
      )}
    >
      {working ? <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
    </button>
  );
  const tip = (trigger: React.ReactNode) => (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent>{configured ? t("buttonFor", { subject }) : tm(AI_MESSAGES.notConfigured)}</TooltipContent>
    </Tooltip>
  );

  return (
    <div ref={wrap} className="relative [&_textarea]:pr-24">
      {children}
      <EmojiControl target={target} wrap={wrap} />
      {!configured || mobile ? (
        <>
          {tip(button)}
          {configured && (
            <Sheet open={open} onOpenChange={onOpenChange}>
              <SheetContent side="bottom" showCloseButton={false} className="max-h-[70vh] gap-0" onCloseAutoFocus={onCloseAutoFocus}>
                <SheetTitle className="sr-only">{t("panelTitle", { subject: t(`targets.${target}`) })}</SheetTitle>
                <SheetDescription className="sr-only">{t("sheetDescription")}</SheetDescription>
                <AssistPanel target={target} onClose={close} />
              </SheetContent>
            </Sheet>
          )}
        </>
      ) : (
        <Popover open={open} onOpenChange={onOpenChange} modal>
          {tip(<PopoverTrigger asChild>{button}</PopoverTrigger>)}
          <PopoverContent side="bottom" align="end" aria-label={t("panelTitle", { subject: t(`targets.${target}`) })} className="flex max-h-[min(70vh,var(--radix-popover-content-available-height))] flex-col overflow-hidden p-0" onCloseAutoFocus={onCloseAutoFocus}>
            <AssistPanel target={target} onClose={close} />
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

/** The "Applied · Undo" strip under a caption box (only while the box still holds the applied text). */
export function AppliedBar({ target }: { target: AssistTarget }) {
  const t = useTranslations("assist");
  const { state, texts, undo } = useAssist();
  const a = state.applied;
  if (!a || a.target !== target || (texts[target] ?? "") !== a.result) return null;
  return (
    <p role="status" className="flex items-center gap-3 border-l-2 border-success bg-surface-2 py-1.5 pl-3 text-sm">
      <span>{t("applied", { verb: a.verb === "Replaced" ? t("verbReplaced") : t("verbHashtags") })}</span>
      <Button type="button" size="sm" variant="ghost" onClick={undo}><Undo2 aria-hidden /> {t("undo")}</Button>
    </p>
  );
}
