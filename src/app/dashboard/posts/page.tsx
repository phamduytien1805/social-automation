import Link from "next/link";
import { CaretLeft, CaretRight, FileText, Plus } from "@phosphor-icons/react/dist/ssr";
import { EmptyState } from "@/components/empty-state";
import { LocalTime } from "@/components/local-time";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PLATFORM_NAME, PlatformIcon } from "@/components/platform-icon";
import { SegmentedNav } from "@/components/segmented-control";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { snippet } from "@/lib/posts/format";
import { FILTER_LABELS, parseStatusFilter, STATUS_FILTERS, statusLabel, statusesForFilter } from "@/lib/posts/logic";
import { createClient } from "@/lib/supabase/server";
import { sweepStuckTargets } from "@/services/publishing/transitions";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 50;

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string; page?: string; notice?: string; error?: string }> }) {
  const sp = await searchParams;
  const filter = parseStatusFilter(sp.status);
  const page = Math.max(0, Number.parseInt(sp.page ?? "0", 10) || 0);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await sweepStuckTargets(user.id);

  let q = supabase
    .from("posts")
    .select("id, caption, status, scheduled_at, created_at, published_at, post_media(storage_path, position), post_targets(id, status, platform, social_accounts(display_name))")
    .order("created_at", { ascending: false })
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE); // one extra row tells us whether there is a next page
  const statuses = statusesForFilter(filter);
  if (statuses) q = q.in("status", statuses);
  const { data } = await q;
  const posts = (data ?? []).slice(0, PAGE_SIZE);
  const hasNext = (data?.length ?? 0) > PAGE_SIZE;

  const paths = posts.map((p) => [...p.post_media].sort((a, b) => a.position - b.position)[0]?.storage_path).filter((x): x is string => !!x);
  const thumbs = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await supabase.storage.from("post-media").createSignedUrls(paths, 600);
    for (const s of signed ?? []) if (s.path && s.signedUrl) thumbs.set(s.path, s.signedUrl);
  }
  const href = (status: string, p = 0) => `/dashboard/posts?${new URLSearchParams({ ...(status !== "all" ? { status } : {}), ...(p ? { page: String(p) } : {}) })}`;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Posts"
        description="Every draft, scheduled and published post."
        actions={<Button asChild variant="accent"><Link href="/dashboard/posts/new"><Plus /> New post</Link></Button>}
      />
      {sp.error && <Notice tone="error">{sp.error}</Notice>}
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}
      <SegmentedNav label="Filter by status" items={STATUS_FILTERS.map((f) => ({ key: f, href: href(f), label: FILTER_LABELS[f], active: f === filter }))} />
      {posts.length === 0 ? (
        <EmptyState
          icon={FileText}
          tone="purple"
          title={filter === "all" ? "No posts yet" : "No posts with this status"}
          description={filter === "all" ? "Create your first post to publish or schedule it." : "Try another filter."}
          action={filter === "all" ? <Button asChild variant="accent"><Link href="/dashboard/posts/new"><Plus /> New post</Link></Button> : undefined}
        />
      ) : (
        <Table>
          <caption className="sr-only">Posts, newest first</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Post</TableHead>
              <TableHead className="hidden md:table-cell">Platforms</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden md:table-cell">Date</TableHead>
              <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {posts.map((p) => {
              const first = [...p.post_media].sort((a, b) => a.position - b.position)[0];
              const thumb = first ? thumbs.get(first.storage_path) : undefined;
              const when = p.status === "scheduled" && p.scheduled_at
                ? <><span className="type-label block">Scheduled</span><LocalTime iso={p.scheduled_at} /></>
                : p.published_at
                  ? <><span className="type-label block">Published</span><LocalTime iso={p.published_at} /></>
                  : <><span className="type-label block">Created</span><LocalTime iso={p.created_at} /></>;
              return (
                <TableRow key={p.id}>
                  <TableCell className="max-w-0 w-full md:w-[44%]">
                    <div className="flex items-start gap-3">
                      {thumb && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb} alt="" className="size-14 shrink-0 rounded-sm object-cover" />
                      )}
                      <div className="min-w-0 space-y-1">
                        <Link href={`/dashboard/posts/${p.id}`} className="line-clamp-2 text-[15px] font-medium underline-offset-4 hover:text-accent hover:underline">{snippet(p.caption)}</Link>
                        <p className="type-meta tabular md:hidden">{when}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <ul className="flex items-center gap-2.5">
                      {p.post_targets.map((t) => (
                        <li key={t.id} title={`${PLATFORM_NAME[t.platform] ?? t.platform}${t.social_accounts?.display_name ? ` - ${t.social_accounts.display_name}` : ""}: ${statusLabel(t.status)}`}>
                          <PlatformIcon platform={t.platform} title={`${PLATFORM_NAME[t.platform] ?? t.platform}, ${statusLabel(t.status)}`} />
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell><StatusBadge status={p.status} /></TableCell>
                  <TableCell className="type-meta tabular hidden whitespace-nowrap md:table-cell [&_.type-label]:text-foreground">{when}</TableCell>
                  <TableCell className="text-right">
                    <Button asChild variant="outline" size="sm"><Link href={`/dashboard/posts/${p.id}`}>View</Link></Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {(page > 0 || hasNext) && (
        <nav aria-label="Pagination" className="flex gap-2">
          {page > 0 && <Button asChild variant="outline" size="sm"><Link href={href(filter, page - 1)}><CaretLeft /> Newer</Link></Button>}
          {hasNext && <Button asChild variant="outline" size="sm"><Link href={href(filter, page + 1)}>Older <CaretRight /></Link></Button>}
        </nav>
      )}
    </div>
  );
}
