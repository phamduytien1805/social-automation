import { cn } from "@/lib/utils";

/** A titled block of a page. `eyebrow` renders the small uppercase label; `title` is the 20px section heading. */
export function Section({
  eyebrow,
  title,
  description,
  actions,
  children,
  className,
  id,
}: {
  eyebrow?: React.ReactNode;
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section id={id} aria-labelledby={title && headingId ? headingId : undefined} className={cn("space-y-4", className)}>
      {(eyebrow || title || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 space-y-1">
            {eyebrow && <p className="type-eyebrow">{eyebrow}</p>}
            {title && <h2 id={headingId} className="type-section">{title}</h2>}
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
