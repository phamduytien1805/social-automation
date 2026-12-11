import Link from "next/link";
import type { Icon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

/** White 28px tile (`hero` = 32px): no border, soft shadow. The only container for content on the grey canvas. */
export function Tile({
  as: Comp = "div",
  padded = true,
  hero,
  interactive,
  className,
  ...props
}: React.ComponentProps<"div"> & { as?: React.ElementType; padded?: boolean; hero?: boolean; interactive?: boolean; href?: string }) {
  return (
    <Comp
      data-slot="tile"
      className={cn(
        "min-w-0 bg-surface text-foreground shadow-tile",
        hero ? "rounded-stage" : "rounded-tile",
        padded && "p-6 md:p-8",
        interactive && "motion-bento transition-shadow hover:shadow-tile-hover",
        className,
      )}
      {...props}
    />
  );
}

/** Glossy rendered object for stage tiles: radial highlight, rim light and the one deep drop shadow. Decorative. */
export function Sphere({ className, ...props }: React.ComponentProps<"div">) {
  return <div aria-hidden data-slot="sphere" className={cn("sphere", className)} {...props} />;
}

/** Black stage tile (32px) with the radial stage gradient. Text is #F5F5F7; use `text-stage-blue` for links. */
export function StageTile({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="stage-tile"
      className={cn("stage-bg relative min-w-0 overflow-hidden rounded-stage p-6 shadow-tile md:p-8", className)}
      {...props}
    >
      {children}
    </div>
  );
}

const ICON_COLOR = {
  blue: "text-primary",
  purple: "text-purple",
  orange: "text-orange",
  green: "text-green",
  pink: "text-pink",
  muted: "text-muted-foreground",
} as const;
export type IconTone = keyof typeof ICON_COLOR;

/** 40px multicolour Phosphor Regular feature icon (no icon background). */
export function FeatureIcon({ icon: IconCmp, tone = "blue", className }: { icon: Icon; tone?: IconTone; className?: string }) {
  return <IconCmp aria-hidden weight="regular" className={cn("size-10 shrink-0", ICON_COLOR[tone], className)} />;
}

/**
 * KPI tile. `stage` = first KPI on a black stage tile with the sphere; others are white with a gradient numeral,
 * a 40px icon at the top and the label at the bottom. `href` makes the whole tile a link.
 */
export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = "blue",
  stage,
  href,
  linkLabel,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: Icon;
  tone?: IconTone;
  stage?: boolean;
  href?: string;
  linkLabel?: string;
  className?: string;
}) {
  if (stage) {
    return (
      <StageTile className={cn("flex min-h-72 flex-col justify-between", className)}>
        <div className="pointer-events-none absolute inset-x-0 top-[14%] flex justify-center">
          <Sphere className="w-[min(46%,13rem)]" />
        </div>
        <p className="type-tile relative text-stage-text/80">{label}</p>
        <div className="relative space-y-2">
          <p className="type-display tabular">{value}</p>
          {hint && <p className="text-[15px] text-stage-text/70">{hint}</p>}
          {href && (
            <Link href={href} className="focus-ring inline-flex rounded-pill text-[15px] font-medium text-stage-blue hover:underline">
              {linkLabel ?? "View all"} &rsaquo;
            </Link>
          )}
        </div>
      </StageTile>
    );
  }
  const body = (
    <>
      {icon && <FeatureIcon icon={icon} tone={tone} />}
      <div className="mt-auto space-y-1.5 pt-8">
        <p className="stat-numeral text-[clamp(3rem,6vw,4.5rem)]">{value}</p>
        <p className="type-tile text-muted-foreground">{label}</p>
        {hint && <p className="type-meta">{hint}</p>}
      </div>
    </>
  );
  const cls = cn("flex min-h-56 flex-col", className);
  return href ? (
    <Tile as={Link} href={href} interactive className={cn(cls, "focus-ring")}>{body}</Tile>
  ) : (
    <Tile className={cls}>{body}</Tile>
  );
}
