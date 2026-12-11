import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { QuickPostForm } from "./quick-post-form";

export const dynamic = "force-dynamic";

const variant = (s: string) => (s === "published" ? "default" : s === "failed" || s === "unknown" ? "destructive" : "secondary");

export default async function Page() {
  const supabase = await createClient();
  const [{ data: accounts }, { data: posts }] = await Promise.all([
    supabase.from("social_accounts").select("id, display_name, platform_account_id, platform").in("platform", ["facebook", "instagram", "threads"]).eq("status", "active").order("platform"),
    supabase
      .from("posts")
      .select("id, caption, status, created_at, post_media(storage_path), post_targets(id, status, last_error, platform_post_url, platform, social_accounts(display_name))")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  // Thumbnails: short-lived signed URLs for the user's own media (storage RLS scopes to their prefix).
  const paths = (posts ?? []).map((p) => p.post_media[0]?.storage_path).filter((x): x is string => !!x);
  const thumbs = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await supabase.storage.from("post-media").createSignedUrls(paths, 600);
    for (const s of signed ?? []) if (s.path && s.signedUrl) thumbs.set(s.path, s.signedUrl);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Posts</h1>
      <Card>
        <CardHeader>
          <CardTitle>New post</CardTitle>
          <CardDescription>Publishes immediately to the selected Facebook Pages and Instagram accounts via n8n.</CardDescription>
        </CardHeader>
        <CardContent>
          <QuickPostForm accounts={(accounts ?? []).map((a) => ({ id: a.id, name: a.display_name ?? a.platform_account_id, platform: a.platform as "facebook" | "instagram" | "threads" }))} />
        </CardContent>
      </Card>
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Recent posts</h2>
        {!posts?.length && <p className="text-sm text-muted-foreground">No posts yet.</p>}
        {posts?.map((p) => (
          <Card key={p.id}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-2 text-base">
                {thumbs.get(p.post_media[0]?.storage_path ?? "") && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumbs.get(p.post_media[0].storage_path)} alt="" className="size-12 shrink-0 rounded object-cover" />
                )}
                <span className="line-clamp-2 flex-1">{p.caption || "(image only)"}</span>
                <Badge variant={variant(p.status)}>{p.status.replace("_", " ")}</Badge>
              </CardTitle>
              <CardDescription>{new Date(p.created_at).toLocaleString("en-US")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              {p.post_targets.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center gap-2">
                  <span>{t.platform} · {t.social_accounts?.display_name ?? "?"}</span>
                  <Badge variant={variant(t.status)}>{t.status}</Badge>
                  {t.platform_post_url && <a href={t.platform_post_url} target="_blank" rel="noreferrer" className="underline">View</a>}
                  {t.last_error && <span className="text-destructive">{t.last_error}</span>}
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </section>
    </div>
  );
}
