import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { cn } from "@/lib/utils";

const TONES = {
  error: { Icon: CircleAlert, cls: "border-danger text-danger", role: "alert" as const },
  success: { Icon: CircleCheck, cls: "border-success text-success", role: "status" as const },
  info: { Icon: Info, cls: "border-border text-foreground", role: "status" as const },
};

/** Inline feedback (server-action error/notice, form errors). Icon + text, left rule; never colour alone. */
export function Notice({ tone = "info", children, className }: { tone?: keyof typeof TONES; children: React.ReactNode; className?: string }) {
  const { Icon, cls, role } = TONES[tone];
  return (
    <div role={role} className={cn("flex items-start gap-2 border-l-2 bg-surface-2 py-2.5 pr-3 pl-3 text-sm", cls, className)}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 text-foreground">{children}</div>
    </div>
  );
}
