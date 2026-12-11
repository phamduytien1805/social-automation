import { AtSign, Camera, ThumbsUp } from "lucide-react";

const Facebook = ThumbsUp;
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { disconnectAccountAction } from "./actions";

const icons = { facebook: Facebook, instagram: Camera, threads: AtSign } as const;
const statusVariant = { active: "default", needs_reconnect: "destructive", disconnected: "secondary" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: accounts } = await supabase
    .from("social_accounts")
    .select("id, platform, platform_account_id, display_name, status, created_at")
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Social Accounts</h1>
        <form action="/api/social/facebook/connect" method="post">
          <Button type="submit"><Facebook /> Connect Facebook Pages</Button>
        </form>
      </div>
      {sp.error && <p role="alert" className="text-sm text-destructive">{sp.error}</p>}
      {sp.notice && <p className="text-sm text-muted-foreground">{sp.notice}</p>}
      {!accounts?.length && (
        <Card><CardHeader><CardTitle>No accounts yet</CardTitle><CardDescription>Connect a Facebook Page to start publishing.</CardDescription></CardHeader></Card>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {accounts?.map((a) => {
          const Icon = icons[a.platform as keyof typeof icons] ?? Facebook;
          return (
            <Card key={a.id}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Icon className="size-5" /> {a.display_name ?? a.platform_account_id}</CardTitle>
                <CardDescription>ID {a.platform_account_id} · connected {new Date(a.created_at).toLocaleDateString("en-US")}</CardDescription>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2">
                <Badge variant={statusVariant[a.status as keyof typeof statusVariant] ?? "secondary"}>{a.status.replace("_", " ")}</Badge>
                <div className="flex gap-2">
                  {a.platform === "facebook" && (
                    <form action="/api/social/facebook/connect" method="post">
                      <Button type="submit" variant="outline" size="sm">Reconnect</Button>
                    </form>
                  )}
                  {a.status !== "disconnected" && (
                    <form action={disconnectAccountAction}>
                      <input type="hidden" name="account_id" value={a.id} />
                      <Button type="submit" variant="outline" size="sm">Disconnect</Button>
                    </form>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
