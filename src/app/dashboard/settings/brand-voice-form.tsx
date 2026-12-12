"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/notice";
import { Section } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AI_LIMITS } from "@/lib/ai/assist";
import { updateBrandVoice, type BrandVoiceState } from "./actions";

export function BrandVoiceForm({ brandVoice, aiConfigured }: { brandVoice: string; aiConfigured: boolean }) {
  const [state, action, pending] = useActionState<BrandVoiceState, FormData>(updateBrandVoice, {});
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
    </Section>
  );
}
