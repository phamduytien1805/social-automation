import { cn } from "@/lib/utils";

/** Text wordmark with a small red square: the only decorative use of the brand colour. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-[15px] font-semibold tracking-tight", className)}>
      <span aria-hidden className="size-2.5 bg-brand" />
      Social Automation
    </span>
  );
}
