"use client";

import { useState } from "react";
import { CircleAlert, Eye } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { LocalTime } from "@/components/local-time";
import { PLATFORM_NAME, PlatformIcon } from "@/components/platform-icon";
import { charStat, hashtagStat } from "@/lib/preview";
import { cn } from "@/lib/utils";
import { effectiveCaption, type Overrides, type Platform } from "@/lib/validation/composer";
import type { ComposerAccount } from "./composer";

export interface ComposerPreviewProps {
  caption: string;
  overrides: Overrides;
  /** Distinct platforms of the selected accounts. */
  platforms: Platform[];
  /** Selected accounts (name + platform). */
  accounts: ComposerAccount[];
  /** Object URL or signed URL of the attached image, if any. */
  imageUrl: string | null;
  /** UTC ISO instant of the chosen schedule, if valid. */
  scheduledAtIso: string | null;
}

function Meter({ label, count, limit, over }: { label: string; count: number; limit: number; over: boolean }) {
  return (
    <p className={cn("tabular flex items-center gap-1.5 text-xs", over ? "font-medium text-danger" : "text-muted-foreground")}>
      {over && <CircleAlert aria-hidden className="size-3.5" />}
      <span>{label} {count.toLocaleString("en-US")} / {limit.toLocaleString("en-US")}</span>
      {over && <span>(over the limit)</span>}
    </p>
  );
}

/** Neutral, monochrome sketch of how one platform lays a post out. Structure only, not the platform's real UI. */
function PlatformPreview({ platform, caption, accounts, imageUrl, scheduledAtIso }: { platform: Platform; caption: string; accounts: ComposerAccount[]; imageUrl: string | null; scheduledAtIso: string | null }) {
  const names = accounts.map((a) => a.name);
  const name = names[0] ?? PLATFORM_NAME[platform];
  const extra = names.length > 1 ? ` +${names.length - 1}` : "";
  const chars = charStat(platform, caption);
  const tags = platform === "instagram" ? hashtagStat(caption) : null;
  const igNoImage = platform === "instagram" && !imageUrl;

  const header = (
    <div className="flex items-center gap-2.5">
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center border border-border bg-surface-2 text-[13px] font-semibold">{name.charAt(0).toUpperCase()}</span>
      <div className="min-w-0">
        <p className="truncate text-[13px] font-semibold">{name}{extra}</p>
        <p className="type-meta">{scheduledAtIso ? <LocalTime iso={scheduledAtIso} prefix="Scheduled " /> : "Now"}</p>
      </div>
    </div>
  );
  const text = caption ? <p className="text-sm break-words whitespace-pre-wrap">{caption}</p> : <p className="text-sm text-muted-foreground">(no caption)</p>;
  const image = (cls: string) =>
    imageUrl && (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={imageUrl} alt="Attached image preview" className={cn("border border-border bg-surface-2 object-cover", cls)} />
    );

  return (
    <article aria-label={`${PLATFORM_NAME[platform]} preview`} className="space-y-3 border border-border p-4">
      <p className="type-eyebrow flex items-center gap-2"><PlatformIcon platform={platform} /> {PLATFORM_NAME[platform]}</p>
      {platform === "facebook" && (
        <div className="space-y-3">
          {header}
          {text}
          {image("w-full max-h-80 rounded-sm")}
        </div>
      )}
      {platform === "instagram" && (
        <div className="space-y-3">
          {header}
          {imageUrl ? image("aspect-square w-full") : <div className="flex aspect-square w-full items-center justify-center border border-dashed border-input text-xs text-muted-foreground">Instagram needs an image</div>}
          <p className="type-meta">Shown cropped to a square; feeds also accept 4:5.</p>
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
            <p className="truncate text-[13px] font-semibold">{name}{extra} <span className="type-meta font-normal">{scheduledAtIso ? <LocalTime iso={scheduledAtIso} /> : "now"}</span></p>
            {text}
            {image("aspect-[4/3] w-full max-w-64 rounded-md")}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2">
        <Meter label="Characters" {...chars} />
        {tags && <Meter label="Hashtags" {...tags} />}
        {igNoImage && <p className="flex items-center gap-1.5 text-xs font-medium text-danger"><CircleAlert aria-hidden className="size-3.5" /> Image required</p>}
      </div>
    </article>
  );
}

/** Per-platform previews with tabs (All + each selected platform). Lives inside the composer <form>: no submit buttons. */
export function ComposerPreview({ caption, overrides, platforms, accounts, imageUrl, scheduledAtIso }: ComposerPreviewProps) {
  const [view, setView] = useState<"all" | Platform>("all");
  const active = view !== "all" && platforms.includes(view) ? view : "all";
  const shown = active === "all" ? platforms : [active];
  const tabs: { id: "all" | Platform; label: string }[] = [{ id: "all", label: "All" }, ...platforms.map((p) => ({ id: p, label: PLATFORM_NAME[p] }))];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <span className="type-eyebrow">Preview</span>
        {platforms.length > 1 && (
          <div role="group" aria-label="Preview platform" className="flex gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={active === t.id}
                onClick={() => setView(t.id)}
                className={cn(
                  "h-8 rounded-sm border px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none",
                  active === t.id ? "border-foreground bg-foreground text-background" : "border-input hover:bg-surface-2",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {platforms.length === 0 ? (
        <EmptyState icon={Eye} title="Nothing to preview" description="Select an account to see how the post will look." className="border-y-0 py-4" />
      ) : (
        <div className="space-y-4">
          {shown.map((p) => (
            <PlatformPreview
              key={p}
              platform={p}
              caption={effectiveCaption(caption, overrides, p)}
              accounts={accounts.filter((a) => a.platform === p)}
              imageUrl={imageUrl}
              scheduledAtIso={scheduledAtIso}
            />
          ))}
        </div>
      )}
    </div>
  );
}
