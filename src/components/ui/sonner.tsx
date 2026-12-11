"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CheckCircle, Info, CircleNotch, Warning, WarningCircle } from "@phosphor-icons/react/dist/ssr"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: <CheckCircle className="size-5 text-success" />,
        info: <Info className="size-5" />,
        warning: <Warning className="size-5 text-warning" />,
        error: <WarningCircle className="size-5 text-danger" />,
        loading: <CircleNotch className="size-5 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--surface)",
          "--normal-text": "var(--foreground)",
          "--normal-border": "transparent",
          "--border-radius": "var(--radius-md)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast shadow-lg",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
