"use client";

import { useActionState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AI_LIMITS } from "@/lib/ai/assist";
import { AI_LANGUAGE_SETTINGS, type AiLanguageSetting } from "@/lib/ai/language";
import { updateAiLanguage, updateBrandVoice, type BrandVoiceState } from "./actions";

export function BrandVoiceForm({ brandVoice, language, aiConfigured }: { brandVoice: string; language: AiLanguageSetting; aiConfigured: boolean }) {
  const t = useTranslations("settings");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState<BrandVoiceState, FormData>(updateBrandVoice, {});
  const [langState, langAction, langPending] = useActionState<BrandVoiceState, FormData>(updateAiLanguage, {});
  useEffect(() => {
    if (langState.message) toast.success(langState.message);
    if (langState.error) toast.error(langState.error);
  }, [langState]);
  useEffect(() => {
    if (state.message) toast.success(state.message);
    if (state.error) toast.error(state.error);
  }, [state]);

  return (
    <Section eyebrow={t("account")} title={t("brandVoice")} description={t("brandVoiceHint")}>
      <form action={action} className="max-w-xl space-y-4">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        {!aiConfigured && <Notice>{t("aiNotConfigured")}</Notice>}
        <div className="grid gap-1.5">
          <Label htmlFor="brand_voice">{t("brandVoice")}</Label>
          <Textarea id="brand_voice" name="brand_voice" rows={4} maxLength={AI_LIMITS.brandVoice} defaultValue={brandVoice} placeholder={t("brandVoicePlaceholder")} />
          <p className="type-meta">{t("brandVoiceLimit", { n: AI_LIMITS.brandVoice })}</p>
        </div>
        <Button type="submit" disabled={pending}>{pending ? tc("saving") : tc("save")}</Button>
      </form>
      <form action={langAction} className="mt-8 max-w-xl space-y-4 border-t border-border pt-6">
        <div className="grid gap-1.5">
          <Label htmlFor="ai_language">{t("aiLanguage")}</Label>
          <Select id="ai_language" name="ai_language" defaultValue={language}>
            {AI_LANGUAGE_SETTINGS.map((l) => <option key={l} value={l}>{l === "auto" ? t("aiLanguageAuto") : l === "vi" ? "Tiếng Việt" : "English"}</option>)}
          </Select>
          <p className="type-meta">{t("aiLanguageHint")}</p>
        </div>
        <Button type="submit" disabled={langPending}>{langPending ? tc("saving") : t("saveLanguage")}</Button>
      </form>
    </Section>
  );
}
