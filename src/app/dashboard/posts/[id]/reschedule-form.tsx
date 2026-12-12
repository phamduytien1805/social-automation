"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useServerMessage } from "@/i18n/client";
import { Button } from "@/components/ui/button";
import { localInputToIso, validateScheduleTime } from "@/lib/validation/schedule";
import { rescheduleAction } from "../actions";

/** Pick a new local date+time; the UTC instant and the IANA zone are attached when the form is submitted. */
export function RescheduleForm({ postId, version }: { postId: string; version: number }) {
  const t = useTranslations("post");
  const tc = useTranslations("common");
  const tm = useServerMessage();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit() {
    const iso = value ? localInputToIso(value) : null;
    const err = iso ? validateScheduleTime(new Date(iso)) : "Pick a valid date and time.";
    if (err || !iso) return setError(err);
    setError(null);
    const fd = new FormData();
    fd.set("post_id", postId);
    fd.set("version", String(version));
    fd.set("scheduled_at", iso);
    fd.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone);
    start(() => rescheduleAction(fd));
  }

  return (
    <details className="rounded-md border border-border p-2">
      <summary className="text-[13px] font-medium">{t("reschedule")}</summary>
      <div className="mt-2 flex flex-col items-start gap-2">
        <input type="datetime-local" aria-label={t("newDateTime")} value={value} onChange={(e) => setValue(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:border-foreground" />
        <Button type="button" size="sm" disabled={pending || !value} onClick={submit}>{pending ? tc("saving") : t("reschedule")}</Button>
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-danger">{tm(error)}</p>}
    </details>
  );
}
