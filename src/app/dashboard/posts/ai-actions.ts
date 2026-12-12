"use server";

import { getServerMessage } from "@/i18n/server";
import { AI_MESSAGES, type AssistInput, type AssistResult } from "@/lib/ai/assist";
import { createClient } from "@/lib/supabase/server";
import { assistForUser } from "@/services/ai/assist.server";

/** AI caption assistant. Server only: the session user is resolved here, input is validated and rate limited in the service. */
export async function assistAction(input: AssistInput): Promise<AssistResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const tm = await getServerMessage();
  if (!user) return { ok: false, code: "signedOut", error: tm(AI_MESSAGES.signedOut) };
  const r = await assistForUser(user.id, input);
  // Messages are produced in English by the service; translate them for the UI language (suggestions are untouched).
  return r.ok ? { ...r, notice: r.notice ? tm(r.notice) : r.notice } : { ...r, error: tm(r.error) };
}
