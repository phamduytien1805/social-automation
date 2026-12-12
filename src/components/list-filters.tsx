"use client";

import Link from "next/link";
import { useId, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

const subscribe = () => () => {};

/**
 * GET filter form for list pages: text search, optional date field, from / to dates. Dates are calendar days in the browser's
 * time zone: the zone is sent as `tz` so the server converts the range to UTC. Params that other filters own (status,
 * outcome, platform) are passed through as hidden inputs; `page` is dropped so a new search starts at page 1.
 */
export function ListFilters({ hidden, q, from, to, field, searchLabel, clearHref, active }: {
  hidden: Record<string, string>;
  q: string;
  from: string;
  to: string;
  field?: { name: string; value: string; label: string; options: { value: string; label: string }[] };
  searchLabel: string;
  clearHref: string;
  active: boolean;
}) {
  const id = useId();
  const t = useTranslations("filters");
  const tz = useSyncExternalStore(subscribe, () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", () => "UTC");
  return (
    <form method="get" role="search" aria-label={t("aria")} className="flex flex-wrap items-end gap-x-3 gap-y-3">
      {Object.entries(hidden).map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}
      <input type="hidden" name="tz" value={tz} />
      <div className="grid min-w-52 flex-1 gap-1.5">
        <Label htmlFor={`${id}-q`}>{t("search")}</Label>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input id={`${id}-q`} name="q" type="search" defaultValue={q} maxLength={100} placeholder={searchLabel} className="pl-9" />
        </div>
      </div>
      {field && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-field`}>{field.label}</Label>
          <Select id={`${id}-field`} name={field.name} defaultValue={field.value}>
            {field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-from`}>{t("from")}</Label>
        <Input id={`${id}-from`} name="from" type="date" defaultValue={from} className="w-40" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-to`}>{t("to")}</Label>
        <Input id={`${id}-to`} name="to" type="date" defaultValue={to} className="w-40" />
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit" variant="outline">{t("apply")}</Button>
        {active && <Button asChild variant="ghost"><Link href={clearHref}>{t("clear")}</Link></Button>}
      </div>
      <p className="type-meta basis-full">{t("tzNote", { tz: tz.replace(/_/g, " ") })}</p>
    </form>
  );
}
