import { notFound, redirect } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { canModifyScheduled, isEditablePost, type TargetStatus } from "@/lib/posts/logic";
import type { Overrides, Platform } from "@/lib/validation/composer";
import { createClient } from "@/lib/supabase/server";
import { Composer, type ComposerInitial } from "../../composer";
import { loadComposerAccounts } from "../../load-accounts";

export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: post } = await supabase
    .from("posts")
    .select("id, caption, status, version, scheduled_at, post_media(id, storage_path, width, height, position), post_targets(social_account_id, platform, status, caption_override)")
    .eq("id", id)
    .maybeSingle();
  if (!post) notFound();
  if (!isEditablePost(post.status as never) || (post.status === "scheduled" && !canModifyScheduled("scheduled", post.post_targets.map((t) => t.status as TargetStatus)))) {
    redirect(`/dashboard/posts/${id}?error=${encodeURIComponent("Only drafts and scheduled posts that have not started publishing can be edited.")}`);
  }

  const accounts = await loadComposerAccounts(supabase);
  const live = post.post_targets.filter((t) => t.status === "pending");
  const overrides: Overrides = {};
  for (const t of live) if (t.caption_override && !overrides[t.platform as Platform]) overrides[t.platform as Platform] = t.caption_override;
  const m = [...post.post_media].sort((a, b) => a.position - b.position)[0];
  let media: ComposerInitial["media"] = null;
  if (m) {
    const { data: signed } = await supabase.storage.from("post-media").createSignedUrl(m.storage_path, 3600);
    if (signed?.signedUrl) media = { id: m.id, url: signed.signedUrl, width: m.width, height: m.height };
  }

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">{post.status === "scheduled" ? "Edit scheduled post" : "Edit draft"}</h1>
      <Card>
        <CardHeader>
          <CardTitle>Compose</CardTitle>
          <CardDescription>Changes are saved when you press Save as draft, Schedule or Publish now.</CardDescription>
        </CardHeader>
        <CardContent>
          <Composer accounts={accounts} initialError={sp.error} initial={{ postId: post.id, version: post.version, caption: post.caption, overrides, accountIds: live.map((t) => t.social_account_id), media, scheduledAt: post.status === "scheduled" ? post.scheduled_at : null }} />
        </CardContent>
      </Card>
    </div>
  );
}
