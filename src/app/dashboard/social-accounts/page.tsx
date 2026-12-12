import { Plug } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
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
import { formatDate } from "@/i18n/format";
import { getServerMessage } from "@/i18n/server";
import { redactString } from "@/lib/redact";
import { createClient } from "@/lib/supabase/server";
import { getSetupState } from "@/services/n8n/status";
import { disconnectAccountAction, retrySetupAction } from "./actions";

const connectButtons = (t: (key: string) => string) => (
  <>
    <form action="/api/social/facebook/connect" method="post">
      <Button type="submit"><PlatformIcon platform="facebook" /> {t("connectFacebook")}</Button>
    </form>
    <form action="/api/social/threads/connect" method="post">
      <Button type="submit" variant="outline"><PlatformIcon platform="threads" /> {t("connectThreads")}</Button>
    </form>
  </>
);

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const sp = await searchParams;
  const [t, tc, tm, locale] = await Promise.all([getTranslations("accounts"), getTranslations("common"), getServerMessage(), getLocale()]);
  const buttons = connectButtons(t);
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
        eyebrow={t("eyebrow")}
        title={t("title")}
        description={t("description")}
        actions={buttons}
      />
      {sp.error && <Notice tone="error">{sp.error}</Notice>}
      {sp.notice && <Notice tone="success">{sp.notice}</Notice>}

      <details className="group border-y border-border py-3" open={!accounts?.length}>
        <summary className="cursor-pointer list-none text-sm font-medium marker:hidden [&::-webkit-details-marker]:hidden">
          <span className="mr-2 inline-block transition-transform duration-150 group-open:rotate-90" aria-hidden>›</span>
          {t("howToAccess")}
        </summary>
        <div className="pt-4 pl-5"><AccessSteps /></div>
      </details>

      {setup && (
        <Section eyebrow={t("infra")} title={t("setupTitle")}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-4">
            <div className="space-y-1.5 text-sm">
              <StatusBadge status={setup.state === "failed" ? "failed" : setup.state} />
              {setup.state === "failed" && <p className="text-muted-foreground">{t("setupFailed", { error: setup.error ?? "" })}</p>}
              {setup.state === "setting_up" && <p className="text-muted-foreground">{t("setupSettingUp")}</p>}
              {setup.state === "ready" && <p className="text-muted-foreground">{t("setupReady")}</p>}
            </div>
            {setup.state !== "ready" && (
              <form action={retrySetupAction}>
                <Button type="submit" variant="outline" size="sm">{t("retrySetup")}</Button>
              </form>
            )}
          </div>
        </Section>
      )}

      <Section eyebrow={t("connections")} title={t("connected")}>
        {!accounts?.length ? (
          <EmptyState
            icon={Plug}
            title={t("emptyTitle")}
            description={t("emptyHint")}
            action={<div className="flex flex-wrap gap-2">{buttons}</div>}
          />
        ) : (
          <Table className="min-w-[720px]">
            <caption className="sr-only">{t("tableCaption")}</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("account")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>{t("details")}</TableHead>
                <TableHead className="text-right"><span className="sr-only">{tc("actions")}</span></TableHead>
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
                      <p className="type-meta">{t("id", { id: a.platform_account_id })}</p>
                      <p className="type-meta">{t("connectedOn", { date: formatDate(locale, a.created_at) })}</p>
                      {a.platform === "threads" && a.token_expires_at && a.status === "active" && (
                        <p className="type-meta">{t("tokenExpires", { date: formatDate(locale, a.token_expires_at) })}</p>
                      )}
                      {typeof message === "string" && a.status !== "active" && <p className="text-danger">{redactString(message)}</p>}
                      {a.platform === "facebook" && a.status === "active" && canPublishVideoOf(a.metadata) !== true && (
                        <p className="type-meta"><span className="font-medium text-foreground">{t("videoPublishing", { state: canPublishVideoOf(a.metadata) === false ? t("videoNotAllowed") : t("videoNotConfirmed") })}</span> {tm(VIDEO_RECONNECT_MESSAGE)} {t("videoReconnectUse")}</p>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {(a.platform === "facebook" || a.platform === "instagram" || a.platform === "threads") && (
                          <form action={a.platform === "threads" ? "/api/social/threads/connect" : "/api/social/facebook/connect"} method="post">
                            <Button type="submit" variant={a.status === "needs_reconnect" ? "default" : "outline"} size="sm">{t("reconnect")}</Button>
                          </form>
                        )}
                        {a.status !== "disconnected" && (
                          <form action={disconnectAccountAction}>
                            <input type="hidden" name="account_id" value={a.id} />
                            <Button type="submit" variant="outline" size="sm">{t("disconnect")}</Button>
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
