import Link from "next/link";
import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { LinkTabs } from "@/components/link-tabs";
import { ListFilters } from "@/components/list-filters";
import { LocalTime } from "@/components/local-time";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon, PLATFORM_NAME } from "@/components/platform-icon";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { snippet } from "@/lib/posts/format";
import { redactString } from "@/lib/redact";
import { dateRangeToUtc, ilikeOrFilter, parseDateKey, parseSearchText, parseTimeZone, queryString } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 50;

const OUTCOMES = ["all", "success", "failed", "unknown"] as const;
const OUTCOME_LABEL: Record<(typeof OUTCOMES)[number], string> = { all: "All", success: "Succeeded", failed: "Failed", unknown: "Unknown" };
const PLATFORMS = ["all", "facebook", "instagram", "threads"] as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ outcome?: string; platform?: string; q?: string; from?: string; to?: string; tz?: string; page?: string }> }) {
  const sp = await searchParams;
  const outcome = OUTCOMES.find((o) => o === sp.outcome) ?? "all";
  const platform = PLATFORMS.find((p) => p === sp.platform) ?? "all";
  const page = Math.max(0, Number.parseInt(sp.page ?? "0", 10) || 0);

  const search = parseSearchText(sp.q);
  const from = parseDateKey(sp.from);
  const to = parseDateKey(sp.to);
  const tz = parseTimeZone(sp.tz);
  const range = dateRangeToUtc(from, to, tz);
  const supabase = await createClient();
  let q = supabase
    .from("publish_attempts")
    .select("id, outcome, error, started_at, n8n_execution_id, post_targets!inner(platform, post_id, posts!inner(id, title, caption), social_accounts(display_name, platform_account_id))")
    .order("started_at", { ascending: false })
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE); // one extra row tells us whether there is a next page
  if (outcome !== "all") q = q.eq("outcome", outcome);
  if (platform !== "all") q = q.eq("post_targets.platform", platform);
  const or = ilikeOrFilter(["title", "caption"], search);
  if (or) q = q.or(or, { referencedTable: "post_targets.posts" });
  if (range.fromIso) q = q.gte("started_at", range.fromIso);
  if (range.toIso) q = q.lt("started_at", range.toIso);
  const { data, error } = await q;
  const rows = (data ?? []).slice(0, PAGE_SIZE);
  const hasNext = (data?.length ?? 0) > PAGE_SIZE;

  const filtersActive = !!(search || from || to);
  const href = (o: { outcome?: string; platform?: string; page?: number } = {}) =>
    `/dashboard/history${queryString({ outcome: o.outcome ?? outcome, platform: o.platform ?? platform, q: search, from, to, tz: from || to ? tz : undefined, page: o.page }, { outcome: "all", platform: "all" })}`;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Content" title="History" description="Every publishing attempt, newest first." />
      {error && <Notice tone="error">Could not load publishing history. Try again.</Notice>}
      <div className="space-y-2">
        <LinkTabs label="Filter by outcome" items={OUTCOMES.map((o) => ({ href: href({ outcome: o }), label: OUTCOME_LABEL[o], active: o === outcome }))} />
        <LinkTabs label="Filter by platform" items={PLATFORMS.map((p) => ({ href: href({ platform: p }), label: p === "all" ? "All platforms" : PLATFORM_NAME[p], active: p === platform }))} />
      </div>
      <ListFilters
        hidden={{ outcome: outcome === "all" ? "" : outcome, platform: platform === "all" ? "" : platform }}
        q={search}
        from={from}
        to={to}
        searchLabel="Post title or caption"
        clearHref={`/dashboard/history${queryString({ outcome, platform }, { outcome: "all", platform: "all" })}`}
        active={filtersActive}
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={History}
          title={outcome === "all" && platform === "all" && !filtersActive ? "No publishing history yet" : "No attempts match these filters"}
          description={outcome === "all" && platform === "all" && !filtersActive ? "Attempts are logged here each time a post is sent to a platform." : "Try another filter, search or date range."}
        />
      ) : (
        <Table className="min-w-[860px]">
          <caption className="sr-only">Publishing attempts, newest first</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Time</TableHead>
              <TableHead>Post</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Outcome</TableHead>
              <TableHead>Error</TableHead>
              <TableHead>Execution</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((a) => {
              const t = a.post_targets;
              const post = t?.posts;
              const acct = t?.social_accounts;
              const err = a.error ? redactString(a.error) : null;
              return (
                <TableRow key={a.id}>
                  <TableCell className="tabular whitespace-nowrap text-[13px]"><LocalTime iso={a.started_at} /></TableCell>
                  <TableCell className="max-w-56 text-[13px]">
                    {post ? (
                      <Link href={`/dashboard/posts/${post.id}`} className="block truncate font-medium underline-offset-4 hover:underline">
                        {post.title?.trim() || snippet(post.caption, 60)}
                      </Link>
                    ) : <span className="text-muted-foreground">Deleted post</span>}
                  </TableCell>
                  <TableCell className="text-[13px]">
                    <span className="flex items-center gap-2">
                      {t && <PlatformIcon platform={t.platform} title={PLATFORM_NAME[t.platform]} />}
                      <span className="truncate">{acct?.display_name ?? acct?.platform_account_id ?? "Unknown account"}</span>
                    </span>
                  </TableCell>
                  <TableCell><StatusBadge status={a.outcome ?? "in_progress"} /></TableCell>
                  <TableCell className="max-w-64 text-[13px] text-muted-foreground">
                    {err ? (
                      <details>
                        <summary className="cursor-pointer truncate" title={err}>{err}</summary>
                        <p className="mt-1 break-words whitespace-pre-wrap">{err}</p>
                      </details>
                    ) : "-"}
                  </TableCell>
                  <TableCell className="font-mono text-xs break-all text-muted-foreground">{a.n8n_execution_id ?? "-"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {(page > 0 || hasNext) && (
        <nav aria-label="Pagination" className="flex items-center justify-between">
          {page > 0 ? <Button asChild variant="outline" size="sm"><Link href={href({ page: page - 1 })}><ChevronLeft /> Previous</Link></Button> : <span />}
          <span className="type-meta tabular">Page {page + 1}</span>
          {hasNext ? <Button asChild variant="outline" size="sm"><Link href={href({ page: page + 1 })}>Next <ChevronRight /></Link></Button> : <span />}
        </nav>
      )}
    </div>
  );
}
