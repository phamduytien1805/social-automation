import { Ban, CircleCheck, CircleDashed, CircleDot, CircleHelp, CircleX, Clock, Contrast, Loader, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "success" | "warning" | "danger";
interface Def {
  label: string;
  Icon: LucideIcon;
  tone: Tone;
  spin?: boolean;
}

/**
 * Post and target states share one vocabulary. Never colour alone: every state has an icon shape AND a text label.
 * Post `processing` is shown as "Publishing". Unknown values fall back to a neutral badge with the raw text.
 */
const DEFS: Record<string, Def> = {
  draft: { label: "Draft", Icon: CircleDashed, tone: "neutral" },
  pending: { label: "Pending", Icon: CircleDashed, tone: "neutral" },
  scheduled: { label: "Scheduled", Icon: Clock, tone: "neutral" },
  queued: { label: "Queued", Icon: CircleDot, tone: "warning" },
  processing: { label: "Publishing", Icon: Loader, tone: "warning", spin: true },
  publishing: { label: "Publishing", Icon: Loader, tone: "warning", spin: true },
  published: { label: "Published", Icon: CircleCheck, tone: "success" },
  partially_published: { label: "Partially published", Icon: Contrast, tone: "warning" },
  failed: { label: "Failed", Icon: CircleX, tone: "danger" },
  unknown: { label: "Unknown", Icon: CircleHelp, tone: "danger" },
  cancelled: { label: "Cancelled", Icon: Ban, tone: "neutral" },
  // Publish attempt outcomes
  success: { label: "Succeeded", Icon: CircleCheck, tone: "success" },
  in_progress: { label: "In progress", Icon: Loader, tone: "warning", spin: true },
  // Account states (social accounts page)
  active: { label: "Connected", Icon: CircleCheck, tone: "success" },
  needs_reconnect: { label: "Needs reconnect", Icon: CircleX, tone: "danger" },
  disconnected: { label: "Disconnected", Icon: Ban, tone: "neutral" },
  // Publishing setup states
  ready: { label: "Ready", Icon: CircleCheck, tone: "success" },
  stale: { label: "Stale", Icon: CircleX, tone: "danger" },
  setting_up: { label: "Setting up", Icon: Loader, tone: "warning", spin: true },
};

const ICON_TONE: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};
const BORDER_TONE: Record<Tone, string> = {
  neutral: "border-border text-foreground",
  success: "border-success/40 text-foreground",
  warning: "border-warning/40 text-foreground",
  danger: "border-danger text-danger",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const def = DEFS[status] ?? { label: status.replace(/_/g, " "), Icon: CircleDashed, tone: "neutral" as Tone };
  const { Icon } = def;
  return (
    <span
      data-status={status}
      className={cn("inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-sm border px-2 text-xs font-medium whitespace-nowrap", BORDER_TONE[def.tone], className)}
    >
      <Icon aria-hidden className={cn("size-3.5", def.tone !== "danger" && ICON_TONE[def.tone], def.spin && "animate-spin")} />
      {def.label}
    </span>
  );
}
