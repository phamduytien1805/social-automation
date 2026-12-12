import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon } from "@/components/platform-icon";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { loadConnectSession } from "@/services/social/connect-sessions";
import { connectPagesAction } from "../../actions";

export default async function Page({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const { session } = await searchParams;
  const t = await getTranslations("accounts");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const payload = session ? await loadConnectSession(user.id, session) : null;
  if (!session || !payload) {
    redirect("/dashboard/social-accounts?error=" + encodeURIComponent((await getTranslations("msg"))("connectSessionExpired")));
  }

  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader
        eyebrow={t("selectEyebrow")}
        title={t("selectTitle")}
        description={t("selectDescription")}
      />
      <form action={connectPagesAction} className="space-y-6">
        <input type="hidden" name="session" value={session} />
        <ul className="divide-y divide-border border-y border-border">
          {payload.pages.map((p) => (
            <li key={p.id} className="py-3">
              <label className="flex min-h-10 items-center gap-3 text-sm">
                <input type="checkbox" name="page_id" value={p.id} className="size-4" />
                <PlatformIcon platform="facebook" />
                <span className="font-medium">{p.name}</span>
                <span className="type-meta">{p.id}</span>
              </label>
              {p.instagram_business_account_id && (
                <label className="mt-1 ml-7 flex min-h-10 items-center gap-3 text-sm">
                  <input type="checkbox" name="ig_id" value={p.instagram_business_account_id} className="size-4" />
                  {p.instagram_picture_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.instagram_picture_url} alt="" className="size-6 rounded-full" referrerPolicy="no-referrer" />
                  )}
                  <PlatformIcon platform="instagram" />
                  <span className="font-medium">{p.instagram_username ? `@${p.instagram_username}` : t("instagramAccount")}</span>
                  <span className="type-meta">{t("instagramLinked", { name: p.name })}</span>
                </label>
              )}
            </li>
          ))}
        </ul>
        <Button type="submit">{t("connectSelected")}</Button>
      </form>
    </div>
  );
}
