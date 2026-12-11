import { cn } from "@/lib/utils";

export interface Stat {
  label: string;
  value: React.ReactNode;
  /** Small secondary text under the value. */
  hint?: React.ReactNode;
}

/** A single bordered strip of figures separated by hairlines (not separate cards). 2 columns on mobile, 1 row on desktop. */
export function StatRow({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <dl
      className={cn("grid grid-cols-2 border-y border-border md:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]", className)}
      style={{ "--n": stats.length } as React.CSSProperties}
    >
      {stats.map((s, i) => (
        <div
          key={s.label}
          className={cn(
            "flex flex-col gap-1 px-4 py-4 max-md:even:pl-0 md:py-5 md:first:pl-0",
            i % 2 === 1 && "max-md:border-l max-md:border-border",
            i >= 2 && "max-md:border-t max-md:border-border",
            i > 0 && "md:border-l md:border-border",
          )}
        >
          <dt className="type-eyebrow">{s.label}</dt>
          <dd className="type-page tabular leading-none">{s.value}</dd>
          {s.hint && <p className="type-meta">{s.hint}</p>}
        </div>
      ))}
    </dl>
  );
}
