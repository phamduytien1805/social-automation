"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, CircleAlert, Eye, MapPin, Video } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { LocalTime } from "@/components/local-time";
import { PLATFORM_NAME, PlatformIcon } from "@/components/platform-icon";
import { formatDuration, facebookGrid } from "@/lib/media/items";
import { locationIdForTarget, shortLocationName, type Location } from "@/lib/location";
import { charStat, hashtagStat } from "@/lib/preview";
import { useServerMessage } from "@/i18n/client";
import { formatNumber } from "@/i18n/format";
import { FB_MIX_MESSAGE, facebookMixViolation } from "@/lib/validation/media-set";
import { cn } from "@/lib/utils";
import { effectiveCaption, type Overrides, type Platform } from "@/lib/validation/composer";
import type { ComposerAccount } from "./composer";

export interface PreviewMedia {
  type: "image" | "video";
  url: string;
  durationMs: number | null;
}

export interface ComposerPreviewProps {
  caption: string;
  overrides: Overrides;
  /** Distinct platforms of the selected accounts. */
  platforms: Platform[];
  /** Selected accounts (name + platform). */
  accounts: ComposerAccount[];
  /** Ready media in publishing order (object URLs or signed URLs). */
  media: PreviewMedia[];
  /** UTC ISO instant of the chosen schedule, if valid. */
  scheduledAtIso: string | null;
  /** Chosen location tag (shown only where the platform will really tag it). */
  location?: Location | null;
}

function Meter({ label, count, limit, over }: { label: string; count: number; limit: number; over: boolean }) {
  const t = useTranslations("preview");
  const locale = useLocale();
  return (
    <p className={cn("tabular flex items-center gap-1.5 text-xs", over ? "font-medium text-danger" : "text-muted-foreground")}>
      {over && <CircleAlert aria-hidden className="size-3.5" />}
      <span>{label} {formatNumber(locale, count)} / {formatNumber(locale, limit)}</span>
      {over && <span>{t("overLimit")}</span>}
    </p>
  );
}

function Clip({ m, className }: { m: PreviewMedia; className?: string }) {
  const t = useTranslations("preview");
  // Muted, user-controlled, never autoplays.
  return <video src={m.url} controls muted playsInline preload="metadata" aria-label={t("videoPreview")} className={cn("border border-border bg-surface-2", className)} />;
}

function Photo({ m, className }: { m: PreviewMedia; className?: string }) {
  const t = useTranslations("preview");
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={m.url} alt={t("imagePreview")} className={cn("border border-border bg-surface-2 object-cover", className)} />;
}

/** Stepper carousel (Instagram / Threads): one slide at a time, prev/next buttons, "n/total" position, swipe on touch. */
function Carousel({ media, slideClass }: { media: PreviewMedia[]; slideClass: string }) {
  const t = useTranslations("preview");
  const [at, setAt] = useState(0);
  const [x0, setX0] = useState<number | null>(null);
  const i = Math.min(at, media.length - 1);
  const m = media[i];
  const go = (d: number) => setAt(Math.max(0, Math.min(media.length - 1, i + d)));
  return (
    <div role="group" aria-roledescription="carousel" aria-label={t("carousel")} className="space-y-2">
      <div
        className="relative"
        onTouchStart={(e) => setX0(e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (x0 !== null && Math.abs(e.changedTouches[0].clientX - x0) > 40) go(e.changedTouches[0].clientX < x0 ? 1 : -1);
          setX0(null);
        }}
      >
        <div aria-roledescription="slide" aria-label={t("slideOf", { i: i + 1, n: media.length })}>
          {m.type === "video" ? <Clip key={i} m={m} className={slideClass} /> : <Photo m={m} className={slideClass} />}
        </div>
        <span className="tabular absolute top-2 right-2 border border-border bg-background px-1.5 text-xs font-medium">{i + 1}/{media.length}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label={t("prevItem")} disabled={i === 0} onClick={() => go(-1)} className="flex size-8 items-center justify-center rounded-sm border border-input transition-colors duration-150 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-40"><ChevronLeft aria-hidden className="size-4" /></button>
        <div aria-hidden className="flex items-center gap-1.5">
          {media.map((_, k) => <span key={k} className={cn("size-1.5 border border-foreground", k === i && "bg-foreground")} />)}
        </div>
        <button type="button" aria-label={t("nextItem")} disabled={i === media.length - 1} onClick={() => go(1)} className="flex size-8 items-center justify-center rounded-sm border border-input transition-colors duration-150 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-40"><ChevronRight aria-hidden className="size-4" /></button>
      </div>
    </div>
  );
}

