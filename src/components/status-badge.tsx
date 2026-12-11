import { CheckCircle, CircleDashed, CircleHalf, CircleNotch, Clock, Prohibit, Question, XCircle } from "@phosphor-icons/react/dist/ssr";
import type { Icon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "success" | "warning" | "danger";
interface Def {
  label: string;
  Icon: Icon;
  tone: Tone;
  spin?: boolean;
}

/**
 * Post and target states share one vocabulary. Never colour alone: every state has an icon shape AND a text label.
 * Chip = rgba(0,0,0,0.06) pill, icon in the status token colour, label in the text colour (AA on the chip).
 * Post `processing` is shown as "Publishing". Unknown values fall back to a neutral badge with the raw text.
 */
const DEFS: Record<string, Def> = {
  draft: { label: "Draft", Icon: CircleDashed, tone: "neutral" },
  pending: { label: "Pending", Icon: CircleDashed, tone: "neutral" },
  scheduled: { label: "Scheduled", Icon: Clock, tone: "neutral" },
  queued: { label: "Queued", Icon: Clock, tone: "warning" },
  processing: { label: "Publishing", Icon: CircleNotch, tone: "warning", spin: true },
  publishing: { label: "Publishing", Icon: CircleNotch, tone: "warning", spin: true },
  published: { label: "Published", Icon: CheckCircle, tone: "success" },
  partially_published: { label: "Partially published", Icon: CircleHalf, tone: "warning" },
  failed: { label: "Failed", Icon: XCircle, tone: "danger" },
  unknown: { label: "Unknown", Icon: Question, tone: "danger" },
  cancelled: { label: "Cancelled", Icon: Prohibit, tone: "neutral" },
  // Publish attempt outcomes
  success: { label: "Succeeded", Icon: CheckCircle, tone: "success" },
  in_progress: { label: "In progress", Icon: CircleNotch, tone: "warning", spin: true },
  // Account states (social accounts page)
  active: { label: "Connected", Icon: CheckCircle, tone: "success" },
  needs_reconnect: { label: "Needs reconnect", Icon: XCircle, tone: "danger" },
  disconnected: { label: "Disconnected", Icon: Prohibit, tone: "neutral" },
  // Publishing setup states
  ready: { label: "Ready", Icon: CheckCircle, tone: "success" },
  setting_up: { label: "Setting up", Icon: CircleNotch, tone: "warning", spin: true },
};

const ICON_TONE: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const def = DEFS[status] ?? { label: status.replace(/_/g, " "), Icon: CircleDashed, tone: "neutral" as Tone };
  const { Icon } = def;
  return (
    <span
      data-status={status}
      className={cn("inline-flex h-7 w-fit shrink-0 items-center gap-1.5 rounded-pill bg-chip pr-3 pl-2 text-[13px] font-medium whitespace-nowrap text-foreground", className)}
    >
      <Icon aria-hidden weight="regular" className={cn("size-4", ICON_TONE[def.tone], def.spin && "animate-spin")} />
      {def.label}
    </span>
  );
}
