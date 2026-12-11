"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

/** Acknowledge the current alert set: everything that became relevant up to now is hidden. */
export async function dismissAlerts(): Promise<void> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("profiles").update({ alerts_ack_at: new Date().toISOString() }).eq("id", user.id);
  revalidatePath("/dashboard", "layout");
}
