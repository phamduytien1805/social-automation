import Link from "next/link";
import { Activity } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { LocalTime } from "@/components/local-time";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon, PLATFORM_NAME } from "@/components/platform-icon";
import { Section } from "@/components/section";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { mergeEvents, type ActivityEvent } from "@/lib/activity";
import { snippet } from "@/lib/posts/format";
import { redactString } from "@/lib/redact";
import { createClient } from "@/lib/supabase/server";
import { TEMPLATE_VERSION } from "@/services/n8n/template";
import { getSchedulerHealth } from "@/services/publishing/scheduler-health";
import { loadWorkflowStatus } from "./load-workflow";

export const dynamic = "force-dynamic";

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[200px_1fr] sm:gap-4">
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

export default async function Page() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const [workflow, scheduler, accounts, attempts, created, changed] = await Promise.all([
    user ? loadWorkflowStatus(user.id).catch(() => null) : Promise.resolve(null),
    getSchedulerHealth().catch(() => null),
    supabase.from("social_accounts").select("id, platform, display_name, platform_account_id, status, token_expires_at, last_checked_at").order("platform"),
    supabase.from("publish_attempts")
      .select("id, outcome, started_at, finished_at, error, post_targets(platform, post_id, posts(id, title, caption), social_accounts(display_name, platform_account_id))")
      .order("started_at", { ascending: false }).limit(50),
    supabase.from("posts").select("id, title, caption, created_at").order("created_at", { ascending: false }).limit(50),
    supabase.from("posts").select("id, title, caption, status, scheduled_at, updated_at").in("status", ["scheduled", "cancelled"]).order("updated_at", { ascending: false }).limit(50),
  ]);

  const label = (p: { title: string | null; caption: string }) => p.title?.trim() || snippet(p.caption, 50);
  const events = mergeEvents([
    (attempts.data ?? []).map((a): ActivityEvent => {
      const t = a.post_targets;
      const who = t ? `${PLATFORM_NAME[t.platform] ?? t.platform} ${t.social_accounts?.display_name ?? t.social_accounts?.platform_account_id ?? ""}`.trim() : "Unknown target";
      const what = a.outcome === "success" ? "published to" : a.outcome === "failed" ? "failed on" : a.outcome === "unknown" ? "result unknown on" : "publishing started on";
      return {
        key: `a-${a.id}`, at: a.finished_at ?? a.started_at, kind: "Attempt", status: a.outcome ?? "in_progress",
        text: `${t?.posts ? label(t.posts) : "Post"} ${what} ${who}${a.error ? `: ${snippet(redactString(a.error), 90)}` : ""}`,
        href: t?.posts ? `/dashboard/posts/${t.posts.id}` : undefined,
      };
    }),
    (created.data ?? []).map((p): ActivityEvent => ({ key: `c-${p.id}`, at: p.created_at, kind: "Post", text: `Post created: ${label(p)}`, href: `/dashboard/posts/${p.id}` })),
    // updated_at is the last change of the row, so this is "last status change", not a full history.
    (changed.data ?? []).map((p): ActivityEvent => ({
      key: `s-${p.id}`, at: p.updated_at, kind: "Post", status: p.status,
      text: p.status === "cancelled" ? `Post cancelled: ${label(p)}` : `Post scheduled${p.scheduled_at ? ` for ${new Date(p.scheduled_at).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}: ${label(p)}`,
      href: `/dashboard/posts/${p.id}`,
    })),
  ]);

  return (
    <div className="space-y-10">
      <PageHeader eyebrow="System" title="Automation & activity" description="Workflow status, account health and recent events." />

      <Section eyebrow="Automation" title="Workflow status">
        {workflow ? (
          <div className="space-y-3">
            <dl className="divide-y divide-border border-y border-border">
              <KV label="Setup state"><StatusBadge status={workflow.setup.state === "failed" ? "failed" : workflow.setup.state} /></KV>
              <KV label="Template version"><span className="tabular">{workflow.templateVersion ?? "-"}</span>{workflow.templateVersion !== null && workflow.templateVersion !== TEMPLATE_VERSION && <span className="type-meta"> (current is {TEMPLATE_VERSION}, will update on next reconcile)</span>}</KV>
              <KV label="Scheduler">
                {scheduler ? (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <StatusBadge status={scheduler.stale ? "stale" : "ready"} />
                    <span className="type-meta">{scheduler.lastOkAt ? <>Last successful dispatch cycle <LocalTime iso={scheduler.lastOkAt} /></> : "No dispatch cycle recorded yet"}</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">Unavailable</span>
                )}
              </KV>
              <KV label="Last reconciled">{workflow.lastReconciledAt ? <LocalTime iso={workflow.lastReconciledAt} /> : <span className="text-muted-foreground">Never</span>}</KV>
            </dl>
            {scheduler?.stale && (
              <Notice tone="error">
                <p className="font-medium">Scheduled posts may not be publishing</p>
                <p>No successful dispatch cycle in the last 5 minutes. Likely causes: the Supabase Vault secrets <code>dispatch_url</code> / <code>dispatch_secret</code> are missing or wrong, the pg_cron job <code>dispatch-due-posts</code> is not running, or the Vault secret does not match <code>CRON_SECRET</code> in Vercel.</p>
                {scheduler.lastError && <p className="break-words">Last error: {redactString(scheduler.lastError)}</p>}
              </Notice>
            )}
            {workflow.lastReconcileError && <Notice tone="error"><p className="font-medium">Last reconcile error</p><p className="break-words">{redactString(workflow.lastReconcileError)}</p></Notice>}
          </div>
        ) : (
          <EmptyState icon={Activity} title="No workflow yet" description="Your publishing workflow is created after you connect an account." action={<Link className="text-sm underline underline-offset-4" href="/dashboard/social-accounts">Go to Accounts</Link>} />
        )}
      </Section>

      <Section eyebrow="Channels" title="Account health">
        {accounts.data?.length ? (
          <Table className="min-w-[640px]">
            <caption className="sr-only">Social account health</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Account</TableHead><TableHead>Status</TableHead><TableHead>Token expires</TableHead><TableHead>Last checked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.data.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="text-[13px]"><span className="flex items-center gap-2"><PlatformIcon platform={a.platform} title={PLATFORM_NAME[a.platform]} />{a.display_name ?? a.platform_account_id}</span></TableCell>
                  <TableCell><StatusBadge status={a.status} /></TableCell>
                  <TableCell className="tabular text-[13px]">
                    {a.token_expires_at ? <LocalTime iso={a.token_expires_at} /> : <span className="text-muted-foreground">Not reported</span>}
                    {a.platform === "threads" && a.token_expires_at && <p className="type-meta">Refreshed automatically</p>}
                  </TableCell>
                  <TableCell className="tabular text-[13px]">{a.last_checked_at ? <LocalTime iso={a.last_checked_at} /> : <span className="text-muted-foreground">Never</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState title="No accounts connected" description="Connect an account to see its health here." action={<Link className="text-sm underline underline-offset-4" href="/dashboard/social-accounts">Go to Accounts</Link>} />
        )}
      </Section>

      <Section eyebrow="Log" title="Recent events" description="Publish attempts, post creation, and the latest scheduling or cancellation of each post. Older status changes are not recorded.">
        {events.length ? (
          <ul className="divide-y divide-border border-y border-border">
            {events.map((e) => (
              <li key={e.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <span className="tabular type-meta w-44 shrink-0"><LocalTime iso={e.at} /></span>
                {e.status ? <StatusBadge status={e.status} /> : <span className="type-eyebrow w-[88px]">{e.kind}</span>}
                {e.href ? <Link href={e.href} className="min-w-0 flex-1 text-sm underline-offset-4 hover:underline">{e.text}</Link> : <span className="min-w-0 flex-1 text-sm">{e.text}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Activity} title="No events yet" description="Events appear as you create and publish posts." />
        )}
      </Section>
    </div>
  );
}
