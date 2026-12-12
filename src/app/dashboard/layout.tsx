import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AppSidebar } from "@/components/app-sidebar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Wordmark } from "@/components/wordmark";
import { loadAlerts } from "@/lib/alerts.server";
import { createClient } from "@/lib/supabase/server";
import { AlertsBanner } from "./alerts-banner";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("common");
  const tn = await getTranslations("nav");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login"); // defence in depth; proxy.ts already redirects
  const [{ data: profile }, alerts] = await Promise.all([
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
    loadAlerts(supabase, user.id),
  ]);

  return (
    <SidebarProvider>
      <a href="#main" className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-2 focus:ring-ring">{t("skipToContent")}</a>
      <AppSidebar email={user.email ?? ""} name={profile?.full_name ?? ""} badges={{ "/dashboard/posts": alerts.postsBadge, "/dashboard/social-accounts": alerts.accountsBadge }} />
      <SidebarInset>
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-background px-4 md:hidden">
          <SidebarTrigger aria-label={tn("openNavigation")} />
          <Wordmark />
        </header>
        {/* Content: max 1200px, 32px padding on desktop (16px on mobile). Use <Grid>/<Col> inside for the 12-col grid. */}
        <main id="main" className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 md:px-8 md:py-8">
          <AlertsBanner alerts={alerts} />
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
