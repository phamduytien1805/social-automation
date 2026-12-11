import Link from "next/link";
import { notFound } from "next/navigation";
import { AtSign, Camera, ExternalLink, Pencil, RotateCw, ThumbsUp } from "lucide-react";
import { ConfirmForm } from "@/components/confirm-form";
import { PostStatusBadge } from "@/components/post-status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LocalTime } from "@/components/local-time";
import { redactString } from "@/lib/redact";
import { PLATFORM_LABEL } from "@/lib/posts/format";
import { canCancelTarget, canDeletePost, canMarkPublished, canRetry, canModifyScheduled, canRetryAnyway, failedCount, isEditableDraft, UNKNOWN_MESSAGE, type PostStatus, type TargetStatus } from "@/lib/posts/logic";
import { createClient } from "@/lib/supabase/server";
import { sweepStuckTargets } from "@/services/publishing/transitions";
import { cancelScheduledAction, cancelTargetAction, deletePostAction, markPublishedAction, publishNowAction, retryAllFailedAction, retryTargetAction, retryUnknownTargetAction, unscheduleAction } from "../actions";
import { RescheduleForm } from "./reschedule-form";

export const dynamic = "force-dynamic";
const Icon = ({ p }: { p: string }) => (p === "instagram" ? <Camera className="size-4" /> : p === "threads" ? <AtSign className="size-4" /> : <ThumbsUp className="size-4" />);

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await sweepStuckTargets(user.id); // interim sweeper: stuck in-flight targets become `unknown`

  const { data: post } = await supabase
    .from("posts")
    .select(
      "id, caption, status, version, scheduled_at, created_at, published_at, post_media(storage_path, position), post_targets(id, platform, status, caption_override, last_error, platform_post_url, attempt_count, published_at, social_accounts(display_name, username), publish_attempts(id, started_at, finished_at, outcome, error, n8n_execution_id))",
    )
    .eq("id", id)
    .maybeSingle();
  if (!post) notFound();

  const first = [...post.post_media].sort((a, b) => a.position - b.position)[0];
  const image = first ? (await supabase.storage.from("post-media").createSignedUrl(first.storage_path, 600)).data?.signedUrl : undefined;
  const status = post.status as PostStatus;
  const targets = [...post.post_targets].sort((a, b) => a.platform.localeCompare(b.platform));
  const statuses = targets.map((t) => t.status as TargetStatus);
  const nFailed = failedCount(statuses);
  const scheduledOpen = canModifyScheduled(status, statuses);

  return (
    <div className="max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">Post</h1>
          <PostStatusBadge status={post.status} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm"><Link href="/dashboard/posts">All posts</Link></Button>
          {(isEditableDraft(status) || scheduledOpen) && <Button asChild size="sm"><Link href={`/dashboard/posts/${post.id}/edit`}><Pencil /> Edit</Link></Button>}
          {nFailed > 0 && (
            <form action={retryAllFailedAction}>
              <input type="hidden" name="post_id" value={post.id} />
              <Button type="submit" size="sm" variant="outline"><RotateCw /> Retry all failed ({nFailed})</Button>
            </form>
          )}
        </div>
      </div>
      {sp.error && <p role="alert" className="text-sm text-destructive">{sp.error}</p>}
      {status === "scheduled" && post.scheduled_at && (
        <Card>
          <CardContent className="space-y-3 py-4">
            <p className="text-sm font-medium">Scheduled for <LocalTime iso={post.scheduled_at} /></p>
            {scheduledOpen ? (
              <div className="flex flex-wrap items-start gap-2">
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
          </CardContent>
        </Card>
      )}
      {sp.notice && <p className="text-sm text-muted-foreground">{sp.notice}</p>}

      <Card>
        <CardContent className="flex items-start gap-4 py-4">
          {image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="Post image" className="max-h-48 rounded-md border" />
          )}
          <div className="space-y-1">
            <p className="whitespace-pre-wrap text-sm">{post.caption || "(no caption)"}</p>
            <p className="text-xs text-muted-foreground">Created <LocalTime iso={post.created_at} />{post.published_at && <> · Published <LocalTime iso={post.published_at} /></>}</p>
          </div>
        </CardContent>
      </Card>

      <h2 className="text-lg font-medium">Targets</h2>
      {targets.map((t) => {
        const s = t.status as TargetStatus;
        const attempts = [...t.publish_attempts].sort((a, b) => b.started_at.localeCompare(a.started_at));
        return (
          <Card key={t.id}>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <Icon p={t.platform} /> {PLATFORM_LABEL[t.platform] ?? t.platform}
                <span className="font-normal text-muted-foreground">{t.social_accounts?.display_name ?? t.social_accounts?.username ?? ""}</span>
                <PostStatusBadge status={t.status} />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {t.caption_override && <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-xs"><span className="font-medium">Caption for this platform:</span> {t.caption_override}</p>}
              {t.platform_post_url && (
                <a href={t.platform_post_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
                  View on {PLATFORM_LABEL[t.platform] ?? t.platform} <ExternalLink className="size-3.5" />
                </a>
              )}
              {s === "unknown" ? (
                <p role="alert" className="text-destructive">{UNKNOWN_MESSAGE}</p>
              ) : (
                t.last_error && <p role="alert" className="text-destructive">{redactString(t.last_error)}</p>
              )}
              <p className="text-xs text-muted-foreground">Attempts: {t.attempt_count}{t.published_at && <> · Published <LocalTime iso={t.published_at} /></>}</p>

              <div className="flex flex-wrap items-start gap-2">
                {canRetry(s) && (
                  <form action={retryTargetAction}>
                    <input type="hidden" name="target_id" value={t.id} />
                    <Button type="submit" size="sm" variant="outline"><RotateCw /> Retry</Button>
                  </form>
                )}
                {canMarkPublished(s) && (
                  <details className="rounded-md border p-2">
                    <summary className="cursor-pointer text-sm font-medium">Mark as published</summary>
                    <form action={markPublishedAction} className="mt-2 flex flex-wrap items-center gap-2">
                      <input type="hidden" name="target_id" value={t.id} />
                      <Input name="url" type="url" placeholder="Link to the post (optional)" className="w-72" aria-label="Post URL" />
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
              </div>

              {attempts.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Attempt history ({attempts.length})</summary>
                  <ul className="mt-2 space-y-1 text-xs">
                    {attempts.map((a) => (
                      <li key={a.id} className="rounded border p-2">
                        <span className="font-medium"><LocalTime iso={a.started_at} /></span> · {a.outcome ?? "in progress"}
                        {a.n8n_execution_id && <span className="text-muted-foreground"> · n8n execution {a.n8n_execution_id}</span>}
                        {a.error && <p className="text-muted-foreground">{redactString(a.error)}</p>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </CardContent>
          </Card>
        );
      })}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <p className="max-w-md text-sm text-muted-foreground">
            Deleting removes this post and its uploaded image from this app only. Posts already published on Facebook, Instagram or Threads are <strong>not</strong> deleted there.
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
        </CardContent>
      </Card>
    </div>
  );
}
