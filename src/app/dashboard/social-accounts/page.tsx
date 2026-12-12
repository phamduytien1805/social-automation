import { Plug } from "lucide-react";
import { AccessSteps } from "@/components/access-steps";
import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon, PlatformLabel } from "@/components/platform-icon";
import { Section } from "@/components/section";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { canPublishVideoOf, VIDEO_RECONNECT_MESSAGE } from "@/lib/accounts";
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
    <div className="space-y-8">
      <PageHeader
        eyebrow="Channels"
        title="Accounts"
        description="Facebook Pages, Instagram and Threads accounts that posts can be published to."
        actions={connectButtons}
      />
      {sp.error && <Notice tone="error">{sp.error}</Notice>}
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}

      <details className="group border-y border-border py-3" open={!accounts?.length}>
        <summary className="cursor-pointer list-none text-sm font-medium marker:hidden [&::-webkit-details-marker]:hidden">
          <span className="mr-2 inline-block transition-transform duration-150 group-open:rotate-90" aria-hidden>›</span>
          New here? How to get access to connect Facebook, Instagram and Threads
        </summary>
        <div className="pt-4 pl-5"><AccessSteps /></div>
      </details>

      {setup && (
        <Section eyebrow="Infrastructure" title="Publishing setup">
          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-4">
            <div className="space-y-1.5 text-sm">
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
          </div>
        </Section>
      )}

      <Section eyebrow="Connections" title="Connected accounts">
        {!accounts?.length ? (
          <EmptyState
            icon={Plug}
            title="No accounts yet"
            description="Connect a Facebook Page (and its Instagram account) or a Threads profile to start publishing."
            action={<div className="flex flex-wrap gap-2">{connectButtons}</div>}
          />
        ) : (
          <Table className="min-w-[720px]">
            <caption className="sr-only">Connected social accounts</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Account</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Details</TableHead>
                <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((a) => {
                const message = (a.metadata as Record<string, unknown> | null)?.status_message;
                return (
                  <TableRow key={a.id}>
                    <TableCell className="space-y-1">
                      <PlatformLabel platform={a.platform} className="font-medium" />
                      <p className="text-sm">{a.display_name ?? a.platform_account_id}</p>
                    </TableCell>
                    <TableCell><StatusBadge status={a.status} /></TableCell>
                    <TableCell className="space-y-1 text-[13px]">
                      <p className="type-meta">ID {a.platform_account_id}</p>
                      <p className="type-meta">Connected {new Date(a.created_at).toLocaleDateString("en-US")}</p>
                      {a.platform === "threads" && a.token_expires_at && a.status === "active" && (
                        <p className="type-meta">Token expires {new Date(a.token_expires_at).toLocaleDateString("en-US")} (refreshed automatically)</p>
                      )}
                      {typeof message === "string" && a.status !== "active" && <p className="text-danger">{redactString(message)}</p>}
                      {a.platform === "facebook" && a.status === "active" && canPublishVideoOf(a.metadata) !== true && (
                        <p className="type-meta"><span className="font-medium text-foreground">Video publishing: {canPublishVideoOf(a.metadata) === false ? "not allowed" : "not confirmed"}.</span> {VIDEO_RECONNECT_MESSAGE} (use Reconnect). Photos and text are not affected.</p>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {(a.platform === "facebook" || a.platform === "instagram" || a.platform === "threads") && (
                          <form action={a.platform === "threads" ? "/api/social/threads/connect" : "/api/social/facebook/connect"} method="post">
                            <Button type="submit" variant={a.status === "needs_reconnect" ? "default" : "outline"} size="sm">Reconnect</Button>
                          </form>
                        )}
                        {a.status !== "disconnected" && (
                          <form action={disconnectAccountAction}>
                            <input type="hidden" name="account_id" value={a.id} />
                            <Button type="submit" variant="outline" size="sm">Disconnect</Button>
                          </form>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
}
