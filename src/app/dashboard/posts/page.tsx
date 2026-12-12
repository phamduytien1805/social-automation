import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChevronLeft, ChevronRight, FileText, Plus } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { LinkTabs } from "@/components/link-tabs";
import { ListFilters } from "@/components/list-filters";
import { LocalTime } from "@/components/local-time";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PLATFORM_NAME, PlatformIcon } from "@/components/platform-icon";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { snippet } from "@/lib/posts/format";
import { dateRangeToUtc, ilikeOrFilter, parseDateKey, parseSearchText, parseTimeZone, queryString } from "@/lib/search";
import { parseStatusFilter, STATUS_FILTERS, statusesForFilter } from "@/lib/posts/logic";
import { createClient } from "@/lib/supabase/server";
import { sweepStuckTargets } from "@/services/publishing/transitions";
import { RowMenu } from "./row-menu";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 50;
const PLATFORMS = ["all", "facebook", "instagram", "threads"] as const;
const SELECT = "id, caption, title, status, scheduled_at, created_at, published_at, post_media(storage_path, position), post_targets(id, status, platform, social_accounts(display_name))";
// Platform filter: an aliased INNER embed keeps only posts that have a target on the platform without trimming the listed targets.
const SELECT_BY_PLATFORM = `${SELECT}, platform_match:post_targets!inner(platform)`;

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string; platform?: string; q?: string; field?: string; from?: string; to?: string; tz?: string; page?: string; notice?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getTranslations("posts");
  const tc = await getTranslations("common");
  const ts = await getTranslations("status");
  const noCaption = tc("noCaption");
  const filter = parseStatusFilter(sp.status);
  const page = Math.max(0, Number.parseInt(sp.page ?? "0", 10) || 0);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await sweepStuckTargets(user.id);

  const platform = PLATFORMS.find((p) => p === sp.platform) ?? "all";
  const search = parseSearchText(sp.q);
  const field = sp.field === "scheduled" ? "scheduled" : "created";
  const from = parseDateKey(sp.from);
  const to = parseDateKey(sp.to);
  const tz = parseTimeZone(sp.tz);
  const range = dateRangeToUtc(from, to, tz);
  const dateColumn = field === "scheduled" ? "scheduled_at" : "created_at";

  const base = supabase.from("posts").select(SELECT);
  let q = platform === "all" ? base : (supabase.from("posts").select(SELECT_BY_PLATFORM) as unknown as typeof base);
  const statuses = statusesForFilter(filter);
  if (statuses) q = q.in("status", statuses);
  if (platform !== "all") q = q.eq("platform_match.platform", platform);
  const or = ilikeOrFilter(["title", "caption"], search);
  if (or) q = q.or(or);
  if (range.fromIso) q = q.gte(dateColumn, range.fromIso);
  if (range.toIso) q = q.lt(dateColumn, range.toIso);
  q = q.order("created_at", { ascending: false }).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE); // one extra row tells us whether there is a next page
  const { data } = await q;
  const posts = (data ?? []).slice(0, PAGE_SIZE);
  const hasNext = (data?.length ?? 0) > PAGE_SIZE;

  const paths = posts.map((p) => [...p.post_media].sort((a, b) => a.position - b.position)[0]?.storage_path).filter((x): x is string => !!x);
  const thumbs = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await supabase.storage.from("post-media").createSignedUrls(paths, 600);
    for (const s of signed ?? []) if (s.path && s.signedUrl) thumbs.set(s.path, s.signedUrl);
  }
  const filtersActive = !!(search || from || to || platform !== "all");
  const href = (o: { status?: string; platform?: string; page?: number } = {}) =>
    `/dashboard/posts${queryString({ status: o.status ?? filter, platform: o.platform ?? platform, q: search, field: from || to ? field : undefined, from, to, tz: from || to ? tz : undefined, page: o.page }, { status: "all", platform: "all", field: "created" })}`;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tc("contentEyebrow")}
        title={t("title")}
        description={t("description")}
        actions={<Button asChild variant="accent"><Link href="/dashboard/posts/new"><Plus /> {tc("newPost")}</Link></Button>}
      />
      {sp.error && <Notice tone="error">{sp.error}</Notice>}
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}
      <div className="space-y-2">
        <LinkTabs label={t("filterStatus")} items={STATUS_FILTERS.map((f) => ({ href: href({ status: f }), label: t(`filters.${f}`), active: f === filter }))} />
        <LinkTabs label={t("filterPlatform")} items={PLATFORMS.map((p) => ({ href: href({ platform: p }), label: p === "all" ? tc("allPlatforms") : PLATFORM_NAME[p], active: p === platform }))} />
      </div>
      <ListFilters
        hidden={{ status: filter === "all" ? "" : filter, platform: platform === "all" ? "" : platform }}
        q={search}
        from={from}
        to={to}
        field={{ name: "field", value: field, label: t("dateIs"), options: [{ value: "created", label: t("created") }, { value: "scheduled", label: t("scheduledFor") }] }}
        searchLabel={t("searchLabel")}
        clearHref={`/dashboard/posts${queryString({ status: filter }, { status: "all" })}`}
        active={filtersActive}
      />
      {posts.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={filter === "all" && !filtersActive ? t("emptyTitle") : t("noMatchTitle")}
          description={filter === "all" && !filtersActive ? t("emptyHint") : t("noMatchHint")}
          action={filter === "all" && !filtersActive ? <Button asChild variant="accent"><Link href="/dashboard/posts/new"><Plus /> {tc("newPost")}</Link></Button> : undefined}
        />
      ) : (
        <Table>
          <caption className="sr-only">{t("tableCaption")}</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{tc("post")}</TableHead>
              <TableHead className="hidden md:table-cell">{tc("platforms")}</TableHead>
              <TableHead>{tc("status")}</TableHead>
              <TableHead className="hidden md:table-cell">{tc("date")}</TableHead>
              <TableHead className="text-right"><span className="sr-only">{tc("actions")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {posts.map((p) => {
              const first = [...p.post_media].sort((a, b) => a.position - b.position)[0];
              const thumb = first ? thumbs.get(first.storage_path) : undefined;
              const when = p.status === "scheduled" && p.scheduled_at
                ? <><span className="type-label block">{t("whenScheduled")}</span><LocalTime iso={p.scheduled_at} /></>
                : p.published_at
                  ? <><span className="type-label block">{t("whenPublished")}</span><LocalTime iso={p.published_at} /></>
                  : <><span className="type-label block">{t("whenCreated")}</span><LocalTime iso={p.created_at} /></>;
              return (
                <TableRow key={p.id}>
                  <TableCell className="max-w-0 w-full md:w-[44%]">
                    <div className="flex items-start gap-3">
                      {thumb && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb} alt="" className="size-12 shrink-0 rounded-sm border border-border object-cover" />
                      )}
                      <div className="min-w-0 space-y-1">
                        <Link href={`/dashboard/posts/${p.id}`} className="line-clamp-2 text-sm font-medium underline-offset-4 hover:underline">{p.title?.trim() || snippet(p.caption, 120, noCaption)}</Link>
                        <p className="type-meta tabular md:hidden">{when}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <ul className="flex items-center gap-2.5">
                      {p.post_targets.map((tg) => (
                        <li key={tg.id} title={`${PLATFORM_NAME[tg.platform] ?? tg.platform}${tg.social_accounts?.display_name ? ` - ${tg.social_accounts.display_name}` : ""}: ${ts(tg.status)}`}>
                          <PlatformIcon platform={tg.platform} title={`${PLATFORM_NAME[tg.platform] ?? tg.platform}, ${ts(tg.status)}`} />
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell><StatusBadge status={p.status} /></TableCell>
                  <TableCell className="type-meta tabular hidden whitespace-nowrap md:table-cell [&_.type-label]:text-foreground">{when}</TableCell>
                  <TableCell className="text-right">
                    <RowMenu postId={p.id} editable={p.status === "draft" || p.status === "scheduled"} label={p.title?.trim() || snippet(p.caption, 40, noCaption)} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {(page > 0 || hasNext) && (
        <nav aria-label={tc("pagination")} className="flex gap-2">
          {page > 0 && <Button asChild variant="outline" size="sm"><Link href={href({ page: page - 1 })}><ChevronLeft /> {t("newer")}</Link></Button>}
          {hasNext && <Button asChild variant="outline" size="sm"><Link href={href({ page: page + 1 })}>{t("older")} <ChevronRight /></Link></Button>}
        </nav>
      )}
    </div>
  );
}
