/** Pure rules for post/target state transitions and list filters. The database RPCs are the authority (they re-check
 * the expected status atomically); these guards decide what the UI offers and give the server fast, friendly errors. */

export type PostStatus = "draft" | "scheduled" | "processing" | "partially_published" | "published" | "failed" | "cancelled";
export type TargetStatus = "pending" | "queued" | "publishing" | "published" | "failed" | "unknown" | "cancelled";

export const STUCK_AFTER_MINUTES = 15;
export const UNKNOWN_MESSAGE = "We can't tell whether this was published. Check the platform.";

export const STATUS_FILTERS = ["all", "draft", "published", "partially_published", "failed", "in_progress", "cancelled"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const FILTER_LABELS: Record<StatusFilter, string> = {
  all: "All",
  draft: "Drafts",
  published: "Published",
  partially_published: "Partially published",
  failed: "Failed",
  in_progress: "In progress",
  cancelled: "Cancelled",
};

export function parseStatusFilter(v: string | undefined | null): StatusFilter {
  return (STATUS_FILTERS as readonly string[]).includes(v ?? "") ? (v as StatusFilter) : "all";
}

/** Post statuses matched by a filter (null = no filter). "In progress" = being published or waiting to be. */
export function statusesForFilter(f: StatusFilter): PostStatus[] | null {
  switch (f) {
    case "all":
      return null;
    case "in_progress":
      return ["processing", "scheduled"];
    default:
      return [f];
  }
}

export const canRetry = (s: TargetStatus) => s === "failed";
export const canRetryAnyway = (s: TargetStatus) => s === "unknown";
export const canMarkPublished = (s: TargetStatus) => s === "unknown";
export const canCancelTarget = (s: TargetStatus) => s === "pending";
export const isEditableDraft = (s: PostStatus) => s === "draft";
export const hasInFlight = (statuses: TargetStatus[]) => statuses.some((s) => s === "queued" || s === "publishing");
/** A post can be deleted (app record only) while none of its targets is queued or publishing. */
export const canDeletePost = (statuses: TargetStatus[]) => !hasInFlight(statuses);
export const failedCount = (statuses: TargetStatus[]) => statuses.filter(canRetry).length;

/** A target stuck in flight longer than the threshold (the sweeper turns these into `unknown`). */
export function isStuck(
  t: { status: TargetStatus; claimed_at: string | null; updated_at: string; due_at?: string | null },
  now: Date = new Date(),
  minutes = STUCK_AFTER_MINUTES,
): boolean {
  const limit = now.getTime() - minutes * 60_000;
  if (t.status === "publishing") return new Date(t.claimed_at ?? t.updated_at).getTime() < limit;
  if (t.status === "queued") return Math.max(new Date(t.updated_at).getTime(), t.due_at ? new Date(t.due_at).getTime() : 0) < limit;
  return false;
}

export function statusLabel(s: string): string {
  return s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export type BadgeVariant = "default" | "secondary" | "destructive" | "outline";
export function statusVariant(s: string): BadgeVariant {
  if (s === "published") return "default";
  if (s === "failed" || s === "unknown") return "destructive";
  if (s === "partially_published") return "outline";
  return "secondary";
}

/** Only http(s) URLs (<= 500 chars) are accepted for "Mark as published"; blank = no URL. Returns null when invalid. */
export function parsePlatformUrl(raw: string): string | null | undefined {
  const v = raw.trim();
  if (!v) return null;
  if (v.length > 500) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
