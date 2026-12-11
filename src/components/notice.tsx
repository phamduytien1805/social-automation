import { CheckCircle, Info, WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { cn } from "@/lib/utils";

const TONES = {
  error: { Icon: WarningCircle, icon: "text-danger", role: "alert" as const },
  success: { Icon: CheckCircle, icon: "text-success", role: "status" as const },
  info: { Icon: Info, icon: "text-primary", role: "status" as const },
};

/** Inline feedback (server-action error/notice, form errors): 14px tinted-neutral block, coloured icon + text. Never colour alone. */
export function Notice({ tone = "info", children, className }: { tone?: keyof typeof TONES; children: React.ReactNode; className?: string }) {
  const { Icon, icon, role } = TONES[tone];
  return (
    <div role={role} className={cn("flex items-start gap-3 rounded-md bg-chip px-4 py-3.5 text-[15px]", className)}>
      <Icon aria-hidden weight="regular" className={cn("mt-0.5 size-5 shrink-0", icon)} />
      <div className="min-w-0 text-foreground">{children}</div>
    </div>
  );
}
