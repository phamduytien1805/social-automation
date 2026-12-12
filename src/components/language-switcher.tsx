"use client";

import { useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { LOCALES, type Locale } from "@/i18n/config";
import { setLocale } from "@/i18n/actions";
import { cn } from "@/lib/utils";

/**
 * EN / VI toggle. The current language is marked with a check icon, a filled background and aria-pressed (never colour
 * alone). Stores the choice in the NEXT_LOCALE cookie through a server action, then refreshes the route.
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const t = useTranslations("language");
  const current = useLocale() as Locale;
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function choose(next: Locale) {
    if (next === current) return;
    startTransition(async () => {
      await setLocale(next);
      router.refresh();
    });
  }

  return (
    <div role="group" aria-label={t("label")} className={cn("inline-flex overflow-hidden rounded-sm border border-border", className)}>
      {LOCALES.map((l) => {
        const active = l === current;
        return (
          <button
            key={l}
            type="button"
            lang={l}
            aria-pressed={active}
            aria-label={t(l)}
            title={t(l)}
            disabled={pending}
            onClick={() => choose(l)}
            className={cn(
              "inline-flex h-8 min-w-11 cursor-pointer items-center justify-center gap-1 px-2.5 text-xs font-semibold transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-wait",
              l !== LOCALES[0] && "border-l border-border",
              active ? "bg-foreground text-background" : "bg-transparent text-muted-foreground hover:bg-surface-2 hover:text-foreground",
            )}
          >
            {active && <Check aria-hidden className="size-3" />}
            {t(`${l}Short`)}
          </button>
        );
      })}
    </div>
  );
}
