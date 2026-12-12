import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import type { AlertSummary } from "@/lib/alerts";
import { dismissAlerts } from "./alerts-actions";

/** Compact banner in the dashboard layout. Each item links to the page that fixes it; Dismiss acknowledges the current set. */
export async function AlertsBanner({ alerts }: { alerts: AlertSummary }) {
  if (alerts.items.length === 0) return null;
  const t = await getTranslations("alerts");
  const tc = await getTranslations("common");
  return (
    <Notice tone="error" className="mb-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <p className="font-medium">{t("title")}</p>
          <ul className="space-y-0.5">
            {alerts.items.map((a) => (
              <li key={a.key}>
                <Link href={a.href} className="underline underline-offset-2 hover:no-underline">{t(a.key, { count: a.count })}</Link>
              </li>
            ))}
          </ul>
        </div>
        <form action={dismissAlerts}>
          <Button type="submit" size="sm" variant="outline">{tc("dismiss")}</Button>
        </form>
      </div>
    </Notice>
  );
}
