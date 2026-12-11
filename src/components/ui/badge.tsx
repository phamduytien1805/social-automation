import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/** Generic chip: rgba(0,0,0,0.06) pill. `active` = #1D1D1F with white text. `new` = the solid orange badge. For states use <StatusBadge>. */
const badgeVariants = cva(
  "inline-flex h-6 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-pill px-2.5 text-[12px] font-medium whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:size-3.5",
  {
    variants: {
      variant: {
        default: "bg-chip text-foreground",
        secondary: "bg-chip text-foreground",
        outline: "bg-chip text-foreground",
        ghost: "text-muted-foreground",
        active: "bg-secondary text-secondary-foreground",
        new: "bg-orange-text text-white",
        destructive: "bg-chip text-danger",
        link: "text-accent hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
