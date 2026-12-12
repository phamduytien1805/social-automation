"use client";

import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Library, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AssistTarget } from "@/lib/ai/assist-ui";
import { replaceRange } from "@/lib/dom-text";
import { SNIPPET_LIMITS, type Snippet, type SnippetKind } from "@/lib/snippets";
import { planSnippetInsert } from "@/lib/tags";
import { cn } from "@/lib/utils";
import { ICON_BUTTON } from "./caption-ui";
import { SnippetForm, SnippetList } from "./snippet-panel";
import { useSnippets } from "./snippets-context";

const onlyHashtags = (s: string) => s.trim().length > 0 && s.trim().split(/\s+/).every((w) => w.startsWith("#"));

/** Snippet button + popover for one caption box. Inserts at the caret of THAT box and returns focus to it. */
export function SnippetControl({ target, wrap }: { target: AssistTarget; wrap: React.RefObject<HTMLDivElement | null> }) {
  const t = useTranslations("snippets");
  const ta = useTranslations("assist");
  const locale = useLocale();
  const api = useSnippets();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sel, setSel] = useState<{ start: number; end: number; text: string } | null>(null);
  const pending = useRef<Snippet | null>(null);
  const subject = ta(`targets.${target}`).toLocaleLowerCase(locale);
  const textarea = () => wrap.current?.querySelector("textarea") ?? null;
  if (!api) return null;

  const onOpenChange = (o: boolean) => {
    if (o) {
      const el = textarea();
      if (el) {
        const start = el.selectionStart;
        const end = el.selectionEnd;
        setSel({ start, end, text: start !== end ? el.value.slice(start, end) : el.value });
      } else setSel(null);
      pending.current = null;
      setSaving(false);
    }
    setOpen(o);
  };

  const pick = (s: Snippet) => {
    pending.current = s;
    setOpen(false);
  };

  const onCloseAutoFocus = (e: Event) => {
    const s = pending.current;
    pending.current = null;
    const el = textarea();
    if (!s || !el) return; // dismissed: focus goes back to the snippet button
    e.preventDefault();
    const range = sel ?? { start: el.value.length, end: el.value.length };
    const start = Math.min(range.start, el.value.length);
    const end = Math.min(range.end, el.value.length);
    const plan = planSnippetInsert(el.value, start, end, s.kind, s.body);
    if (!plan) {
      el.focus();
      toast.info(t("nothingNew"));
      return;
    }
    if (el.maxLength >= 0 && el.value.length - (end - start) + plan.text.length > el.maxLength) {
      el.focus();
      toast.error(t("tooLong"));
      return;
    }
    replaceRange(el, start, end, plan.text);
    api.markUsed(s.id);
    if (plan.skipped > 0) toast.info(t("skipped", { count: plan.skipped }));
  };

  const prefill = sel?.text.slice(0, SNIPPET_LIMITS.bodyMax) ?? "";
  const defaultKind: SnippetKind = onlyHashtags(prefill) ? "hashtags" : "snippet";
  const label = t("buttonFor", { subject });

  return (
    <Popover open={open} onOpenChange={onOpenChange} modal>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button type="button" aria-label={label} aria-haspopup="dialog" className={cn(ICON_BUTTON, "right-21", open && "bg-surface-2 text-foreground")}>
              <Library aria-hidden className="size-4" />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("tooltip")}</TooltipContent>
      </Tooltip>
      <PopoverContent side="bottom" align="end" aria-label={t("title", { subject })} className="flex max-h-[min(70vh,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden p-0" onCloseAutoFocus={onCloseAutoFocus}>
        <div className="flex items-center justify-between gap-2 border-b border-border py-2 pr-2 pl-4">
          <p className="type-label flex items-center gap-1.5"><Library aria-hidden className="size-3.5" /> {t("title", { subject })}</p>
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => setOpen(false)}><X aria-hidden /><span className="sr-only">{t("close")}</span></Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {saving ? (
            <SnippetForm
              key={prefill}
              initial={{ kind: defaultKind, name: "", body: prefill }}
              submitLabel={t("saveSnippet")}
              onCancel={() => setSaving(false)}
              onSubmit={async (input) => {
                const err = await api.create(input);
                if (!err) {
                  setSaving(false);
                  toast.success(t("saved", { name: input.name }));
                }
                return err;
              }}
            />
          ) : (
            <Button type="button" size="sm" variant="outline" className="justify-start" disabled={!prefill.trim()} onClick={() => setSaving(true)}>
              {sel && sel.start !== sel.end ? t("saveSelection") : t("saveWhole")}
            </Button>
          )}
          <SnippetList onPick={pick} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
