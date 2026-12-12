import Link from "next/link";
import { ArrowUpRight, CalendarClock, History, Plus } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { LocalTime } from "@/components/local-time";
import { PlatformLabel } from "@/components/platform-icon";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatRate, platformStats } from "@/lib/stats";
import { redactString } from "@/lib/redact";
import { createClient } from "@/lib/supabase/server";

/** KPI tile: a bordered block that links to the filtered list. `featured` = 2x2 with a 2px red top rule and a large numeral. */
function KpiTile({ label, value, hint, href, featured, className }: {
  label: string; value: number; hint?: string; href: string; featured?: boolean; className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group flex min-h-36 min-w-0 flex-col justify-between gap-6 rounded-md border border-border bg-surface p-5 transition-colors duration-150 hover:bg-surface-2/60 md:p-6",
        featured && "border-t-2 border-t-brand sm:col-span-2 lg:row-span-2 lg:p-8",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="type-eyebrow">{label}</p>
        <ArrowUpRight aria-hidden className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
      </div>
      <div className="space-y-1">
        <p className={cn("type-page tabular leading-none", featured && "text-[clamp(4rem,9vw,7rem)] tracking-[-0.04em]")}>{value}</p>
        {hint && <p className="type-meta">{hint}</p>}
      </div>
    </Link>
  );
}

function Panel({ title, actions, children, className }: { title: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-surface sm:col-span-2", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-5 md:px-6">
        <h2 className="type-section">{title}</h2>
        <div className="flex items-center gap-1">{actions}</div>
      </div>
      {children}
    </section>
  );
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const count = (q: { count: number | null }) => q.count ?? 0;
  const head = { count: "exact", head: true } as const;

  const sinceDate = new Date();
  sinceDate.setUTCDate(sinceDate.getUTCDate() - 30);
  const since = sinceDate.toISOString();
  const [total, published, scheduled, failed, accounts, upcoming, recent, attempts] = await Promise.all([
    supabase.from("posts").select("id", head),
    supabase.from("posts").select("id", head).in("status", ["published", "partially_published"]),
    supabase.from("posts").select("id", head).eq("status", "scheduled"),
    supabase.from("posts").select("id", head).eq("status", "failed"),
    supabase.from("social_accounts").select("id", head).eq("status", "active"),
    supabase.from("posts").select("id,title,scheduled_at").eq("status", "scheduled")
      .order("scheduled_at", { ascending: true }).limit(5),
    supabase.from("publish_attempts").select("id,outcome,started_at,error")
      .order("started_at", { ascending: false }).limit(5),
    supabase.from("publish_attempts").select("outcome, post_targets!inner(platform)").gte("started_at", since).limit(5000),
  ]);
  const stats = platformStats((attempts.data ?? []).map((a) => ({ outcome: a.outcome, platform: a.post_targets.platform })));

  const failedCount = count(failed);
  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow="Overview"
        title="Dashboard"
        description="Publishing status across your connected accounts."
        actions={<Button asChild variant="accent"><Link href="/dashboard/posts/new"><Plus /> New post</Link></Button>}
      />

      {/* Bento arrangement, Swiss rendering: 4 cols (lg) / 2 (sm-md) / 1, dense flow, 20px gap; flat 1px-bordered tiles. */}
      <div className="grid grid-flow-dense grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile featured label="Total posts" value={count(total)} href="/dashboard/posts" />
        <KpiTile label="Published" value={count(published)} href="/dashboard/posts?status=published" />
        <KpiTile label="Scheduled" value={count(scheduled)} href="/dashboard/posts?status=scheduled" />
        <KpiTile label="Failed" value={failedCount} hint={failedCount > 0 ? "Needs attention" : undefined} href="/dashboard/posts?status=failed" />
        <KpiTile label="Connected accounts" value={count(accounts)} href="/dashboard/social-accounts" />

        <Panel
          title="Upcoming scheduled"
          actions={<><Button asChild variant="ghost" size="sm"><Link href="/dashboard/calendar">Calendar</Link></Button><Button asChild variant="ghost" size="sm"><Link href="/dashboard/posts?status=scheduled">View all</Link></Button></>}
        >
          {upcoming.data?.length ? (
            <ul className="divide-y divide-border">
              {upcoming.data.map((p) => (
                <li key={p.id}>
                  <Link href={`/dashboard/posts/${p.id}`} className="flex items-baseline justify-between gap-4 px-5 py-3 transition-colors duration-150 hover:bg-surface-2/60 md:px-6">
                    <span className="truncate text-sm font-medium">{p.title || "Untitled"}</span>
                    <span className="type-meta tabular shrink-0">{p.scheduled_at ? <LocalTime iso={p.scheduled_at} /> : "Unscheduled"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-5 md:px-6">
              <EmptyState className="border-y-0" icon={CalendarClock} title="Nothing scheduled" description="Scheduled posts will appear here in the order they publish." />
            </div>
          )}
        </Panel>

        <Panel title="Recent publishing attempts" actions={<Button asChild variant="ghost" size="sm"><Link href="/dashboard/history">View all</Link></Button>}>
          {recent.data?.length ? (
            <div className="-mb-px">
              <Table>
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
                      <TableCell className="tabular whitespace-nowrap text-[13px]"><LocalTime iso={a.started_at} /></TableCell>
                      <TableCell><StatusBadge status={a.outcome ?? "in_progress"} /></TableCell>
                      <TableCell className="max-w-0 truncate text-[13px] text-muted-foreground">{a.error ? redactString(a.error) : "-"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="px-5 md:px-6">
              <EmptyState className="border-y-0" icon={History} title="No activity yet" description="Publishing attempts are logged here as posts go out." />
            </div>
          )}
        </Panel>

        <Panel title="By platform" className="lg:col-span-2" actions={<Button asChild variant="ghost" size="sm"><Link href="/dashboard/history">History</Link></Button>}>
          {stats.overall.published + stats.overall.failed + stats.overall.unknown === 0 ? (
            <div className="px-5 md:px-6">
              <EmptyState className="border-y-0" icon={History} title="No attempts in the last 30 days" description="Per-platform results appear here once posts have been published." />
            </div>
          ) : (
            <div className="-mb-px">
              <Table>
                <caption className="sr-only">Publishing attempts per platform, last 30 days</caption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Platform</TableHead>
                    <TableHead className="text-right">Published</TableHead>
                    <TableHead className="text-right">Failed</TableHead>
                    <TableHead>Success rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...stats.perPlatform, stats.overall].map((p) => (
                    <TableRow key={p.platform}>
                      <TableCell className="font-medium">{p.platform === "all" ? "Overall" : <PlatformLabel platform={p.platform} />}</TableCell>
                      <TableCell className="tabular text-right">{p.published}</TableCell>
                      <TableCell className="tabular text-right">{p.failed}{p.unknown > 0 && <span className="type-meta"> (+{p.unknown} unknown)</span>}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div aria-hidden className="h-1.5 w-24 shrink-0 bg-surface-2"><div className="h-full bg-foreground" style={{ width: `${Math.round((p.rate ?? 0) * 100)}%` }} /></div>
                          <span className="tabular text-[13px]">{formatRate(p.rate)}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="type-meta px-5 py-3 md:px-6">Last 30 days, counted per publishing attempt (a retry is a new attempt). Success rate = published / (published + failed).</p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
