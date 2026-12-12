"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { EmojiPicker, type SkinTone } from "frimousse";
import { parseRecent, pushRecent } from "@/lib/emoji";

const RECENT_KEY = "composer.emoji.recent";
const TONE_KEY = "composer.emoji.tone";
const TONES: SkinTone[] = ["none", "light", "medium-light", "medium", "medium-dark", "dark"];

function readRecent(): string[] {
  try {
    return parseRecent(localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}
function readTone(): SkinTone {
  try {
    const t = localStorage.getItem(TONE_KEY);
    return TONES.find((x) => x === t) ?? "none";
  } catch {
    return "none";
  }
}

const cell = "flex size-9 cursor-pointer items-center justify-center rounded-md text-xl transition-colors duration-150 outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring data-active:bg-surface-2";

/** Lazily loaded (next/dynamic) emoji picker body: recents, search, categories, skin tone. Data is self-hosted under /emojibase. */
export default function EmojiPickerBody({ onPick, columns = 8 }: { onPick: (emoji: string) => void; columns?: number }) {
  const t = useTranslations("emoji");
  const locale = useLocale();
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [tone, setTone] = useState<SkinTone>(readTone);

  const pick = (emoji: string) => {
    const next = pushRecent(recent, emoji);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable: recents just do not persist */
    }
    onPick(emoji);
  };

  return (
    <div className="flex flex-col">
      {recent.length > 0 && (
        <div className="border-b border-border px-3 py-2">
          <p className="type-eyebrow mb-1">{t("recent")}</p>
          <div className="flex flex-wrap gap-0.5">
            {recent.map((e) => (
              <button key={e} type="button" className={cell} aria-label={t("insert", { emoji: e })} onClick={() => pick(e)}>{e}</button>
            ))}
          </div>
        </div>
      )}
      <EmojiPicker.Root
        className="flex h-72 flex-col"
        locale={locale}
        columns={columns}
        skinTone={tone}
        emojibaseUrl="/emojibase"
        onEmojiSelect={({ emoji }) => pick(emoji)}
      >
        <div className="flex items-center gap-2 border-b border-border p-2">
          <EmojiPicker.Search
            autoFocus
            aria-label={t("search")}
            placeholder={t("search")}
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
            className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            type="button"
            className={cell}
            aria-label={t("skinTone", { tone: t(`tones.${tone}`) })}
            onClick={() => {
              const next = TONES[(TONES.indexOf(tone) + 1) % TONES.length];
              setTone(next);
              try {
                localStorage.setItem(TONE_KEY, next);
              } catch {
                /* ignore */
              }
            }}
          >
            <EmojiPicker.SkinTone>{({ skinToneVariations }) => <span aria-hidden>{skinToneVariations.find((v) => v.skinTone === tone)?.emoji ?? "✋"}</span>}</EmojiPicker.SkinTone>
          </button>
        </div>
        <EmojiPicker.Viewport className="relative min-h-0 flex-1 outline-none">
          <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{t("loading")}</EmojiPicker.Loading>
          <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{t("empty")}</EmojiPicker.Empty>
          <EmojiPicker.List
            className="select-none pb-2"
            components={{
              CategoryHeader: ({ category, ...props }) => (
                <div {...props} className="type-eyebrow bg-background px-3 py-1.5">{category.label}</div>
              ),
              Row: ({ children, ...props }) => <div {...props} className="scroll-my-1 px-2">{children}</div>,
              Emoji: ({ emoji, ...props }) => (
                <button {...props} className={cell}>{emoji.emoji}</button>
              ),
            }}
          />
        </EmojiPicker.Viewport>
      </EmojiPicker.Root>
    </div>
  );
}
