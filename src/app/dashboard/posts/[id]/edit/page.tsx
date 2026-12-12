import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { canModifyScheduled, isEditablePost, type TargetStatus } from "@/lib/posts/logic";
import type { Overrides, Platform } from "@/lib/validation/composer";
import { createClient } from "@/lib/supabase/server";
import { Composer, type ComposerInitial } from "../../composer";
import { loadComposerAccounts } from "../../load-accounts";
import { aiConfigured } from "@/services/ai/assist.server";

export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const t = await getTranslations("composer");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const { data: post } = await supabase
    .from("posts")
    .select("id, caption, status, location_id, location_name, version, scheduled_at, post_media(id, storage_path, width, height, position, media_type, duration_ms), post_targets(social_account_id, platform, status, caption_override)")
    .eq("id", id)
    .maybeSingle();
  if (!post) notFound();
  if (!isEditablePost(post.status as never) || (post.status === "scheduled" && !canModifyScheduled("scheduled", post.post_targets.map((tg) => tg.status as TargetStatus)))) {
    redirect(`/dashboard/posts/${id}?error=${encodeURIComponent(t("editBlocked"))}`);
  }

  const accounts = await loadComposerAccounts(supabase);
  const live = post.post_targets.filter((tg) => tg.status === "pending");
  const overrides: Overrides = {};
  for (const tg of live) if (tg.caption_override && !overrides[tg.platform as Platform]) overrides[tg.platform as Platform] = tg.caption_override;
  const ordered = [...post.post_media].sort((a, b) => a.position - b.position);
  const { data: signed } = ordered.length ? await supabase.storage.from("post-media").createSignedUrls(ordered.map((m) => m.storage_path), 3600) : { data: [] };
  const urlByPath = new Map((signed ?? []).map((x) => [x.path, x.signedUrl]));
  const media: ComposerInitial["media"] = ordered.flatMap((m) => {
    const url = urlByPath.get(m.storage_path);
    return url ? [{ id: m.id, url, type: m.media_type === "video" ? ("video" as const) : ("image" as const), width: m.width, height: m.height, durationMs: m.duration_ms }] : [];
  });

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={tc("contentEyebrow")}
        title={post.status === "scheduled" ? t("editScheduled") : t("editDraft")}
        description={t("editDescription")}
      />
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}
      <Composer accounts={accounts} aiConfigured={aiConfigured()} initialError={sp.error} initial={{ postId: post.id, version: post.version, caption: post.caption, overrides, accountIds: live.map((tg) => tg.social_account_id), media, scheduledAt: post.status === "scheduled" ? post.scheduled_at : null, location: post.location_id && post.location_name ? { id: post.location_id, name: post.location_name } : null }} />
    </div>
  );
}
