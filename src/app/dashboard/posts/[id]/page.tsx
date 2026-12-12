import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Copy, ExternalLink, MapPin, Pencil, RotateCw } from "lucide-react";
import { ConfirmForm } from "@/components/confirm-form";
import { Col, Grid } from "@/components/grid";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PlatformLabel } from "@/components/platform-icon";
import { Section } from "@/components/section";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { MediaStrip } from "./media-strip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { LocalTime } from "@/components/local-time";
import { redactString } from "@/lib/redact";
import { getServerMessage } from "@/i18n/server";
import { PLATFORM_LABEL, snippet } from "@/lib/posts/format";
import { canCancelTarget, canDeletePost, canMarkPublished, canRetry, canModifyScheduled, canRetryAnyway, failedCount, isEditableDraft, UNKNOWN_MESSAGE, type PostStatus, type TargetStatus } from "@/lib/posts/logic";
import { createClient } from "@/lib/supabase/server";
import { sweepStuckTargets } from "@/services/publishing/transitions";
import { cancelScheduledAction, cancelTargetAction, deletePostAction, duplicatePostAction, markPublishedAction, publishNowAction, retryAllFailedAction, retryTargetAction, retryUnknownTargetAction, unscheduleAction } from "../actions";
import { RescheduleForm } from "./reschedule-form";

