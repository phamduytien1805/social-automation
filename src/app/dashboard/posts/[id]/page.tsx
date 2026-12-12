import Link from "next/link";
import { notFound } from "next/navigation";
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
  const statuses = targets.map((t) => t.status as TargetStatus);
  const nFailed = failedCount(statuses);
  const scheduledOpen = canModifyScheduled(status, statuses);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Post"
        title={snippet(post.caption, 70)}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <StatusBadge status={post.status} />
            {post.location_name && <span className="type-meta flex items-center gap-1"><MapPin aria-hidden className="size-3.5" /> {post.location_name}</span>}
            <span className="type-meta tabular">Created <LocalTime iso={post.created_at} />{post.published_at && <> · Published <LocalTime iso={post.published_at} /></>}</span>
          </span>
        }
        actions={
          <>
            <Button asChild variant="outline"><Link href="/dashboard/posts">All posts</Link></Button>
            {nFailed > 0 && (
              <form action={retryAllFailedAction}>
                <input type="hidden" name="post_id" value={post.id} />
                <Button type="submit" variant="outline"><RotateCw /> Retry all failed ({nFailed})</Button>
              </form>
            )}
            <form action={duplicatePostAction}>
              <input type="hidden" name="post_id" value={post.id} />
              <Button type="submit" variant="outline"><Copy /> Duplicate</Button>
            </form>
            {(isEditableDraft(status) || scheduledOpen) && <Button asChild><Link href={`/dashboard/posts/${post.id}/edit`}><Pencil /> Edit</Link></Button>}
          </>
        }
      />
      {sp.error && <Notice tone="error">{sp.error}</Notice>}
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}

      <Grid>
        <Col span={8} className="space-y-10">
          <Section eyebrow="Content" title="Caption and media">
            <div className="space-y-4 border-y border-border py-5">
              {mediaStrip.length > 0 && <MediaStrip items={mediaStrip} />}
              <p className="min-w-0 text-[15px] leading-relaxed whitespace-pre-wrap">{post.caption || "(no caption)"}</p>
            </div>
          </Section>

          <Section eyebrow="Delivery" title="Targets">
            <Table className="min-w-[640px]">
              <caption className="sr-only">Publishing status per account</caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Account</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Detail</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.map((t) => {
                  const s = t.status as TargetStatus;
                  const attempts = [...t.publish_attempts].sort((a, b) => b.started_at.localeCompare(a.started_at));
                  return (
                    <TableRow key={t.id}>
                      <TableCell className="space-y-1">
                        <PlatformLabel platform={t.platform} className="font-medium" />
                        <p className="type-meta">{t.social_accounts?.display_name ?? t.social_accounts?.username ?? ""}</p>
                      </TableCell>
                      <TableCell className="space-y-1">
                        <StatusBadge status={t.status} />
                        <p className="type-meta">Attempts: {t.attempt_count}</p>
                      </TableCell>
                      <TableCell className="space-y-2 text-[13px]">
                        {s === "unknown" ? (
                          <p role="alert" className="text-danger">{UNKNOWN_MESSAGE}</p>
                        ) : (
                          t.last_error && <p role="alert" className="text-danger">{redactString(t.last_error)}</p>
                        )}
                        {t.caption_override && <p className="whitespace-pre-wrap rounded-sm bg-surface-2 p-2 text-xs"><span className="font-medium">Caption for this platform:</span> {t.caption_override}</p>}
                        {t.published_at && <p className="type-meta">Published <LocalTime iso={t.published_at} /></p>}
                        {t.platform_post_url && (
                          <a href={t.platform_post_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-4 hover:text-muted-foreground">
                            View on {PLATFORM_LABEL[t.platform] ?? t.platform} <ExternalLink className="size-3.5" />
                          </a>
                        )}
                        {attempts.length > 0 && (
                          <details>
                            <summary className="type-meta font-medium">Attempt history ({attempts.length})</summary>
                            <ul className="mt-2 divide-y divide-border border-y border-border text-xs">
                              {attempts.map((a) => (
                                <li key={a.id} className="py-2">
                                  <span className="font-medium"><LocalTime iso={a.started_at} /></span> · {a.outcome ?? "in progress"}
                                  {a.n8n_execution_id && <span className="text-muted-foreground"> · n8n execution {a.n8n_execution_id}</span>}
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
                              <input type="hidden" name="target_id" value={t.id} />
                              <Button type="submit" size="sm" variant="outline"><RotateCw /> Retry</Button>
                            </form>
                          )}
                          {canMarkPublished(s) && (
                            <details className="rounded-md border border-border p-2">
                              <summary className="text-[13px] font-medium">Mark as published</summary>
                              <form action={markPublishedAction} className="mt-2 flex flex-col gap-2">
                                <input type="hidden" name="target_id" value={t.id} />
                                <Input name="url" type="url" placeholder="Link to the post (optional)" className="w-60" aria-label="Post URL" />
                                <Button type="submit" size="sm">Confirm published</Button>
                              </form>
                            </details>
                          )}
                          {canRetryAnyway(s) && (
                            <ConfirmForm
                              action={retryUnknownTargetAction}
                              title="Retry anyway?"
                              description="We don't know whether this was already published. Retrying may create a duplicate post on the platform. Check the platform first if you are unsure."
                              triggerLabel="Retry anyway"
                              confirmLabel="Retry and risk a duplicate"
                              variant="destructive"
                            >
                              <input type="hidden" name="target_id" value={t.id} />
                            </ConfirmForm>
                          )}
                          {canCancelTarget(s) && (
                            <form action={cancelTargetAction}>
                              <input type="hidden" name="target_id" value={t.id} />
                              <Button type="submit" size="sm" variant="outline">Remove from this post</Button>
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
            <Section eyebrow="Schedule" title="Scheduled">
              <div className="space-y-4 border-y border-border py-4">
                <p className="text-sm font-medium"><LocalTime iso={post.scheduled_at} /></p>
                {scheduledOpen ? (
                  <div className="flex flex-col items-start gap-2">
                    <RescheduleForm postId={post.id} version={post.version} />
                    <form action={publishNowAction}>
                      <input type="hidden" name="post_id" value={post.id} />
                      <input type="hidden" name="version" value={post.version} />
                      <Button type="submit" size="sm">Publish now</Button>
                    </form>
                    <form action={unscheduleAction}>
                      <input type="hidden" name="post_id" value={post.id} />
                      <input type="hidden" name="version" value={post.version} />
                      <Button type="submit" size="sm" variant="outline">Unschedule (back to draft)</Button>
                    </form>
                    <ConfirmForm
                      action={cancelScheduledAction}
                      title="Cancel this scheduled post?"
                      description="It will not be published. The post stays in your history as cancelled."
                      triggerLabel="Cancel scheduled post"
                      confirmLabel="Cancel post"
                      variant="destructive"
                    >
                      <input type="hidden" name="post_id" value={post.id} />
                      <input type="hidden" name="version" value={post.version} />
                    </ConfirmForm>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Publishing has started for part of this post, so it can no longer be edited, rescheduled or cancelled here.</p>
                )}
              </div>
            </Section>
          )}

          <Section eyebrow="Danger zone" title="Delete post">
            <div className="space-y-4 border-y border-border py-4">
              <p className="text-sm text-muted-foreground">
                Deleting removes this post and its uploaded image from this app only. Posts already published on Facebook, Instagram or Threads are <strong className="text-foreground">not</strong> deleted there.
              </p>
              {canDeletePost(statuses) ? (
                <ConfirmForm
                  action={deletePostAction}
                  title="Delete this post?"
                  description="This removes the post, its history and its image from this app. Anything already published on the platforms stays there and must be deleted on the platform itself."
                  triggerLabel="Delete post"
                  confirmLabel="Delete"
                  variant="destructive"
                >
                  <input type="hidden" name="post_id" value={post.id} />
                </ConfirmForm>
              ) : (
                <p className="text-sm text-muted-foreground">Can&apos;t delete while publishing.</p>
              )}
            </div>
          </Section>
        </Col>
      </Grid>
    </div>
  );
}
