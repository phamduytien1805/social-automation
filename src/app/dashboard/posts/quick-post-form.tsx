"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { createQuickPost, type QuickPostState } from "./actions";

export function QuickPostForm({ accounts }: { accounts: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState<QuickPostState, FormData>(createQuickPost, {});
  if (accounts.length === 0) return <p className="text-sm text-muted-foreground">Connect an active Facebook Page first (Social Accounts).</p>;
  return (
    <form action={action} className="space-y-3">
      <Textarea name="caption" rows={4} maxLength={5000} placeholder="What do you want to post?" required />
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Publish to</legend>
        {accounts.map((a) => (
          <label key={a.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="account_id" value={a.id} className="size-4" defaultChecked={accounts.length === 1} /> {a.name}
          </label>
        ))}
      </fieldset>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p className="text-sm text-muted-foreground">{state.message}</p>}
      <Button type="submit" disabled={pending}>{pending ? "Publishing..." : "Publish now"}</Button>
    </form>
  );
}
