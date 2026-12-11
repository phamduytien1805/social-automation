"use server";

import { AI_MESSAGES, type AssistInput, type AssistResult } from "@/lib/ai/assist";
import { createClient } from "@/lib/supabase/server";
import { assistForUser } from "@/services/ai/assist.server";

/** AI caption assistant. Server only: the session user is resolved here, input is validated and rate limited in the service. */
export async function assistAction(input: AssistInput): Promise<AssistResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "signedOut", error: AI_MESSAGES.signedOut };
  return assistForUser(user.id, input);
}
