"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { updateNotifications, type NotificationState } from "./actions";

export function NotificationsForm({ emailAlerts, emailConfigured }: { emailAlerts: boolean; emailConfigured: boolean }) {
  const [state, action, pending] = useActionState<NotificationState, FormData>(updateNotifications, {});
  useEffect(() => {
    if (state.message) toast.success(state.message);
    if (state.error) toast.error(state.error);
  }, [state]);

  return (
    <Section eyebrow="Account" title="Notifications" description="Alerts always appear in the app. Email sends one summary at most every 15 minutes when a post fails or an account needs reconnecting.">
      <form action={action} className="max-w-md space-y-4">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        {!emailConfigured && <Notice>Email sending is not configured on this server, so only in-app alerts are shown.</Notice>}
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" name="email_alerts" defaultChecked={emailAlerts} className="size-4 accent-foreground" />
          Email me about failed posts and accounts that need reconnecting
        </label>
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
      </form>
    </Section>
  );
}
