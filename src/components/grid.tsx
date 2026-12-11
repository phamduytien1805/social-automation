import { cn } from "@/lib/utils";

/** 12-column desktop grid (4 columns on mobile, 24px gutters). Children use <Col span={n}>. */
export function Grid({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("grid grid-cols-4 gap-x-6 gap-y-8 md:grid-cols-12", className)} {...props} />;
}

// Static class names so Tailwind can see them.
const SPAN: Record<number, string> = {
  1: "md:col-span-1", 2: "md:col-span-2", 3: "md:col-span-3", 4: "md:col-span-4", 5: "md:col-span-5", 6: "md:col-span-6",
  7: "md:col-span-7", 8: "md:col-span-8", 9: "md:col-span-9", 10: "md:col-span-10", 11: "md:col-span-11", 12: "md:col-span-12",
};

/** `span` applies from md up; below md every Col is full width. */
export function Col({ span = 12, className, ...props }: React.ComponentProps<"div"> & { span?: number }) {
  return <div className={cn("col-span-4 min-w-0", SPAN[span] ?? SPAN[12], className)} {...props} />;
}
