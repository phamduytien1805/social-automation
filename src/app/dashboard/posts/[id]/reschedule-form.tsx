"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { localInputToIso, validateScheduleTime } from "@/lib/validation/schedule";
import { rescheduleAction } from "../actions";

/** Pick a new local date+time; the UTC instant and the IANA zone are attached when the form is submitted. */
export function RescheduleForm({ postId, version }: { postId: string; version: number }) {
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
    <details className="rounded-md bg-chip p-3">
      <summary className="text-[14px] font-medium">Reschedule</summary>
      <div className="mt-2 flex flex-col items-start gap-2">
        <input type="datetime-local" aria-label="New date and time (your local time)" value={value} onChange={(e) => setValue(e.target.value)} className="h-[50px] rounded-input border border-input bg-surface px-4 text-[15px] focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-focus focus-visible:outline-none focus-visible:shadow-none" />
        <Button type="button" size="sm" disabled={pending || !value} onClick={submit}>{pending ? "Saving…" : "Reschedule"}</Button>
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-danger">{error}</p>}
    </details>
  );
}
