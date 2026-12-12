import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { createClient } from "@/lib/supabase/server";
import { getServerEnv } from "@/lib/env.server";
import { aiConfigured, loadAiPrefs } from "@/services/ai/assist.server";
import { BrandVoiceForm } from "./brand-voice-form";
import { DeleteAccountForm } from "./delete-account-form";
import { NotificationsForm } from "./notifications-form";
import { ProfileForm } from "./profile-form";
import { SnippetsSection } from "./snippets-section";
import { listSnippetsAction } from "../posts/snippet-actions";

export default async function SettingsPage() {
  const t = await getTranslations("settings");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("full_name,email,email_alerts").eq("id", user.id).single();

  const prefs = await loadAiPrefs(user.id);
  const snippets = await listSnippetsAction();
  const e = getServerEnv();
  const smtpConfigured = !!(e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASS && e.SMTP_FROM);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("description")} />
      <ProfileForm email={profile?.email ?? user.email ?? ""} fullName={profile?.full_name ?? ""} />
      <NotificationsForm emailAlerts={profile?.email_alerts ?? true} emailConfigured={smtpConfigured} />
      <BrandVoiceForm brandVoice={prefs.brandVoice ?? ""} language={prefs.language} aiConfigured={aiConfigured()} />
      <SnippetsSection initial={snippets.ok ? snippets.data : []} />
      <DeleteAccountForm />
    </div>
  );
}
