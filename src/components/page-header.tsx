import { cn } from "@/lib/utils";

/** Page heading block: big tight title (clamp 2rem..3rem; `size="display"` for the overview), quiet description, actions right on desktop. */
export function PageHeader({
  title,
  description,
  actions,
  size = "page",
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  size?: "page" | "display";
  className?: string;
}) {
  return (
    <header className={cn("flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0 space-y-3">
        <h1 className={cn(size === "display" ? "type-display" : "type-page", "text-balance")}>{title}</h1>
        {description && <div className="type-body-lg max-w-2xl text-muted-foreground">{description}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>}
    </header>
  );
}
