import { Ban, CircleCheck, CircleDashed, CircleDot, CircleHelp, CircleX, Clock, Contrast, Loader, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "success" | "warning" | "danger";
interface Def {
  Icon: LucideIcon;
  tone: Tone;
  spin?: boolean;
}

/**
 * Post and target states share one vocabulary. Never colour alone: every state has an icon shape AND a text label.
 * Post `processing` is shown as "Publishing". Labels live in the `status` message namespace (one key per status). Unknown values fall back to a neutral badge with the raw text.
 */
const DEFS: Record<string, Def> = {
  draft: { Icon: CircleDashed, tone: "neutral" },
  pending: { Icon: CircleDashed, tone: "neutral" },
  scheduled: { Icon: Clock, tone: "neutral" },
  queued: { Icon: CircleDot, tone: "warning" },
  processing: { Icon: Loader, tone: "warning", spin: true },
  publishing: { Icon: Loader, tone: "warning", spin: true },
  published: { Icon: CircleCheck, tone: "success" },
  partially_published: { Icon: Contrast, tone: "warning" },
  failed: { Icon: CircleX, tone: "danger" },
  unknown: { Icon: CircleHelp, tone: "danger" },
  cancelled: { Icon: Ban, tone: "neutral" },
  // Publish attempt outcomes
  success: { Icon: CircleCheck, tone: "success" },
  in_progress: { Icon: Loader, tone: "warning", spin: true },
  // Account states (social accounts page)
  active: { Icon: CircleCheck, tone: "success" },
  needs_reconnect: { Icon: CircleX, tone: "danger" },
  disconnected: { Icon: Ban, tone: "neutral" },
  // Publishing setup states
  ready: { Icon: CircleCheck, tone: "success" },
  stale: { Icon: CircleX, tone: "danger" },
  setting_up: { Icon: Loader, tone: "warning", spin: true },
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
  const t = useTranslations("status");
  const known = DEFS[status];
  const def = known ?? { Icon: CircleDashed, tone: "neutral" as Tone, spin: false };
  const label = known ? t(status) : status.replace(/_/g, " ");
  const { Icon } = def;
  return (
    <span
      data-status={status}
      className={cn("inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-sm border px-2 text-xs font-medium whitespace-nowrap", BORDER_TONE[def.tone], className)}
    >
      <Icon aria-hidden className={cn("size-3.5", def.tone !== "danger" && ICON_TONE[def.tone], def.spin && "animate-spin")} />
      {label}
    </span>
  );
}
