import * as React from "react"
import { CaretDown } from "@phosphor-icons/react/dist/ssr"
import { cn } from "@/lib/utils"

/** Native <select> styled to match Input (50px, 12px radius). Native keeps mobile pickers and a11y for free. */
function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <div className="relative w-full">
      <select
        data-slot="select"
        className={cn(
          "motion-bento h-[50px] w-full appearance-none rounded-input border border-input bg-surface pr-11 pl-4 text-[15px] transition-[border-color,box-shadow] outline-none focus-visible:border-primary focus-visible:shadow-none focus-visible:ring-4 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted-foreground aria-invalid:border-destructive",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <CaretDown aria-hidden weight="regular" className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-muted-foreground" />
    </div>
  )
}

export { Select }
