import Link from "next/link";
import { CaretLeft, CaretRight, ClockCounterClockwise } from "@phosphor-icons/react/dist/ssr";
import { EmptyState } from "@/components/empty-state";
import { LocalTime } from "@/components/local-time";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon, PLATFORM_NAME } from "@/components/platform-icon";
import { SegmentedNav } from "@/components/segmented-control";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { snippet } from "@/lib/posts/format";
import { redactString } from "@/lib/redact";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 50;

const OUTCOMES = ["all", "success", "failed", "unknown"] as const;
const OUTCOME_LABEL: Record<(typeof OUTCOMES)[number], string> = { all: "All", success: "Succeeded", failed: "Failed", unknown: "Unknown" };
const PLATFORMS = ["all", "facebook", "instagram", "threads"] as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ outcome?: string; platform?: string; page?: string }> }) {
  const sp = await searchParams;
  const outcome = OUTCOMES.find((o) => o === sp.outcome) ?? "all";
  const platform = PLATFORMS.find((p) => p === sp.platform) ?? "all";
  const page = Math.max(0, Number.parseInt(sp.page ?? "0", 10) || 0);

  const supabase = await createClient();
  let q = supabase
    .from("publish_attempts")
    .select("id, outcome, error, started_at, n8n_execution_id, post_targets!inner(platform, post_id, posts(id, title, caption), social_accounts(display_name, platform_account_id))")
    .order("started_at", { ascending: false })
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE); // one extra row tells us whether there is a next page
  if (outcome !== "all") q = q.eq("outcome", outcome);
  if (platform !== "all") q = q.eq("post_targets.platform", platform);
  const { data, error } = await q;
  const rows = (data ?? []).slice(0, PAGE_SIZE);
  const hasNext = (data?.length ?? 0) > PAGE_SIZE;

  const href = (o: string, p: string, n = 0) =>
    `/dashboard/history?${new URLSearchParams({ ...(o !== "all" ? { outcome: o } : {}), ...(p !== "all" ? { platform: p } : {}), ...(n ? { page: String(n) } : {}) })}`;

  return (
    <div className="space-y-8">
      <PageHeader title="History" description="Every publishing attempt, newest first." />
      {error && <Notice tone="error">Could not load publishing history. Try again.</Notice>}
      <div className="flex flex-wrap gap-3">
        <SegmentedNav label="Filter by outcome" items={OUTCOMES.map((o) => ({ key: o, href: href(o, platform), label: OUTCOME_LABEL[o], active: o === outcome }))} />
        <SegmentedNav label="Filter by platform" items={PLATFORMS.map((p) => ({ key: p, href: href(outcome, p), label: p === "all" ? "All platforms" : PLATFORM_NAME[p], active: p === platform }))} />
      </div>
      {rows.length === 0 ? (
        <EmptyState
          icon={ClockCounterClockwise}
          tone="orange"
          title={outcome === "all" && platform === "all" ? "No publishing history yet" : "No attempts match these filters"}
          description={outcome === "all" && platform === "all" ? "Attempts are logged here each time a post is sent to a platform." : "Try another filter."}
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
                  <TableCell className="tabular whitespace-nowrap text-[14px]"><LocalTime iso={a.started_at} /></TableCell>
                  <TableCell className="max-w-56 text-[14px]">
                    {post ? (
                      <Link href={`/dashboard/posts/${post.id}`} className="block truncate font-medium underline-offset-4 hover:text-accent hover:underline">
                        {post.title?.trim() || snippet(post.caption, 60)}
                      </Link>
                    ) : <span className="text-muted-foreground">Deleted post</span>}
                  </TableCell>
                  <TableCell className="text-[14px]">
                    <span className="flex items-center gap-2">
                      {t && <PlatformIcon platform={t.platform} title={PLATFORM_NAME[t.platform]} />}
                      <span className="truncate">{acct?.display_name ?? acct?.platform_account_id ?? "Unknown account"}</span>
                    </span>
                  </TableCell>
                  <TableCell><StatusBadge status={a.outcome ?? "in_progress"} /></TableCell>
                  <TableCell className="max-w-64 text-[14px] text-muted-foreground">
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
          {page > 0 ? <Button asChild variant="outline" size="sm"><Link href={href(outcome, platform, page - 1)}><CaretLeft /> Previous</Link></Button> : <span />}
          <span className="type-meta tabular">Page {page + 1}</span>
          {hasNext ? <Button asChild variant="outline" size="sm"><Link href={href(outcome, platform, page + 1)}>Next <CaretRight /></Link></Button> : <span />}
        </nav>
      )}
    </div>
  );
}
