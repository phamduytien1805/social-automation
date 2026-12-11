import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Empty list/table/section. Title says what is missing; description says what to do; `action` is the next step. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div role="status" className={cn("flex flex-col items-start gap-3 border-y border-border px-0 py-10", className)}>
      {Icon && <Icon aria-hidden className="size-5 text-muted-foreground" />}
      <div className="space-y-1">
        <p className="text-sm font-semibold">{title}</p>
        {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}
