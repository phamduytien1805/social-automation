import { cn } from "@/lib/utils";

/** Text wordmark: 600 weight, tight tracking, one small ink dot. No colour. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-[17px] font-semibold tracking-[-0.03em]", className)}>
      <span aria-hidden className="size-2.5 rounded-full bg-foreground" />
      Social Automation
    </span>
  );
}
