import { redactString } from "@/lib/redact";
import { AtSign, Camera, ThumbsUp } from "lucide-react";

const Facebook = ThumbsUp;
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { getSetupState } from "@/services/n8n/status";
import { disconnectAccountAction, retrySetupAction } from "./actions";

const icons = { facebook: Facebook, instagram: Camera, threads: AtSign } as const;
const statusVariant = { active: "default", needs_reconnect: "destructive", disconnected: "secondary" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: accounts } = await supabase
    .from("social_accounts")
    .select("id, platform, platform_account_id, display_name, status, created_at, token_expires_at, metadata")
    .order("created_at", { ascending: false });
  const { data: { user } } = await supabase.auth.getUser();
  const hasActive = !!accounts?.some((a) => a.status === "active");
  const setup = user && hasActive ? await getSetupState(user.id) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Social Accounts</h1>
        <form action="/api/social/facebook/connect" method="post">
          <Button type="submit"><Facebook /> Connect Facebook Pages</Button>
        </form>
        <form action="/api/social/threads/connect" method="post">
          <Button type="submit" variant="outline"><AtSign /> Connect Threads</Button>
        </form>
      </div>
      {sp.error && <p role="alert" className="text-sm text-destructive">{sp.error}</p>}
      {sp.notice && <p className="text-sm text-muted-foreground">{sp.notice}</p>}
      {setup && (
        <Card>
          <CardContent className="flex items-center justify-between gap-3 py-4">
            <div className="space-y-1 text-sm">
              <div className="flex items-center gap-2 font-medium">
                Publishing setup:
                {setup.state === "ready" && <Badge>Ready</Badge>}
                {setup.state === "setting_up" && <Badge variant="secondary">Setting up</Badge>}
                {setup.state === "failed" && <Badge variant="destructive">Failed</Badge>}
              </div>
              {setup.state === "failed" && (
                <p className="text-muted-foreground">Publishing setup failed, retrying automatically. {setup.error}</p>
              )}
              {setup.state === "setting_up" && <p className="text-muted-foreground">Your publishing workflow is being prepared. Use Retry if this does not finish.</p>}
            </div>
            {setup.state !== "ready" && (
              <form action={retrySetupAction}>
                <Button type="submit" variant="outline" size="sm">Retry setup</Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}
      {!accounts?.length && (
        <Card><CardHeader><CardTitle>No accounts yet</CardTitle><CardDescription>Connect a Facebook Page (and its Instagram account) to start publishing.</CardDescription></CardHeader></Card>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {accounts?.map((a) => {
          const Icon = icons[a.platform as keyof typeof icons] ?? Facebook;
          return (
            <Card key={a.id}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Icon className="size-5" /> {a.display_name ?? a.platform_account_id}</CardTitle>
                <CardDescription>
                  {a.platform} · ID {a.platform_account_id} · connected {new Date(a.created_at).toLocaleDateString("en-US")}
                  {a.platform === "threads" && a.token_expires_at && a.status === "active" && <> · token expires {new Date(a.token_expires_at).toLocaleDateString("en-US")} (refreshed automatically)</>}
                </CardDescription>
                {typeof (a.metadata as Record<string, unknown> | null)?.status_message === "string" && a.status !== "active" && (
                  <p className="text-sm text-destructive">{redactString(String((a.metadata as Record<string, unknown>).status_message))}</p>
                )}
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2">
                <Badge variant={statusVariant[a.status as keyof typeof statusVariant] ?? "secondary"}>{a.status.replace("_", " ")}</Badge>
                <div className="flex gap-2">
                  {(a.platform === "facebook" || a.platform === "instagram" || a.platform === "threads") && (
                    <form action={a.platform === "threads" ? "/api/social/threads/connect" : "/api/social/facebook/connect"} method="post">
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
