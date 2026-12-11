import Link from "next/link";
import { AtSign, Camera, Plus, ThumbsUp } from "lucide-react";
import { PostStatusBadge } from "@/components/post-status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LocalTime } from "@/components/local-time";
import { snippet } from "@/lib/posts/format";
import { FILTER_LABELS, parseStatusFilter, STATUS_FILTERS, statusesForFilter } from "@/lib/posts/logic";
import { createClient } from "@/lib/supabase/server";
import { sweepStuckTargets } from "@/services/publishing/transitions";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 50;
const Icon = ({ p }: { p: string }) => (p === "instagram" ? <Camera className="size-3.5" /> : p === "threads" ? <AtSign className="size-3.5" /> : <ThumbsUp className="size-3.5" />);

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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Posts</h1>
        <Button asChild><Link href="/dashboard/posts/new"><Plus /> New post</Link></Button>
      </div>
      {sp.error && <p role="alert" className="text-sm text-destructive">{sp.error}</p>}
      {sp.notice && <p className="text-sm text-muted-foreground">{sp.notice}</p>}
      <nav className="flex flex-wrap gap-2" aria-label="Filter by status">
        {STATUS_FILTERS.map((f) => (
          <Button key={f} asChild size="sm" variant={f === filter ? "default" : "outline"}>
            <Link href={href(f)} aria-current={f === filter ? "page" : undefined}>{FILTER_LABELS[f]}</Link>
          </Button>
        ))}
      </nav>
      {posts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{filter === "all" ? "No posts yet." : "No posts with this status."}</p>
      ) : (
        <div className="space-y-2">
          {posts.map((p) => {
            const first = [...p.post_media].sort((a, b) => a.position - b.position)[0];
            const thumb = first ? thumbs.get(first.storage_path) : undefined;
            return (
              <Link key={p.id} href={`/dashboard/posts/${p.id}`} className="block">
                <Card className="transition-colors hover:bg-muted/40">
                  <CardContent className="flex items-start gap-3 py-3">
                    {thumb && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumb} alt="" className="size-16 shrink-0 rounded-md border object-cover" />
                    )}
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="text-sm">{snippet(p.caption)}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <PostStatusBadge status={p.status} />
                        {p.status === "scheduled" && p.scheduled_at && <span className="text-xs font-medium"><LocalTime iso={p.scheduled_at} prefix="for " /></span>}
                        {p.post_targets.map((t) => (
                          <span key={t.id} className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={t.social_accounts?.display_name ?? t.platform}>
                            <Icon p={t.platform} /> <PostStatusBadge status={t.status} />
                          </span>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Created <LocalTime iso={p.created_at} />{p.published_at && <> · Published <LocalTime iso={p.published_at} /></>}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
      {(page > 0 || hasNext) && (
        <div className="flex gap-2">
          {page > 0 && <Button asChild variant="outline" size="sm"><Link href={href(filter, page - 1)}>Newer</Link></Button>}
          {hasNext && <Button asChild variant="outline" size="sm"><Link href={href(filter, page + 1)}>Older</Link></Button>}
        </div>
      )}
    </div>
  );
}
