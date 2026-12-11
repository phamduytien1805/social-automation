import * as React from "react"
import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "motion-bento flex field-sizing-content min-h-28 w-full rounded-input border border-input bg-surface px-4 py-3.5 text-[15px] leading-relaxed transition-[border-color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:shadow-none focus-visible:ring-4 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted-foreground aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
