"use client";

import { useActionState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { updateNotifications, type NotificationState } from "./actions";

export function NotificationsForm({ emailAlerts, emailConfigured }: { emailAlerts: boolean; emailConfigured: boolean }) {
  const t = useTranslations("settings");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState<NotificationState, FormData>(updateNotifications, {});
  useEffect(() => {
    if (state.message) toast.success(state.message);
    if (state.error) toast.error(state.error);
  }, [state]);

  return (
    <Section eyebrow={t("account")} title={t("notifications")} description={t("notificationsHint")}>
      <form action={action} className="max-w-md space-y-4">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        {!emailConfigured && <Notice>{t("emailNotConfigured")}</Notice>}
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" name="email_alerts" defaultChecked={emailAlerts} className="size-4 accent-foreground" />
          {t("emailMe")}
        </label>
        <Button type="submit" disabled={pending}>{pending ? tc("saving") : tc("save")}</Button>
      </form>
    </Section>
  );
}
