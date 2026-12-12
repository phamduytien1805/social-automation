"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerMessage } from "@/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { log } from "@/lib/log";
import { AI_LIMITS } from "@/lib/ai/assist";
import { isLanguageSetting } from "@/lib/ai/language";
import { saveAiLanguage, saveBrandVoice } from "@/services/ai/assist.server";
import { DELETE_CONFIRMATION, profileSchema } from "@/lib/validation/auth";
import { deleteAccount } from "@/services/account/delete-account.server";

export type ProfileState = { error?: string; message?: string };

export async function updateProfile(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const t = await getTranslations("msg");
  const tm = await getServerMessage();
  const parsed = profileSchema.safeParse({ full_name: formData.get("full_name") ?? "" });
  if (!parsed.success) return { error: tm(parsed.error.issues[0]?.message ?? "Invalid input") };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: t("notSignedIn") };

  const { error } = await supabase
    .from("profiles")
    .update({ full_name: parsed.data.full_name || null })
    .eq("id", user.id);
  if (error) return { error: t("couldNotSaveProfile") };

  revalidatePath("/dashboard/settings");
  return { message: t("profileSaved") };
}

export type NotificationState = { error?: string; message?: string };

/** Email alerts on/off (profiles.email_alerts, default on). */
export async function updateNotifications(_prev: NotificationState, formData: FormData): Promise<NotificationState> {
  const t = await getTranslations("msg");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: t("notSignedIn") };
  const enabled = formData.get("email_alerts") === "on";
  const { error } = await supabase.from("profiles").update({ email_alerts: enabled }).eq("id", user.id);
  if (error) return { error: t("couldNotSaveNotifications") };
  revalidatePath("/dashboard/settings");
  return { message: enabled ? t("emailAlertsOn") : t("emailAlertsOff") };
}

export type BrandVoiceState = { error?: string; message?: string };

/** Optional brand voice for the AI caption assistant (user_config.config.brand_voice; blank removes it). */
export async function updateBrandVoice(_prev: BrandVoiceState, formData: FormData): Promise<BrandVoiceState> {
  const t = await getTranslations("msg");
  const value = String(formData.get("brand_voice") ?? "");
  if (value.length > AI_LIMITS.brandVoice) return { error: t("brandVoiceTooLong", { n: AI_LIMITS.brandVoice }) };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: t("notSignedIn") };
  try {
    await saveBrandVoice(user.id, value);
  } catch {
    return { error: t("couldNotSaveBrand") };
  }
  revalidatePath("/dashboard/settings");
  return { message: value.trim() ? t("brandSaved") : t("brandRemoved") };
}

/** AI output language (auto | vi | en) in user_config.config.ai_language. */
export async function updateAiLanguage(_prev: BrandVoiceState, formData: FormData): Promise<BrandVoiceState> {
  const t = await getTranslations("msg");
  const value = formData.get("ai_language");
  if (!isLanguageSetting(value)) return { error: t("chooseListedLanguage") };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: t("notSignedIn") };
  try {
    await saveAiLanguage(user.id, value);
  } catch {
    return { error: t("couldNotSaveAiLanguage") };
  }
  revalidatePath("/dashboard/settings");
  return { message: t("aiLanguageSaved") };
}

export type DeleteAccountState = { error?: string };

/** Permanently deletes the signed-in user's workflow, credentials, media, data and login. Requires typing DELETE. */
export async function deleteMyAccount(_prev: DeleteAccountState, formData: FormData): Promise<DeleteAccountState> {
  const t = await getTranslations("msg");
  const tm = await getServerMessage();
  if (String(formData.get("confirm") ?? "").trim() !== DELETE_CONFIRMATION) return { error: t("typeToConfirm", { word: DELETE_CONFIRMATION }) };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: t("notSignedIn") };

  const result = await deleteAccount(user.id);
  if (!result.ok) {
    log.error("[delete-account] failed:", result.error);
    return { error: tm(result.error) };
  }
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined); // the user is gone; this just clears the cookies
  redirect("/login?deleted=1");
}
