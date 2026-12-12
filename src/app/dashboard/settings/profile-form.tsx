"use client";

import { useActionState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateProfile, type ProfileState } from "./actions";

export function ProfileForm({ email, fullName }: { email: string; fullName: string }) {
  const t = useTranslations("settings");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState<ProfileState, FormData>(updateProfile, {});

  useEffect(() => {
    if (state.message) toast.success(state.message);
    if (state.error) toast.error(state.error);
  }, [state]);

  return (
    <Section eyebrow={t("account")} title={t("profile")}>
      <form action={action} className="max-w-md space-y-5">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        <div className="grid gap-1.5">
          <Label htmlFor="email">{t("email")}</Label>
          <Input id="email" value={email} disabled readOnly />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="full_name">{t("fullName")}</Label>
          <Input id="full_name" name="full_name" defaultValue={fullName} maxLength={120} />
        </div>
        <Button type="submit" disabled={pending}>{pending ? tc("saving") : tc("save")}</Button>
      </form>
      <div className="mt-8 grid max-w-md gap-1.5 border-t border-border pt-6">
        <p className="type-label">{t("language")}</p>
        <div><LanguageSwitcher /></div>
        <p className="type-meta">{t("languageHint")}</p>
      </div>
    </Section>
  );
}
