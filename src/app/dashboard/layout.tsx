import { redirect } from "next/navigation";
import { TabBar, TopBar } from "@/components/top-bar";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login"); // defence in depth; proxy.ts already redirects
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <a href="#main" className="sr-only z-50 rounded-pill bg-surface px-4 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>
      <TopBar email={user.email ?? ""} name={profile?.full_name ?? ""} />
      {/* Content: max 1200px, generous padding; bottom padding clears the mobile tab bar. */}
      <main id="main" className="mx-auto w-full max-w-[1200px] flex-1 px-4 pt-8 pb-28 md:px-8 md:pt-12 md:pb-20">{children}</main>
      <TabBar />
    </div>
  );
}
