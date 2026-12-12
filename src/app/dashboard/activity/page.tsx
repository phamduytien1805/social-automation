import Link from "next/link";
import { getTranslations } from "next-intl/server";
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
  const t = await getTranslations("activity");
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
      const tg = a.post_targets;
      const who = tg ? `${PLATFORM_NAME[tg.platform] ?? tg.platform} ${tg.social_accounts?.display_name ?? tg.social_accounts?.platform_account_id ?? ""}`.trim() : t("unknownTarget");
      const what = a.outcome === "success" ? t("whatSuccess") : a.outcome === "failed" ? t("whatFailed") : a.outcome === "unknown" ? t("whatUnknown") : t("whatStarted");
      return {
        key: `a-${a.id}`, at: a.finished_at ?? a.started_at, kind: t("kindAttempt"), status: a.outcome ?? "in_progress",
        text: `${tg?.posts ? label(tg.posts) : t("post")} ${what} ${who}${a.error ? `: ${snippet(redactString(a.error), 90)}` : ""}`,
        href: tg?.posts ? `/dashboard/posts/${tg.posts.id}` : undefined,
      };
    }),
    (created.data ?? []).map((p): ActivityEvent => ({ key: `c-${p.id}`, at: p.created_at, kind: t("kindPost"), text: t("postCreated", { label: label(p) }), href: `/dashboard/posts/${p.id}` })),
    // updated_at is the last change of the row, so this is "last status change", not a full history.
    (changed.data ?? []).map((p): ActivityEvent => ({
      key: `s-${p.id}`, at: p.updated_at, kind: t("kindPost"), status: p.status,
      text: p.status === "cancelled" ? t("postCancelled", { label: label(p) }) : p.scheduled_at ? t("postScheduledFor", { when: new Date(p.scheduled_at).toISOString().slice(0, 16).replace("T", " "), label: label(p) }) : t("postScheduled", { label: label(p) }),
      href: `/dashboard/posts/${p.id}`,
    })),
  ]);

  return (
    <div className="space-y-10">
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} />

      <Section eyebrow={t("automation")} title={t("workflowStatus")}>
        {workflow ? (
          <div className="space-y-3">
            <dl className="divide-y divide-border border-y border-border">
              <KV label={t("setupState")}><StatusBadge status={workflow.setup.state === "failed" ? "failed" : workflow.setup.state} /></KV>
              <KV label={t("templateVersion")}><span className="tabular">{workflow.templateVersion ?? "-"}</span>{workflow.templateVersion !== null && workflow.templateVersion !== TEMPLATE_VERSION && <span className="type-meta"> {t("templateOutdated", { version: TEMPLATE_VERSION })}</span>}</KV>
              <KV label={t("scheduler")}>
                {scheduler ? (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <StatusBadge status={scheduler.stale ? "stale" : "ready"} />
                    <span className="type-meta">{scheduler.lastOkAt ? <>{t("lastCycle")} <LocalTime iso={scheduler.lastOkAt} /></> : t("noCycle")}</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t("unavailable")}</span>
                )}
              </KV>
              <KV label={t("lastReconciled")}>{workflow.lastReconciledAt ? <LocalTime iso={workflow.lastReconciledAt} /> : <span className="text-muted-foreground">{t("never")}</span>}</KV>
            </dl>
            {scheduler?.stale && (
              <Notice tone="error">
                <p className="font-medium">{t("schedulerStaleTitle")}</p>
                <p>{t.rich("schedulerStaleBody", { code: (c) => <code>{c}</code> })}</p>
                {scheduler.lastError && <p className="break-words">{t("lastError", { error: redactString(scheduler.lastError) })}</p>}
              </Notice>
            )}
            {workflow.lastReconcileError && <Notice tone="error"><p className="font-medium">{t("lastReconcileError")}</p><p className="break-words">{redactString(workflow.lastReconcileError)}</p></Notice>}
          </div>
        ) : (
          <EmptyState icon={Activity} title={t("noWorkflow")} description={t("noWorkflowHint")} action={<Link className="text-sm underline underline-offset-4" href="/dashboard/social-accounts">{t("goToAccounts")}</Link>} />
        )}
      </Section>

      <Section eyebrow={t("channels")} title={t("accountHealth")}>
        {accounts.data?.length ? (
          <Table className="min-w-[640px]">
            <caption className="sr-only">{t("accountHealthCaption")}</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("account")}</TableHead><TableHead>{t("status")}</TableHead><TableHead>{t("tokenExpires")}</TableHead><TableHead>{t("lastChecked")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.data.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="text-[13px]"><span className="flex items-center gap-2"><PlatformIcon platform={a.platform} title={PLATFORM_NAME[a.platform]} />{a.display_name ?? a.platform_account_id}</span></TableCell>
                  <TableCell><StatusBadge status={a.status} /></TableCell>
                  <TableCell className="tabular text-[13px]">
                    {a.token_expires_at ? <LocalTime iso={a.token_expires_at} /> : <span className="text-muted-foreground">{t("notReported")}</span>}
                    {a.platform === "threads" && a.token_expires_at && <p className="type-meta">{t("refreshedAuto")}</p>}
                  </TableCell>
                  <TableCell className="tabular text-[13px]">{a.last_checked_at ? <LocalTime iso={a.last_checked_at} /> : <span className="text-muted-foreground">{t("never")}</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState title={t("noAccounts")} description={t("noAccountsHint")} action={<Link className="text-sm underline underline-offset-4" href="/dashboard/social-accounts">{t("goToAccounts")}</Link>} />
        )}
      </Section>

      <Section eyebrow={t("log")} title={t("recentEvents")} description={t("recentEventsHint")}>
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
          <EmptyState icon={Activity} title={t("noEvents")} description={t("noEventsHint")} />
        )}
      </Section>
    </div>
  );
}
