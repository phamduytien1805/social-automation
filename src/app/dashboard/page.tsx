import Link from "next/link";
import { CalendarBlank, CheckCircle, ClockCountdown, ClockCounterClockwise, Plus, PlugsConnected, WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { EmptyState } from "@/components/empty-state";
import { LocalTime } from "@/components/local-time";
import { PageHeader } from "@/components/page-header";
import { StatTile, Tile } from "@/components/tile";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { redactString } from "@/lib/redact";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardPage() {
  const supabase = await createClient();
  const count = (q: { count: number | null }) => q.count ?? 0;
  const head = { count: "exact", head: true } as const;

  const [total, published, scheduled, failed, accounts, upcoming, recent] = await Promise.all([
    supabase.from("posts").select("id", head),
    supabase.from("posts").select("id", head).in("status", ["published", "partially_published"]),
    supabase.from("posts").select("id", head).eq("status", "scheduled"),
    supabase.from("posts").select("id", head).eq("status", "failed"),
    supabase.from("social_accounts").select("id", head).eq("status", "active"),
    supabase.from("posts").select("id,title,scheduled_at").eq("status", "scheduled")
      .order("scheduled_at", { ascending: true }).limit(5),
    supabase.from("publish_attempts").select("id,outcome,started_at,error")
      .order("started_at", { ascending: false }).limit(5),
  ]);

  const failedCount = count(failed);
  return (
    <div className="space-y-10">
      <PageHeader
        size="display"
        title="Overview"
        description="Publishing status across your connected accounts."
        actions={<Button asChild size="lg"><Link href="/dashboard/posts/new"><Plus /> New post</Link></Button>}
      />

      {/* Bento: 4 columns, 20px gap, dense flow. The first KPI is the black stage tile. */}
      <div className="grid grid-flow-dense auto-rows-[minmax(240px,auto)] grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile stage className="sm:col-span-2 lg:row-span-2" label="Total posts" value={count(total)} href="/dashboard/posts" linkLabel="View all posts" />
        <StatTile icon={CheckCircle} tone="green" label="Published" value={count(published)} href="/dashboard/posts?status=published" />
        <StatTile icon={CalendarBlank} tone="purple" label="Scheduled" value={count(scheduled)} href="/dashboard/posts?status=scheduled" />
        <StatTile icon={WarningCircle} tone="pink" label="Failed" value={failedCount} hint={failedCount > 0 ? "Needs attention" : undefined} href="/dashboard/posts?status=failed" />
        <StatTile icon={PlugsConnected} tone="orange" label="Connected accounts" value={count(accounts)} href="/dashboard/social-accounts" />

        <Tile padded={false} className="flex flex-col sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 p-6 pb-3 md:px-8 md:pt-7">
            <h2 className="type-section">Upcoming scheduled</h2>
            <div className="flex gap-1">
              <Button asChild variant="ghost" size="sm"><Link href="/dashboard/calendar">Calendar</Link></Button>
              <Button asChild variant="ghost" size="sm"><Link href="/dashboard/posts?status=scheduled">View all</Link></Button>
            </div>
          </div>
          {upcoming.data?.length ? (
            <ul className="divide-y divide-border px-6 pb-4 md:px-8">
              {upcoming.data.map((p) => (
                <li key={p.id}>
                  <Link href={`/dashboard/posts/${p.id}`} className="focus-ring motion-bento flex items-baseline justify-between gap-4 rounded-sm py-3.5 transition-colors hover:text-accent">
                    <span className="truncate text-[15px] font-medium">{p.title || "Untitled"}</span>
                    <span className="type-meta tabular shrink-0">{p.scheduled_at ? <LocalTime iso={p.scheduled_at} /> : "Unscheduled"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState bare icon={ClockCountdown} tone="purple" title="Nothing scheduled" description="Scheduled posts will appear here in the order they publish." />
            </div>
          )}
        </Tile>

        <Tile padded={false} className="flex flex-col sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 p-6 pb-3 md:px-8 md:pt-7">
            <h2 className="type-section">Recent publishing attempts</h2>
            <Button asChild variant="ghost" size="sm"><Link href="/dashboard/history">View all</Link></Button>
          </div>
          {recent.data?.length ? (
            <Table bare>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>When</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>Detail</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recent.data.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="tabular whitespace-nowrap text-[14px]"><LocalTime iso={a.started_at} /></TableCell>
                    <TableCell><StatusBadge status={a.outcome ?? "in_progress"} /></TableCell>
                    <TableCell className="max-w-0 truncate text-[14px] text-muted-foreground">{a.error ? redactString(a.error) : "-"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState bare icon={ClockCounterClockwise} tone="orange" title="No activity yet" description="Publishing attempts are logged here as posts go out." />
            </div>
          )}
        </Tile>
      </div>
    </div>
  );
}
