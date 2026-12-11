import type { Icon } from "@phosphor-icons/react";
import { FeatureIcon, Tile, type IconTone } from "@/components/tile";
import { cn } from "@/lib/utils";

/**
 * Empty list/table/section, rendered as a tile: 40px multicolour icon, short headline, one line of help, pill CTA.
 * `bare` drops the tile (use when already inside a tile).
 */
export function EmptyState({
  icon,
  tone = "blue",
  title,
  description,
  action,
  bare,
  className,
}: {
  icon?: Icon;
  tone?: IconTone;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  bare?: boolean;
  className?: string;
}) {
  const body = (
    <div role="status" className={cn("flex flex-col items-center gap-4 py-6 text-center", className)}>
      {icon && <FeatureIcon icon={icon} tone={tone} />}
      <div className="space-y-1.5">
        <p className="type-section">{title}</p>
        {description && <p className="mx-auto max-w-md text-[15px] text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
  return bare ? body : <Tile className="py-8 md:py-10">{body}</Tile>;
}
