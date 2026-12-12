"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { replaceRange } from "@/lib/dom-text";
import { extractHashtags, extractMentions, filterSuggestions, highlightSegments, tokenAtCaret, type TagToken } from "@/lib/tags";
import { cn } from "@/lib/utils";
import { useSnippets } from "./snippets-context";

const BOX = "w-full rounded-md border border-input px-3 py-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap";
const MIN_ROWS = 5;

interface Props extends Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "rows"> {
  value: string;
  onChange: (value: string) => void;
  /** Minimum height in lines (default 5). The box grows with its content up to 60vh, then scrolls. */
  minRows?: number;
}

/**
 * Caption textarea: grows with its content, highlights #hashtags and @mentions through a mirror layer behind a
 * transparent-text textarea (same font, padding and wrapping; scroll synced), and suggests tags from the user's history.
 *
 * IME safety: nothing here ever writes the textarea value while a composition is active (suggestions are paused between
 * compositionstart and compositionend), and inserted suggestions go through the browser's own editing command.
 */
export function CaptionTextarea({ value, onChange, minRows = MIN_ROWS, className, onKeyDown, onSelect, onBlur, onCompositionStart, onCompositionEnd, ...rest }: Props) {
  const t = useTranslations("tags");
  const api = useSnippets();
  const listId = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const [token, setToken] = useState<TagToken | null>(null);
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);

  const segments = useMemo(() => highlightSegments(value), [value]);
  // A trailing line break needs a following character or the mirror collapses its last (empty) line.
  const tail = value.endsWith("\n") ? "​" : "";

  const options = useMemo(() => {
    if (!token || !api?.tags) return [];
    const source = token.kind === "#" ? api.tags.hashtags : api.tags.mentions;
    // Hide tags already in the caption, except the one being typed.
    const others = value.slice(0, token.start) + " " + value.slice(token.end);
    const used = new Set((token.kind === "#" ? extractHashtags(others) : extractMentions(others)).map((x) => x.toLowerCase()));
    return filterSuggestions(source, token.query, 6, used);
  }, [token, api?.tags, value]);
  const open = !!token && options.length > 0 && dismissedAt !== token.start;
  const idx = Math.min(active, Math.max(0, options.length - 1));

  const refresh = () => {
    const el = ref.current;
    if (!el || composing.current) return;
    const tk = el.selectionStart === el.selectionEnd ? tokenAtCaret(el.value, el.selectionStart) : null;
    setToken(tk);
    setActive(0);
    if (!tk) setDismissedAt(null);
    else api?.loadTags();
  };

  const accept = (i: number) => {
    const el = ref.current;
    const opt = options[i];
    if (!el || !opt || !token) return;
    const text = token.kind + opt.tag;
    if (el.maxLength >= 0 && el.value.length - (token.end - token.start) + text.length > el.maxLength) return;
    setDismissedAt(token.start);
    replaceRange(el, token.start, token.end, text);
  };

  const keyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || !open || composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((idx + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault(); // only while the list is open: Enter keeps inserting line breaks otherwise
      accept(idx);
    } else if (e.key === "Escape" && token) {
      e.preventDefault();
      e.stopPropagation();
      setDismissedAt(token.start);
    }
  };

  return (
    <div className="relative">
      <div
        ref={mirror}
        aria-hidden
        data-caption-mirror
        className={cn(BOX, "pointer-events-none min-w-0 overflow-hidden bg-background text-foreground [scrollbar-gutter:stable]", "max-h-[60vh]", className)}
        style={{ minHeight: `calc(${minRows} * 1.625em + 1.25rem + 2px)` }}
      >
        {segments.map((s, i) =>
          s.kind === "plain" ? s.text : <span key={i} className="rounded-sm bg-foreground/10">{s.text}</span>,
        )}
        {tail}
      </div>
      <textarea
        ref={ref}
        data-slot="textarea"
        data-caption-box
        {...rest}
        value={value}
        aria-activedescendant={open ? `${listId}-${idx}` : undefined}
        aria-controls={open ? listId : undefined}
        onChange={(e) => {
          onChange(e.target.value);
          refresh();
        }}
        onSelect={(e) => {
          onSelect?.(e);
          refresh();
        }}
        onScroll={(e) => {
          if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
        }}
        onBlur={(e) => {
          onBlur?.(e);
          setToken(null);
        }}
        onCompositionStart={(e) => {
          onCompositionStart?.(e);
          composing.current = true;
          setToken(null);
        }}
        onCompositionEnd={(e) => {
          onCompositionEnd?.(e);
          composing.current = false;
          refresh();
        }}
        onKeyDown={keyDown}
        className={cn(BOX, "absolute inset-0 h-full resize-none overflow-y-auto bg-transparent text-transparent caret-foreground transition-colors duration-150 outline-none [scrollbar-gutter:stable] placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background", className)}
      />
      {open && (
        <ul id={listId} role="listbox" aria-label={token?.kind === "#" ? t("hashtagsLabel") : t("mentionsLabel")} className="absolute top-full left-0 z-30 mt-1 max-h-60 w-64 max-w-full overflow-y-auto rounded-md border border-border bg-popover py-1 text-popover-foreground">
          {options.map((o, i) => (
            <li
              key={o.tag}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === idx}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => accept(i)}
              onMouseMove={() => setActive(i)}
              className={cn("flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-sm", i === idx && "bg-surface-2")}
            >
              <span className="truncate">{token?.kind}{o.tag}</span>
              <span className="tabular text-xs text-muted-foreground">{o.count}</span>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">{open ? t("announce", { count: options.length }) : ""}</p>
    </div>
  );
}
