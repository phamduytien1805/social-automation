"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { CalendarDays } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PlatformIcon } from "@/components/platform-icon";
import { StatusBadge } from "@/components/status-badge";
import { buildMonthGrid, bucketByDay, weekDays, type MonthRef } from "@/lib/calendar";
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
      className="flex min-w-0 items-center gap-1.5 border-l-2 border-border px-1.5 py-1 text-[12px] leading-tight transition-colors duration-150 hover:bg-surface-2 data-[danger=true]:border-danger"
      data-danger={e.status === "failed"}
    >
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
    return <EmptyState icon={CalendarDays} title={`Nothing in ${MONTH_NAMES[month.month - 1]} ${month.year}`} description="Scheduled, published and failed posts appear here on the day they go out." />;
  }

  return (
    <>
      <p className="type-meta">Times shown in {tz.replace(/_/g, " ")}.</p>
      {/* Desktop month grid */}
      <div role="grid" aria-label={`${MONTH_NAMES[month.month - 1]} ${month.year}`} className="hidden border-t border-l border-border md:block">
        <div role="row" className="grid grid-cols-7 bg-surface-2">
          {WEEKDAYS.map((w) => (
            <div key={w} role="columnheader" className="type-eyebrow border-r border-b border-border px-2 py-2">{w}</div>
          ))}
        </div>
        {weeks.map((week, i) => (
          <div key={i} role="row" className="grid grid-cols-7">
            {week.map((d) => {
              const list = byDay.get(d.key) ?? [];
              const shown = list.slice(0, 3);
              return (
                <div
                  key={d.key}
                  role="gridcell"
                  className={cn("min-h-28 min-w-0 space-y-1 border-r border-b border-border p-1.5", !d.inMonth && "bg-surface-2/50 text-muted-foreground")}
                >
                  <p className={cn("tabular text-[12px] font-medium", d.key === today && "inline-flex size-5 items-center justify-center rounded-sm bg-foreground text-background")}>
                    {d.day}
                    {d.key === today && <span className="sr-only"> (today)</span>}
                  </p>
                  {d.inMonth && shown.map((e) => <Entry key={e.id} e={e} tz={tz} />)}
                  {d.inMonth && list.length > shown.length && (
                    <p className="type-meta px-1.5">+{list.length - shown.length} more (see Posts)</p>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <Agenda keys={agendaDays} byDay={byDay} today={today} tz={tz} />
    </>
  );
}

const DAY_LABEL = (k: string) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
};

/** Day-grouped list. `mobileOnly` hides it from md up (the month and week grids replace it there). */
function Agenda({ keys, byDay, today, tz, mobileOnly = true }: { keys: string[]; byDay: Map<string, CalendarEntry[]>; today: string; tz: string; mobileOnly?: boolean }) {
  return (
    <ol className={cn("divide-y divide-border border-y border-border", mobileOnly && "md:hidden")} aria-label="Agenda">
      {keys.map((k) => (
        <li key={k} className="space-y-2 py-3">
          <h3 className="type-eyebrow">{DAY_LABEL(k)}{k === today && " (today)"}</h3>
          <ul className="space-y-2">
            {(byDay.get(k) ?? []).map((e) => (
              <li key={e.id}>
                <Link href={`/dashboard/posts/${e.id}`} className="flex items-center gap-3 py-1 transition-colors duration-150 hover:bg-surface-2/60">
                  <time dateTime={e.at} className="tabular w-12 shrink-0 text-[13px] text-muted-foreground" suppressHydrationWarning>{timeLabel(e.at, tz)}</time>
                  <span className="flex shrink-0 gap-1">{e.platforms.map((p) => <PlatformIcon key={p} platform={p} />)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm">{e.title}</span>
                  <StatusBadge status={e.status} />
                </Link>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

const todayKeyIn = (todayIso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(todayIso));

/** Week: 7 day columns (md+), each entry list sorted by time; below md the same days as an agenda. */
export function WeekView({ date, entries, todayIso }: { date: string; entries: CalendarEntry[]; todayIso: string }) {
  const tz = useTimeZone();
  const keys = weekDays(date);
  const byDay = bucketByDay(entries, tz);
  const today = todayKeyIn(todayIso, tz);
  const withEntries = keys.filter((k) => byDay.has(k));
  return (
    <>
      <p className="type-meta">Times shown in {tz.replace(/_/g, " ")}.</p>
      <div role="grid" aria-label="Week" className="hidden border-t border-l border-border md:block">
        <div role="row" className="grid grid-cols-7">
          {keys.map((k, i) => (
            <div key={k} role="columnheader" className="type-eyebrow border-r border-b border-border bg-surface-2 px-2 py-2">
              {WEEKDAYS[i]} <span className={cn("tabular", k === today && "ml-1 inline-flex min-w-5 items-center justify-center rounded-sm bg-foreground px-1 text-background")}>{Number(k.slice(8))}{k === today && <span className="sr-only"> (today)</span>}</span>
            </div>
          ))}
        </div>
        <div role="row" className="grid grid-cols-7">
          {keys.map((k) => (
            <div key={k} role="gridcell" className="min-h-64 min-w-0 space-y-1 border-r border-b border-border p-1.5">
              {(byDay.get(k) ?? []).map((e) => <Entry key={e.id} e={e} tz={tz} />)}
            </div>
          ))}
        </div>
      </div>
      {withEntries.length === 0 ? <EmptyState className="md:hidden" icon={CalendarDays} title="Nothing this week" description="Scheduled, published and failed posts appear here on the day they go out." /> : <Agenda keys={withEntries} byDay={byDay} today={today} tz={tz} />}
    </>
  );
}

/** Day: a time-ordered list. */
export function DayView({ date, entries, todayIso }: { date: string; entries: CalendarEntry[]; todayIso: string }) {
  const tz = useTimeZone();
  const byDay = bucketByDay(entries, tz);
  const today = todayKeyIn(todayIso, tz);
  if (!byDay.has(date)) return <EmptyState icon={CalendarDays} title="Nothing on this day" description="Scheduled, published and failed posts appear here on the day they go out." />;
  return (
    <>
      <p className="type-meta">Times shown in {tz.replace(/_/g, " ")}.</p>
      <Agenda keys={[date]} byDay={byDay} today={today} tz={tz} mobileOnly={false} />
    </>
  );
}
