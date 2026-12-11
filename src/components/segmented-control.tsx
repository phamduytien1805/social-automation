import Link from "next/link";
import { cn } from "@/lib/utils";

export interface SegmentItem {
  key: string;
  label: React.ReactNode;
  active: boolean;
  /** Present for link segments (URL-driven filters / month nav). */
  href?: string;
  /** Present for button segments (client-side view switches). */
  onSelect?: () => void;
  ariaLabel?: string;
}

export const segmentTrack = "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-pill bg-track p-1";
export const segmentItem =
  "focus-ring motion-bento inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-pill px-4 text-[14px] font-medium whitespace-nowrap transition-[background-color,color,box-shadow] outline-none";
export const segmentOn = "bg-[var(--segment-thumb)] text-foreground shadow-thumb";
export const segmentOff = "text-muted-foreground hover:text-foreground";

/**
 * Pill segmented control made of links (server-friendly, URL-driven). The selected segment is a white thumb with
 * `aria-current`. Use for filters and month navigation. Keyboard: Tab through links, Enter to follow.
 */
export function SegmentedNav({ items, label, className }: { items: SegmentItem[]; label: string; className?: string }) {
  return (
    <nav aria-label={label} className={cn(segmentTrack, className)}>
      {items.map((i) => (
        <Link key={i.key} href={i.href ?? "#"} aria-label={i.ariaLabel} aria-current={i.active ? "page" : undefined} className={cn(segmentItem, i.active ? segmentOn : segmentOff)}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/** Same look for client-side view switches. Buttons in a labelled group with `aria-pressed` (a toggle group, not tabs). */
export function SegmentedGroup({ items, label, className }: { items: SegmentItem[]; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn(segmentTrack, className)}>
      {items.map((i) => (
        <button key={i.key} type="button" aria-pressed={i.active} aria-label={i.ariaLabel} onClick={i.onSelect} className={cn(segmentItem, i.active ? segmentOn : segmentOff)}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

