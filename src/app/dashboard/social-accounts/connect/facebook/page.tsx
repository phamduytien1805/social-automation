import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon } from "@/components/platform-icon";
import { Tile } from "@/components/tile";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { loadConnectSession } from "@/services/social/connect-sessions";
import { connectPagesAction } from "../../actions";

export default async function Page({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const { session } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const payload = session ? await loadConnectSession(user.id, session) : null;
  if (!session || !payload) {
    redirect("/dashboard/social-accounts?error=" + encodeURIComponent("Connection session expired. Please connect again."));
  }

  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader
        title="Select Pages and Instagram accounts"
        description="Tick the Pages and Instagram accounts to connect. Instagram publishing uses the linked Page's access. Connecting an existing Page refreshes its access."
      />
      <form action={connectPagesAction} className="space-y-6">
        <input type="hidden" name="session" value={session} />
        <Tile as="ul" hero className="divide-y divide-border py-3 md:py-4">
          {payload.pages.map((p) => (
            <li key={p.id} className="py-4">
              <label className="flex min-h-10 items-center gap-3 text-[15px]">
                <input type="checkbox" name="page_id" value={p.id} className="size-5" />
                <PlatformIcon platform="facebook" />
                <span className="font-medium">{p.name}</span>
                <span className="type-meta">{p.id}</span>
              </label>
              {p.instagram_business_account_id && (
                <label className="mt-1 ml-8 flex min-h-10 items-center gap-3 text-[15px]">
                  <input type="checkbox" name="ig_id" value={p.instagram_business_account_id} className="size-5" />
                  {p.instagram_picture_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.instagram_picture_url} alt="" className="size-6 rounded-full" referrerPolicy="no-referrer" />
                  )}
                  <PlatformIcon platform="instagram" />
                  <span className="font-medium">{p.instagram_username ? `@${p.instagram_username}` : "Instagram account"}</span>
                  <span className="type-meta">Instagram, linked to {p.name}</span>
                </label>
              )}
            </li>
          ))}
        </Tile>
        <Button type="submit" size="lg">Connect selected</Button>
      </form>
    </div>
  );
}
