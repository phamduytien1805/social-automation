"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { log } from "@/lib/log";
import { AI_LIMITS } from "@/lib/ai/assist";
import { isLanguageSetting } from "@/lib/ai/language";
import { saveAiLanguage, saveBrandVoice } from "@/services/ai/assist.server";
import { DELETE_CONFIRMATION, profileSchema } from "@/lib/validation/auth";
import { deleteAccount } from "@/services/account/delete-account.server";

export type ProfileState = { error?: string; message?: string };

export async function updateProfile(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const parsed = profileSchema.safeParse({ full_name: formData.get("full_name") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const { error } = await supabase
    .from("profiles")
    .update({ full_name: parsed.data.full_name || null })
    .eq("id", user.id);
  if (error) return { error: "Could not save profile" };

  revalidatePath("/dashboard/settings");
  return { message: "Saved" };
}

export type NotificationState = { error?: string; message?: string };

/** Email alerts on/off (profiles.email_alerts, default on). */
export async function updateNotifications(_prev: NotificationState, formData: FormData): Promise<NotificationState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };
  const enabled = formData.get("email_alerts") === "on";
  const { error } = await supabase.from("profiles").update({ email_alerts: enabled }).eq("id", user.id);
  if (error) return { error: "Could not save notification settings" };
  revalidatePath("/dashboard/settings");
  return { message: enabled ? "Email alerts are on" : "Email alerts are off" };
}

export type BrandVoiceState = { error?: string; message?: string };

/** Optional brand voice for the AI caption assistant (user_config.config.brand_voice; blank removes it). */
export async function updateBrandVoice(_prev: BrandVoiceState, formData: FormData): Promise<BrandVoiceState> {
  const value = String(formData.get("brand_voice") ?? "");
  if (value.length > AI_LIMITS.brandVoice) return { error: `Keep it under ${AI_LIMITS.brandVoice} characters.` };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };
  try {
    await saveBrandVoice(user.id, value);
  } catch {
    return { error: "Could not save the brand voice" };
  }
  revalidatePath("/dashboard/settings");
  return { message: value.trim() ? "Brand voice saved" : "Brand voice removed" };
}

/** AI output language (auto | vi | en) in user_config.config.ai_language. */
export async function updateAiLanguage(_prev: BrandVoiceState, formData: FormData): Promise<BrandVoiceState> {
  const value = formData.get("ai_language");
  if (!isLanguageSetting(value)) return { error: "Choose one of the listed languages." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };
  try {
    await saveAiLanguage(user.id, value);
  } catch {
    return { error: "Could not save the AI language" };
  }
  revalidatePath("/dashboard/settings");
  return { message: "AI output language saved" };
}

export type DeleteAccountState = { error?: string };

/** Permanently deletes the signed-in user's workflow, credentials, media, data and login. Requires typing DELETE. */
export async function deleteMyAccount(_prev: DeleteAccountState, formData: FormData): Promise<DeleteAccountState> {
  if (String(formData.get("confirm") ?? "").trim() !== DELETE_CONFIRMATION) return { error: `Type ${DELETE_CONFIRMATION} to confirm.` };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const result = await deleteAccount(user.id);
  if (!result.ok) {
    log.error("[delete-account] failed:", result.error);
    return { error: result.error };
  }
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined); // the user is gone; this just clears the cookies
  redirect("/login?deleted=1");
}
