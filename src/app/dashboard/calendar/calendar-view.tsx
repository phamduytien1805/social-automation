"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { CalendarBlank, XCircle } from "@phosphor-icons/react/dist/ssr";
import { EmptyState } from "@/components/empty-state";
import { PlatformIcon } from "@/components/platform-icon";
import { StatusBadge } from "@/components/status-badge";
import { Tile } from "@/components/tile";
import { buildMonthGrid, bucketByDay, type MonthRef } from "@/lib/calendar";
import { cn } from "@/lib/utils";

export interface CalendarEntry {
  id: string;
  /** UTC ISO instant the entry sits at (published_at, else scheduled_at). */
  at: string;
  title: string;
  status: string;
  platforms: string[];
}

const subscribe = () => () => {};
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Browser zone on the client; UTC for the server render and the hydration pass (same pattern as LocalTime). */
function useTimeZone(): string {
  return useSyncExternalStore(
    subscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    () => "UTC",
  );
}

function timeLabel(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(new Date(iso));
}

function Entry({ e, tz }: { e: CalendarEntry; tz: string }) {
  return (
    <Link
      href={`/dashboard/posts/${e.id}`}
      className="focus-ring motion-bento flex min-w-0 items-center gap-1.5 rounded-pill bg-chip px-2.5 py-1 text-[12px] leading-tight transition-colors outline-none hover:bg-chip-strong"
    >
      {e.status === "failed" && <XCircle aria-hidden className="size-3.5 shrink-0 text-danger" />}
      <time dateTime={e.at} className="tabular shrink-0 text-muted-foreground" suppressHydrationWarning>{timeLabel(e.at, tz)}</time>
      <span className="flex shrink-0 gap-0.5">{e.platforms.map((p) => <PlatformIcon key={p} platform={p} className="size-3" />)}</span>
      <span className="min-w-0 truncate">{e.title}</span>
      <span className="sr-only">, {e.status.replace(/_/g, " ")}</span>
    </Link>
  );
}

export function CalendarView({ month, entries, todayIso }: { month: MonthRef; entries: CalendarEntry[]; todayIso: string }) {
  const tz = useTimeZone();
  const weeks = buildMonthGrid(month);
  const byDay = bucketByDay(entries, tz);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(todayIso));
  const inMonthKeys = weeks.flat().filter((d) => d.inMonth).map((d) => d.key);
  const agendaDays = inMonthKeys.filter((k) => byDay.has(k));
  const empty = agendaDays.length === 0;

  if (empty) {
    return <EmptyState icon={CalendarBlank} tone="purple" title={`Nothing in ${MONTH_NAMES[month.month - 1]} ${month.year}`} description="Scheduled, published and failed posts appear here on the day they go out." />;
  }

  return (
    <Tile padded={false} className="p-4 md:p-6">
      <p className="type-meta mb-4">Times shown in {tz.replace(/_/g, " ")}.</p>
      {/* Desktop month grid */}
      <div role="grid" aria-label={`${MONTH_NAMES[month.month - 1]} ${month.year}`} className="hidden space-y-1.5 md:block">
        <div role="row" className="grid grid-cols-7 gap-1.5">
          {WEEKDAYS.map((w) => (
            <div key={w} role="columnheader" className="px-2 pb-1 text-[13px] font-medium text-muted-foreground">{w}</div>
          ))}
        </div>
        {weeks.map((week, i) => (
          <div key={i} role="row" className="grid grid-cols-7 gap-1.5">
            {week.map((d) => {
              const list = byDay.get(d.key) ?? [];
              const shown = list.slice(0, 3);
              return (
                <div
                  key={d.key}
                  role="gridcell"
                  className={cn("min-h-28 min-w-0 space-y-1 rounded-md p-2", d.inMonth ? "bg-surface-2" : "text-muted-foreground opacity-60")}
                >
                  <p className={cn("tabular text-[13px] font-medium", d.key === today && "inline-flex h-6 min-w-6 items-center justify-center rounded-pill bg-primary px-1.5 text-primary-foreground")}>
                    {d.day}
                    {d.key === today && <span className="sr-only"> (today)</span>}
                  </p>
                  {d.inMonth && shown.map((e) => <Entry key={e.id} e={e} tz={tz} />)}
                  {d.inMonth && list.length > shown.length && (
                    <p className="type-meta px-2">+{list.length - shown.length} more (see Posts)</p>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* Mobile agenda */}
      <ol className="divide-y divide-border md:hidden" aria-label="Agenda">
        {agendaDays.map((k) => {
          const [y, m, d] = k.split("-").map(Number);
          const label = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
          return (
            <li key={k} className="space-y-2 py-4 first:pt-0 last:pb-0">
              <h3 className="text-[15px] font-semibold">
                {k === today ? <span className="inline-flex h-6 items-center rounded-pill bg-primary px-2.5 text-[13px] text-primary-foreground">{label}<span className="sr-only"> (today)</span></span> : label}
              </h3>
              <ul className="space-y-1">
                {(byDay.get(k) ?? []).map((e) => (
                  <li key={e.id}>
                    <Link href={`/dashboard/posts/${e.id}`} className="focus-ring motion-bento flex items-center gap-3 rounded-md px-1 py-2 transition-colors outline-none hover:bg-surface-2">
                      <time dateTime={e.at} className="tabular w-12 shrink-0 text-[14px] text-muted-foreground" suppressHydrationWarning>{timeLabel(e.at, tz)}</time>
                      <span className="flex shrink-0 gap-1">{e.platforms.map((p) => <PlatformIcon key={p} platform={p} />)}</span>
                      <span className="min-w-0 flex-1 truncate text-[15px]">{e.title}</span>
                      <StatusBadge status={e.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </Tile>
  );
}
