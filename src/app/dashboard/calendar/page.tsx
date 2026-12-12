import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { dayKeyInZone, daysQueryRange, monthParam, monthQueryRange, parseDay, parseMonth, parseView, shiftDay, shiftMonth, weekDays, weekStart } from "@/lib/calendar";
import { formatDayKey, monthYearLabel } from "@/i18n/format";
import { snippet } from "@/lib/posts/format";
import { createClient } from "@/lib/supabase/server";
import { CalendarView, DayView, WeekView, type CalendarEntry } from "./calendar-view";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; view?: string; date?: string }> }) {
  const sp = await searchParams;
  const [t, tc, locale] = await Promise.all([getTranslations("calendar"), getTranslations("common"), getLocale()]);
  const now = new Date();
  const current = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
  const month = parseMonth(sp.month, current);
  const view = parseView(sp.view);
  const today = dayKeyInZone(now.toISOString(), "UTC");
  const date = parseDay(sp.date, today);
  const days = view === "week" ? weekDays(date) : [date];
  const { from, to } = view === "month" ? monthQueryRange(month) : daysQueryRange(days[0], days[days.length - 1]);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("posts")
    .select("id, title, caption, status, scheduled_at, published_at, post_targets(platform)")
    .neq("status", "draft")
    .or(`and(scheduled_at.gte.${from},scheduled_at.lt.${to}),and(published_at.gte.${from},published_at.lt.${to})`)
    .limit(500);

  const entries: CalendarEntry[] = (data ?? []).flatMap((p) => {
    const at = p.published_at ?? p.scheduled_at;
    if (!at) return [];
    return [{
      id: p.id,
      at,
      title: p.title?.trim() || snippet(p.caption, 60, tc("noCaption")),
      status: p.status,
      platforms: [...new Set(p.post_targets.map((tg) => tg.platform))],
    }];
  });

  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const q = (o: Record<string, string>) => `/dashboard/calendar?${new URLSearchParams(o)}`;
  const href = (m: { year: number; month: number }) => q({ month: monthParam(m) });
  const isCurrent = monthParam(month) === monthParam(current);
  const step = view === "week" ? 7 : 1;
  const nav = (key: string) => q({ view, date: key });
  const fmt = (k: string, o: Intl.DateTimeFormatOptions) => formatDayKey(locale, k, o);
  const heading = view === "month" ? monthYearLabel(locale, month.year, month.month) : view === "week" ? t("range", { from: fmt(weekStart(date), { day: "numeric", month: "short" }), to: fmt(weekDays(date)[6], { day: "numeric", month: "short", year: "numeric" }) }) : fmt(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const views = [["month", t("month"), q({ month: monthParam(month) })], ["week", t("week"), q({ view: "week", date: view === "month" ? `${month.year}-${String(month.month).padStart(2, "0")}-${isCurrent ? today.slice(8) : "01"}` : date })], ["day", t("day"), q({ view: "day", date: view === "month" ? `${month.year}-${String(month.month).padStart(2, "0")}-${isCurrent ? today.slice(8) : "01"}` : date })]] as const;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tc("contentEyebrow")}
        title={t("title")}
        description={t("description")}
        actions={<Button asChild variant="accent"><Link href="/dashboard/posts/new"><Plus /> {tc("newPost")}</Link></Button>}
      />
      {error && <Notice tone="error">{t("loadError")}</Notice>}
      <nav aria-label={t("viewNav")} className="flex gap-1.5">
        {views.map(([v, label, h]) => (
          <Button key={v} asChild variant={v === view ? "default" : "outline"} size="sm"><Link href={h} aria-current={v === view ? "page" : undefined}>{label}</Link></Button>
        ))}
      </nav>
      <nav aria-label={t("period")} className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-section" aria-live="polite">{heading}</h2>
        <div className="flex items-center gap-2">
          {view === "month" ? (
            <>
              <Button asChild variant="outline" size="sm"><Link href={href(prev)} aria-label={t("prevMonth")}><ChevronLeft /> {t("prev")}</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href="/dashboard/calendar" aria-current={isCurrent ? "date" : undefined}>{t("today")}</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={href(next)} aria-label={t("nextMonth")}>{t("next")} <ChevronRight /></Link></Button>
            </>
          ) : (
            <>
              <Button asChild variant="outline" size="sm"><Link href={nav(shiftDay(date, -step))} aria-label={view === "week" ? t("prevWeek") : t("prevDay")}><ChevronLeft /> {t("prev")}</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={nav(today)}>{t("today")}</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={nav(shiftDay(date, step))} aria-label={view === "week" ? t("nextWeek") : t("nextDay")}>{t("next")} <ChevronRight /></Link></Button>
            </>
          )}
        </div>
      </nav>
      {view === "month" && <CalendarView month={month} entries={entries} todayIso={now.toISOString()} />}
      {view === "week" && <WeekView date={date} entries={entries} todayIso={now.toISOString()} />}
      {view === "day" && <DayView date={date} entries={entries} todayIso={now.toISOString()} />}
    </div>
  );
}