export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const t = await getTranslations("post");
  const tc = await getTranslations("common");
  const tm = await getServerMessage();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await sweepStuckTargets(user.id); // interim sweeper: stuck in-flight targets become `unknown`

  const { data: post } = await supabase
    .from("posts")
    .select(
      "id, caption, status, location_id, location_name, version, scheduled_at, created_at, published_at, post_media(storage_path, position, media_type, duration_ms), post_targets(id, platform, status, caption_override, last_error, platform_post_url, attempt_count, published_at, social_accounts(display_name, username), publish_attempts(id, started_at, finished_at, outcome, error, n8n_execution_id))",
    )
    .eq("id", id)
    .maybeSingle();
  if (!post) notFound();

  const orderedMedia = [...post.post_media].sort((a, b) => a.position - b.position);
  const { data: signedMedia } = orderedMedia.length ? await supabase.storage.from("post-media").createSignedUrls(orderedMedia.map((m) => m.storage_path), 600) : { data: [] };
  const mediaUrl = new Map((signedMedia ?? []).map((x) => [x.path, x.signedUrl]));
  const mediaStrip = orderedMedia.flatMap((m) => {
    const url = mediaUrl.get(m.storage_path);
    return url ? [{ url, type: m.media_type === "video" ? ("video" as const) : ("image" as const), durationMs: m.duration_ms }] : [];
  });
  const status = post.status as PostStatus;
  const targets = [...post.post_targets].sort((a, b) => a.platform.localeCompare(b.platform));
  const statuses = targets.map((tg) => tg.status as TargetStatus);
  const nFailed = failedCount(statuses);
  const scheduledOpen = canModifyScheduled(status, statuses);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t("eyebrow")}
        title={snippet(post.caption, 70, tc("noCaption"))}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <StatusBadge status={post.status} />
            {post.location_name && <span className="type-meta flex items-center gap-1"><MapPin aria-hidden className="size-3.5" /> {post.location_name}</span>}
            <span className="type-meta tabular">{t("created")} <LocalTime iso={post.created_at} />{post.published_at && <> · {t("published")} <LocalTime iso={post.published_at} /></>}</span>
          </span>
        }
        actions={
          <>
            <Button asChild variant="outline"><Link href="/dashboard/posts">{t("allPosts")}</Link></Button>
            {nFailed > 0 && (
              <form action={retryAllFailedAction}>
                <input type="hidden" name="post_id" value={post.id} />
                <Button type="submit" variant="outline"><RotateCw /> {t("retryAll", { n: nFailed })}</Button>
              </form>
            )}
            <form action={duplicatePostAction}>
              <input type="hidden" name="post_id" value={post.id} />
              <Button type="submit" variant="outline"><Copy /> {t("duplicate")}</Button>
            </form>
            {(isEditableDraft(status) || scheduledOpen) && <Button asChild><Link href={`/dashboard/posts/${post.id}/edit`}><Pencil /> {t("edit")}</Link></Button>}
          </>
        }
      />
      {sp.error && <Notice tone="error">{sp.error}</Notice>}
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}

      <Grid>
        <Col span={8} className="space-y-10">
          <Section eyebrow={t("content")} title={t("captionAndMedia")}>
            <div className="space-y-4 border-y border-border py-5">
              {mediaStrip.length > 0 && <MediaStrip items={mediaStrip} />}
              <p className="min-w-0 text-[15px] leading-relaxed whitespace-pre-wrap">{post.caption || tc("noCaption")}</p>
            </div>
          </Section>

          <Section eyebrow={t("delivery")} title={t("targets")}>
            <Table className="min-w-[640px]">
              <caption className="sr-only">{t("targetsCaption")}</caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{tc("account")}</TableHead>
                  <TableHead>{tc("status")}</TableHead>
                  <TableHead>{t("detail")}</TableHead>
                  <TableHead>{tc("actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.map((tg) => {
                  const s = tg.status as TargetStatus;
                  const attempts = [...tg.publish_attempts].sort((a, b) => b.started_at.localeCompare(a.started_at));
                  return (
                    <TableRow key={tg.id}>
                      <TableCell className="space-y-1">
                        <PlatformLabel platform={tg.platform} className="font-medium" />
                        <p className="type-meta">{tg.social_accounts?.display_name ?? tg.social_accounts?.username ?? ""}</p>
                      </TableCell>
                      <TableCell className="space-y-1">
                        <StatusBadge status={tg.status} />
                        <p className="type-meta">{t("attempts", { n: tg.attempt_count })}</p>
                      </TableCell>
                      <TableCell className="space-y-2 text-[13px]">
                        {s === "unknown" ? (
                          <p role="alert" className="text-danger">{tm(UNKNOWN_MESSAGE)}</p>
                        ) : (
                          tg.last_error && <p role="alert" className="text-danger">{redactString(tg.last_error)}</p>
                        )}
                        {tg.caption_override && <p className="whitespace-pre-wrap rounded-sm bg-surface-2 p-2 text-xs"><span className="font-medium">{t("captionForPlatform")}</span> {tg.caption_override}</p>}
                        {tg.published_at && <p className="type-meta">{t("publishedAt")} <LocalTime iso={tg.published_at} /></p>}
                        {tg.platform_post_url && (
                          <a href={tg.platform_post_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-4 hover:text-muted-foreground">
                            {t("viewOn", { platform: PLATFORM_LABEL[tg.platform] ?? tg.platform })} <ExternalLink className="size-3.5" />
                          </a>
                        )}
                        {attempts.length > 0 && (
                          <details>
                            <summary className="type-meta font-medium">{t("attemptHistory", { n: attempts.length })}</summary>
                            <ul className="mt-2 divide-y divide-border border-y border-border text-xs">
                              {attempts.map((a) => (
                                <li key={a.id} className="py-2">
                                  <span className="font-medium"><LocalTime iso={a.started_at} /></span> · {a.outcome ? (t.has(`outcomes.${a.outcome}`) ? t(`outcomes.${a.outcome}`) : a.outcome) : t("inProgress")}
                                  {a.n8n_execution_id && <span className="text-muted-foreground"> · {t("n8nExecution", { id: a.n8n_execution_id })}</span>}
                                  {a.error && <p className="text-muted-foreground">{redactString(a.error)}</p>}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-2">
                          {canRetry(s) && (
                            <form action={retryTargetAction}>
                              <input type="hidden" name="target_id" value={tg.id} />
                              <Button type="submit" size="sm" variant="outline"><RotateCw /> {t("retry")}</Button>
                            </form>
                          )}
                          {canMarkPublished(s) && (
                            <details className="rounded-md border border-border p-2">
                              <summary className="text-[13px] font-medium">{t("markPublished")}</summary>
                              <form action={markPublishedAction} className="mt-2 flex flex-col gap-2">
                                <input type="hidden" name="target_id" value={tg.id} />
                                <Input name="url" type="url" placeholder={t("linkPlaceholder")} className="w-60" aria-label={t("postUrl")} />
                                <Button type="submit" size="sm">{t("confirmPublished")}</Button>
                              </form>
                            </details>
                          )}
                          {canRetryAnyway(s) && (
                            <ConfirmForm
                              action={retryUnknownTargetAction}
                              title={t("retryAnywayTitle")}
                              description={t("retryAnywayBody")}
                              triggerLabel={t("retryAnyway")}
                              confirmLabel={t("retryAndRisk")}
                              variant="destructive"
                            >
                              <input type="hidden" name="target_id" value={tg.id} />
                            </ConfirmForm>
                          )}
                          {canCancelTarget(s) && (
                            <form action={cancelTargetAction}>
                              <input type="hidden" name="target_id" value={tg.id} />
                              <Button type="submit" size="sm" variant="outline">{t("removeFromPost")}</Button>
                            </form>
                          )}
                          {!canRetry(s) && !canMarkPublished(s) && !canRetryAnyway(s) && !canCancelTarget(s) && <span className="type-meta">-</span>}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Section>
        </Col>

        <Col span={4} className="space-y-10">
          {status === "scheduled" && post.scheduled_at && (
            <Section eyebrow={t("schedule")} title={t("scheduledTitle")}>
              <div className="space-y-4 border-y border-border py-4">
                <p className="text-sm font-medium"><LocalTime iso={post.scheduled_at} /></p>
                {scheduledOpen ? (
                  <div className="flex flex-col items-start gap-2">
                    <RescheduleForm postId={post.id} version={post.version} />
                    <form action={publishNowAction}>
                      <input type="hidden" name="post_id" value={post.id} />
                      <input type="hidden" name="version" value={post.version} />
                      <Button type="submit" size="sm">{t("publishNow")}</Button>
                    </form>
                    <form action={unscheduleAction}>
                      <input type="hidden" name="post_id" value={post.id} />
                      <input type="hidden" name="version" value={post.version} />
                      <Button type="submit" size="sm" variant="outline">{t("unschedule")}</Button>
                    </form>
                    <ConfirmForm
                      action={cancelScheduledAction}
                      title={t("cancelScheduledTitle")}
                      description={t("cancelScheduledBody")}
                      triggerLabel={t("cancelScheduledTrigger")}
                      confirmLabel={t("cancelPost")}
                      variant="destructive"
                    >
                      <input type="hidden" name="post_id" value={post.id} />
                      <input type="hidden" name="version" value={post.version} />
                    </ConfirmForm>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("publishingStarted")}</p>
                )}
              </div>
            </Section>
          )}

          <Section eyebrow={t("dangerZone")} title={t("deleteTitle")}>
            <div className="space-y-4 border-y border-border py-4">
              <p className="text-sm text-muted-foreground">
                {t.rich("deleteInfo", { b: (c) => <strong className="text-foreground">{c}</strong> })}
              </p>
              {canDeletePost(statuses) ? (
                <ConfirmForm
                  action={deletePostAction}
                  title={t("deleteConfirmTitle")}
                  description={t("deleteConfirmBody")}
                  triggerLabel={t("deleteTrigger")}
                  confirmLabel={t("deleteConfirm")}
                  variant="destructive"
                >
                  <input type="hidden" name="post_id" value={post.id} />
                </ConfirmForm>
              ) : (
                <p className="text-sm text-muted-foreground">{t("cantDelete")}</p>
              )}
            </div>
          </Section>
        </Col>
      </Grid>
    </div>
  );
}
