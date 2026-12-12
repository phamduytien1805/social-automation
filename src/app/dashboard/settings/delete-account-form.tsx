"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DELETE_CONFIRMATION } from "@/lib/validation/auth";
import { deleteMyAccount, type DeleteAccountState } from "./actions";

export function DeleteAccountForm() {
  const t = useTranslations("settings");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState<DeleteAccountState, FormData>(deleteMyAccount, {});
  const [typed, setTyped] = useState("");
  const ready = typed.trim() === DELETE_CONFIRMATION;

  return (
    <Section eyebrow={t("dangerZone")} title={t("deleteAccount")} description={t("deleteHint")}>
      {state.error && <Notice tone="error" className="mb-4 max-w-md">{state.error}</Notice>}
      <AlertDialog onOpenChange={(o) => !o && setTyped("")}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="destructive">{t("deleteAccount")}</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <form action={action} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>{t("deleteTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("deleteBody")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="confirm-delete">{t("typeConfirm", { word: DELETE_CONFIRMATION })}</Label>
              <Input id="confirm-delete" name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">{tc("cancel")}</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={!ready || pending}>{pending ? t("deleting") : t("deletePermanently")}</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
