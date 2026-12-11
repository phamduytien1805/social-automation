import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/**
 * Pill buttons. `default`/`accent` = primary blue pill, `outline` = secondary (blue border, fills on hover),
 * `ghost`/`link` = accent text, `destructive` = danger pill, `secondary` = solid dark pill.
 */
const buttonVariants = cva(
  "group/button focus-ring motion-bento inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-pill border border-transparent text-[15px] font-medium whitespace-nowrap transition-[background-color,color,border-color,transform,opacity] outline-none select-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  {
    variants: {
      variant: {
        /** Primary: blue pill. */
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        /** Same as default; kept so the single main call to action per page reads as intent in code. */
        accent: "bg-primary text-primary-foreground hover:bg-primary-hover",
        /** Secondary: transparent, blue border and text, fills blue on hover. */
        outline: "border-primary bg-transparent text-accent hover:bg-primary hover:text-primary-foreground aria-expanded:bg-primary aria-expanded:text-primary-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:opacity-85",
        ghost: "text-accent hover:bg-chip aria-expanded:bg-chip",
        destructive: "bg-destructive text-white hover:opacity-90",
        link: "h-auto rounded-none px-0 text-accent hover:underline hover:underline-offset-4",
      },
      size: {
        default: "h-11 px-5",
        xs: "h-7 gap-1 px-3 text-xs [&_svg:not([class*='size-'])]:size-4",
        sm: "h-9 gap-1.5 px-4 text-[14px] [&_svg:not([class*='size-'])]:size-4",
        lg: "h-12 px-7 text-[17px]",
        icon: "size-11",
        "icon-xs": "size-7 [&_svg:not([class*='size-'])]:size-4",
        "icon-sm": "size-9 [&_svg:not([class*='size-'])]:size-5",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
