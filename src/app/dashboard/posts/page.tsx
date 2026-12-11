import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { QuickPostForm } from "./quick-post-form";

export const dynamic = "force-dynamic";

const variant = (s: string) => (s === "published" ? "default" : s === "failed" || s === "unknown" ? "destructive" : "secondary");

export default async function Page() {
  const supabase = await createClient();
  const [{ data: accounts }, { data: posts }] = await Promise.all([
    supabase.from("social_accounts").select("id, display_name, platform_account_id").eq("platform", "facebook").eq("status", "active"),
    supabase
      .from("posts")
      .select("id, caption, status, created_at, post_targets(id, status, last_error, platform_post_url, platform, social_accounts(display_name))")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Posts</h1>
      <Card>
        <CardHeader>
          <CardTitle>Quick text post</CardTitle>
          <CardDescription>Publishes immediately to the selected Facebook Pages via n8n.</CardDescription>
        </CardHeader>
        <CardContent>
          <QuickPostForm accounts={(accounts ?? []).map((a) => ({ id: a.id, name: a.display_name ?? a.platform_account_id }))} />
        </CardContent>
      </Card>
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Recent posts</h2>
        {!posts?.length && <p className="text-sm text-muted-foreground">No posts yet.</p>}
        {posts?.map((p) => (
          <Card key={p.id}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-2 text-base">
                <span className="line-clamp-2">{p.caption}</span>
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
