import Link from "next/link";
import { CaretLeft, CaretRight, Plus } from "@phosphor-icons/react/dist/ssr";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { SegmentedNav } from "@/components/segmented-control";
import { Button } from "@/components/ui/button";
import { monthParam, monthQueryRange, parseMonth, shiftMonth } from "@/lib/calendar";
import { snippet } from "@/lib/posts/format";
import { createClient } from "@/lib/supabase/server";
import { CalendarView, type CalendarEntry } from "./calendar-view";

export const dynamic = "force-dynamic";
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const now = new Date();
  const current = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
  const month = parseMonth(sp.month, current);
  const { from, to } = monthQueryRange(month);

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
      title: p.title?.trim() || snippet(p.caption, 60),
      status: p.status,
      platforms: [...new Set(p.post_targets.map((t) => t.platform))],
    }];
  });

  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const href = (m: { year: number; month: number }) => `/dashboard/calendar?month=${monthParam(m)}`;
  const isCurrent = monthParam(month) === monthParam(current);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Calendar"
        description="Scheduled, published and failed posts by day."
        actions={<Button asChild variant="accent"><Link href="/dashboard/posts/new"><Plus /> New post</Link></Button>}
      />
      {error && <Notice tone="error">Could not load posts for this month. Try again.</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-section" aria-live="polite">{MONTH_NAMES[month.month - 1]} {month.year}</h2>
        <SegmentedNav
          label="Month"
          items={[
            { key: "prev", href: href(prev), label: <><CaretLeft aria-hidden className="size-4" /> Prev</>, ariaLabel: "Previous month", active: false },
            { key: "today", href: "/dashboard/calendar", label: "Today", active: isCurrent },
            { key: "next", href: href(next), label: <>Next <CaretRight aria-hidden className="size-4" /></>, ariaLabel: "Next month", active: false },
          ]}
        />
      </div>
      <CalendarView month={month} entries={entries} todayIso={now.toISOString()} />
    </div>
  );
}