/** Facebook multi-photo layout: 2 = side by side, 3 = one wide + two, 4+ = 2x2 with "+N" on the last tile. */
function PhotoGrid({ media }: { media: PreviewMedia[] }) {
  const t = useTranslations("preview");
  const { tiles, extra } = facebookGrid(media.length);
  return (
    <div className="grid grid-cols-2 gap-0.5" role="group" aria-label={t("photos", { n: media.length })}>
      {media.slice(0, tiles).map((m, k) => (
        <div key={k} className={cn("relative", tiles === 3 && k === 0 ? "col-span-2 aspect-[2/1]" : "aspect-square")}>
          <Photo m={m} className="size-full" />
          {extra > 0 && k === tiles - 1 && <span className="tabular absolute inset-0 flex items-center justify-center bg-foreground/70 text-xl font-semibold text-background">+{extra}</span>}
        </div>
      ))}
    </div>
  );
}

function MediaBlock({ platform, media }: { platform: Platform; media: PreviewMedia[] }) {
  const t = useTranslations("preview");
  const tm = useServerMessage();
  if (media.length === 0) return null;
  const single = media.length === 1 ? media[0] : null;
  if (platform === "facebook") {
    if (facebookMixViolation(media)) return <p role="alert" className="flex items-center gap-1.5 border border-danger p-3 text-xs font-medium text-danger"><CircleAlert aria-hidden className="size-3.5 shrink-0" /> {tm(FB_MIX_MESSAGE)}</p>;
    if (single?.type === "video") return <Clip m={single} className="aspect-video w-full rounded-sm" />;
    if (single) return <Photo m={single} className="max-h-80 w-full rounded-sm" />;
    return <PhotoGrid media={media} />;
  }
  if (platform === "instagram") {
    if (single?.type === "video") return (
      <div className="space-y-1">
        <Clip m={single} className="mx-auto aspect-[9/16] max-h-[26rem] w-full max-w-60 object-cover" />
        <p className="type-meta flex items-center justify-center gap-1"><Video aria-hidden className="size-3" /> {t("asReel")}{single.durationMs ? ` · ${formatDuration(single.durationMs)}` : ""}</p>
      </div>
    );
    if (single) return <Photo m={single} className="aspect-square w-full" />;
    return <Carousel media={media} slideClass="aspect-square w-full" />;
  }
  if (single?.type === "video") return <Clip m={single} className="max-h-80 w-full max-w-64 rounded-md" />;
  if (single) return <Photo m={single} className="aspect-[4/3] w-full max-w-64 rounded-md" />;
  return <div className="max-w-64"><Carousel media={media} slideClass="aspect-[4/3] w-full rounded-md" /></div>;
}

