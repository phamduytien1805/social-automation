"use client";

import { useActionState, useState } from "react";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DELETE_CONFIRMATION } from "@/lib/validation/auth";
import { deleteMyAccount, type DeleteAccountState } from "./actions";

export function DeleteAccountForm() {
  const [state, action, pending] = useActionState<DeleteAccountState, FormData>(deleteMyAccount, {});
  const [typed, setTyped] = useState("");
  const ready = typed.trim() === DELETE_CONFIRMATION;

  return (
    <Section eyebrow="Danger zone" title="Delete account" description="Permanently removes your posts, media, connected accounts, n8n workflow and login. This cannot be undone.">
      {state.error && <Notice tone="error" className="mb-4 max-w-md">{state.error}</Notice>}
      <AlertDialog onOpenChange={(o) => !o && setTyped("")}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="destructive">Delete account</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <form action={action} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                Everything you created here is deleted for good: posts, uploaded media, connected Pages and Threads accounts, and your automation workflow. Posts already published on the platforms stay there.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="confirm-delete">Type {DELETE_CONFIRMATION} to confirm</Label>
              <Input id="confirm-delete" name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={!ready || pending}>{pending ? "Deleting…" : "Delete account permanently"}</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
