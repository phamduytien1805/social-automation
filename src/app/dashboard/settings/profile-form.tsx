"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Tile } from "@/components/tile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateProfile, type ProfileState } from "./actions";

export function ProfileForm({ email, fullName }: { email: string; fullName: string }) {
  const [state, action, pending] = useActionState<ProfileState, FormData>(updateProfile, {});

  useEffect(() => {
    if (state.message) toast.success(state.message);
    if (state.error) toast.error(state.error);
  }, [state]);

  return (
    <Section title="Profile">
      <Tile hero className="max-w-xl">
      <form action={action} className="space-y-5">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        <div className="grid gap-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" value={email} disabled readOnly />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="full_name">Full name</Label>
          <Input id="full_name" name="full_name" defaultValue={fullName} maxLength={120} />
        </div>
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
      </form>
      </Tile>
    </Section>
  );
}