/** Neutral, monochrome sketch of how one platform lays a post out. Structure only, not the platform's real UI. */
function PlatformPreview({ platform, caption, accounts, media, scheduledAtIso, location }: { platform: Platform; caption: string; accounts: ComposerAccount[]; media: PreviewMedia[]; scheduledAtIso: string | null; location?: Location | null }) {
  const t = useTranslations("preview");
  const names = accounts.map((a) => a.name);
  const name = names[0] ?? PLATFORM_NAME[platform];
  const extra = names.length > 1 ? ` +${names.length - 1}` : "";
  const chars = charStat(platform, caption);
  const tags = platform === "instagram" ? hashtagStat(caption) : null;
  // Same rule as the dispatch payload: Threads and Facebook videos are never tagged.
  const place = location && locationIdForTarget(platform, media, location.id) ? shortLocationName(location.name) : null;
  const igNoImage = platform === "instagram" && media.length === 0;

  const header = (
    <div className="flex items-center gap-2.5">
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center border border-border bg-surface-2 text-[13px] font-semibold">{name.charAt(0).toUpperCase()}</span>
      <div className="min-w-0">
        <p className={cn("text-[13px] font-semibold", platform === "facebook" && place ? "break-words" : "truncate")}>
          {name}{extra}
          {platform === "facebook" && place && <span className="font-normal text-muted-foreground"> {t("isAt")} <span className="font-semibold text-foreground">{place}</span></span>}
        </p>
        {platform === "instagram" && place && <p className="type-meta flex items-center gap-1"><MapPin aria-hidden className="size-3 shrink-0" /> <span className="break-words">{place}</span></p>}
        <p className="type-meta">{scheduledAtIso ? <LocalTime iso={scheduledAtIso} prefix={t("scheduledPrefix")} /> : t("now")}</p>
      </div>
    </div>
  );
  const text = caption ? <p className="text-sm break-words whitespace-pre-wrap">{caption}</p> : <p className="text-sm text-muted-foreground">{t("noCaption")}</p>;

  return (
    <article aria-label={t("article", { platform: PLATFORM_NAME[platform] })} className="space-y-3 border border-border p-4">
      <p className="type-eyebrow flex items-center gap-2"><PlatformIcon platform={platform} /> {PLATFORM_NAME[platform]}</p>
      {platform === "facebook" && (
        <div className="space-y-3">
          {header}
          {text}
          <MediaBlock platform="facebook" media={media} />
        </div>
      )}
      {platform === "instagram" && (
        <div className="space-y-3">
          {header}
          {media.length ? <MediaBlock platform="instagram" media={media} /> : <div className="flex aspect-square w-full items-center justify-center border border-dashed border-input text-xs text-muted-foreground">{t("igNeedsMedia")}</div>}
          {media.some((m) => m.type === "image") && <p className="type-meta">{t("igCropped")}</p>}
          <div className="space-y-1">
            <p className="text-[13px] font-semibold">{name}{extra}</p>
            {text}
          </div>
        </div>
      )}
      {platform === "threads" && (
        <div className="flex gap-3">
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center border border-border bg-surface-2 text-[13px] font-semibold">{name.charAt(0).toUpperCase()}</span>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="truncate text-[13px] font-semibold">{name}{extra} <span className="type-meta font-normal">{scheduledAtIso ? <LocalTime iso={scheduledAtIso} /> : t("nowLower")}</span></p>
            {text}
            <MediaBlock platform="threads" media={media} />
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2">
        <Meter label={t("characters")} {...chars} />
        {tags && <Meter label={t("hashtags")} {...tags} />}
        {igNoImage && <p className="flex items-center gap-1.5 text-xs font-medium text-danger"><CircleAlert aria-hidden className="size-3.5" /> {t("mediaRequired")}</p>}
      </div>
    </article>
  );
}

/** Per-platform previews with tabs (All + each selected platform). Lives inside the composer <form>: no submit buttons. */
export function ComposerPreview({ caption, overrides, platforms, accounts, media, scheduledAtIso, location }: ComposerPreviewProps) {
  const t = useTranslations("preview");
  const [view, setView] = useState<"all" | Platform>("all");
  const active = view !== "all" && platforms.includes(view) ? view : "all";
  const shown = active === "all" ? platforms : [active];
  const tabs: { id: "all" | Platform; label: string }[] = [{ id: "all", label: t("all") }, ...platforms.map((p) => ({ id: p, label: PLATFORM_NAME[p] }))];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <span className="type-eyebrow">{t("title")}</span>
        {platforms.length > 1 && (
          <div role="group" aria-label={t("platformGroup")} className="flex gap-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active === tab.id}
                onClick={() => setView(tab.id)}
                className={cn(
                  "h-8 rounded-sm border px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none",
                  active === tab.id ? "border-foreground bg-foreground text-background" : "border-input hover:bg-surface-2",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {platforms.length === 0 ? (
        <EmptyState icon={Eye} title={t("nothing")} description={t("nothingHint")} className="border-y-0 py-4" />
      ) : (
        <div className="space-y-4">
          {shown.map((p) => (
            <PlatformPreview
              key={p}
              platform={p}
              caption={effectiveCaption(caption, overrides, p)}
              accounts={accounts.filter((a) => a.platform === p)}
              media={media}
              scheduledAtIso={scheduledAtIso}
              location={location}
            />
          ))}
        </div>
      )}
    </div>
  );
}
