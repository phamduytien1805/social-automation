import { PlugsConnected } from "@phosphor-icons/react/dist/ssr";
import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon, PlatformLabel } from "@/components/platform-icon";
import { Section } from "@/components/section";
import { StatusBadge } from "@/components/status-badge";
import { Tile } from "@/components/tile";
import { Button } from "@/components/ui/button";
import { redactString } from "@/lib/redact";
import { createClient } from "@/lib/supabase/server";
import { getSetupState } from "@/services/n8n/status";
import { disconnectAccountAction, retrySetupAction } from "./actions";

const connectButtons = (
  <>
    <form action="/api/social/facebook/connect" method="post">
      <Button type="submit"><PlatformIcon platform="facebook" /> Connect Facebook Pages</Button>
    </form>
    <form action="/api/social/threads/connect" method="post">
      <Button type="submit" variant="outline"><PlatformIcon platform="threads" /> Connect Threads</Button>
    </form>
  </>
);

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
    <div className="space-y-10">
      <PageHeader
        title="Accounts"
        description="Facebook Pages, Instagram and Threads accounts that posts can be published to."
        actions={connectButtons}
      />
      {sp.error && <Notice tone="error">{sp.error}</Notice>}
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}

      {setup && (
        <Section title="Publishing setup">
          <Tile className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-2 text-[15px]">
              <StatusBadge status={setup.state === "failed" ? "failed" : setup.state} />
              {setup.state === "failed" && <p className="text-muted-foreground">Publishing setup failed, retrying automatically. {setup.error}</p>}
              {setup.state === "setting_up" && <p className="text-muted-foreground">Your publishing workflow is being prepared. Use Retry if this does not finish.</p>}
              {setup.state === "ready" && <p className="text-muted-foreground">Your publishing workflow is ready.</p>}
            </div>
            {setup.state !== "ready" && (
              <form action={retrySetupAction}>
                <Button type="submit" variant="outline" size="sm">Retry setup</Button>
              </form>
            )}
          </Tile>
        </Section>
      )}

      <Section title="Connected accounts">
        {!accounts?.length ? (
          <EmptyState
            icon={PlugsConnected}
            tone="orange"
            title="No accounts yet"
            description="Connect a Facebook Page (and its Instagram account) or a Threads profile to start publishing."
            action={<div className="flex flex-wrap gap-2">{connectButtons}</div>}
          />
        ) : (
          <ul className="grid gap-5 md:grid-cols-2">
            {accounts.map((a) => {
              const message = (a.metadata as Record<string, unknown> | null)?.status_message;
              return (
                <Tile as="li" key={a.id} className="flex flex-col gap-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <PlatformLabel platform={a.platform} className="font-medium text-muted-foreground" />
                      <p className="type-tile truncate">{a.display_name ?? a.platform_account_id}</p>
                    </div>
                    <StatusBadge status={a.status} />
                  </div>
                  <div className="space-y-1">
                    <p className="type-meta">ID {a.platform_account_id}</p>
                    <p className="type-meta">Connected {new Date(a.created_at).toLocaleDateString("en-US")}</p>
                    {a.platform === "threads" && a.token_expires_at && a.status === "active" && (
                      <p className="type-meta">Token expires {new Date(a.token_expires_at).toLocaleDateString("en-US")} (refreshed automatically)</p>
                    )}
                    {typeof message === "string" && a.status !== "active" && <p className="text-[14px] text-danger">{redactString(message)}</p>}
                  </div>
                  <div className="mt-auto flex flex-wrap gap-2">
                    {(a.platform === "facebook" || a.platform === "instagram" || a.platform === "threads") && (
                      <form action={a.platform === "threads" ? "/api/social/threads/connect" : "/api/social/facebook/connect"} method="post">
                        <Button type="submit" variant={a.status === "needs_reconnect" ? "default" : "outline"} size="sm">Reconnect</Button>
                      </form>
                    )}
                    {a.status !== "disconnected" && (
                      <form action={disconnectAccountAction}>
                        <input type="hidden" name="account_id" value={a.id} />
                        <Button type="submit" variant="ghost" size="sm">Disconnect</Button>
                      </form>
                    )}
                  </div>
                </Tile>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}
