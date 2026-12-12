"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AI_LIMITS } from "@/lib/ai/assist";
import { AI_LANGUAGE_SETTINGS, LANGUAGE_SETTING_LABEL, type AiLanguageSetting } from "@/lib/ai/language";
import { updateAiLanguage, updateBrandVoice, type BrandVoiceState } from "./actions";

export function BrandVoiceForm({ brandVoice, language, aiConfigured }: { brandVoice: string; language: AiLanguageSetting; aiConfigured: boolean }) {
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
    <Section eyebrow="Account" title="Brand voice" description="Optional style guidance for the AI caption assistant in the composer. It is sent to the AI service (OpenRouter) together with the text you ask it to work on.">
      <form action={action} className="max-w-xl space-y-4">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        {!aiConfigured && <Notice>AI assistant is not configured on this server (OPENROUTER_API_KEY), so the brand voice is stored but not used yet.</Notice>}
        <div className="grid gap-1.5">
          <Label htmlFor="brand_voice">Brand voice</Label>
          <Textarea id="brand_voice" name="brand_voice" rows={4} maxLength={AI_LIMITS.brandVoice} defaultValue={brandVoice} placeholder="e.g. Friendly and direct. Short sentences. No exclamation marks. Say “you”, never “users”." />
          <p className="type-meta">Up to {AI_LIMITS.brandVoice} characters. Leave empty to remove it.</p>
        </div>
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
      </form>
      <form action={langAction} className="mt-8 max-w-xl space-y-4 border-t border-border pt-6">
        <div className="grid gap-1.5">
          <Label htmlFor="ai_language">AI output language</Label>
          <Select id="ai_language" name="ai_language" defaultValue={language}>
            {AI_LANGUAGE_SETTINGS.map((l) => <option key={l} value={l}>{LANGUAGE_SETTING_LABEL[l]}</option>)}
          </Select>
          <p className="type-meta">The language the assistant writes suggestions in. Auto follows the language of your caption or brief, and uses Vietnamese when it cannot tell. Translate always uses the language you ask for.</p>
        </div>
        <Button type="submit" disabled={langPending}>{langPending ? "Saving…" : "Save language"}</Button>
      </form>
    </Section>
  );
}
