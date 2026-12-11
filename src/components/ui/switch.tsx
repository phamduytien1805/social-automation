"use client"

import * as React from "react"
import { Switch as SwitchPrimitive } from "radix-ui"
import { cn } from "@/lib/utils"

/** iOS switch: 51x31 track (#E9E9EB, green when on), 27px white knob. Always give it a visible label or aria-label. */
function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "focus-ring motion-bento inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-pill bg-switch-off p-[2px] transition-colors outline-none data-[state=checked]:bg-switch-on disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="motion-bento pointer-events-none block size-[27px] translate-x-0 rounded-full bg-white shadow-thumb transition-transform data-[state=checked]:translate-x-5" />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
