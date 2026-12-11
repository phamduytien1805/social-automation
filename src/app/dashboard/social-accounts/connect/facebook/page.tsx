import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">Select Facebook Pages</h1>
      <Card>
        <CardHeader>
          <CardTitle>Pages you manage</CardTitle>
          <CardDescription>Tick the Pages to connect. Connecting an existing Page refreshes its access.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={connectPagesAction} className="space-y-4">
            <input type="hidden" name="session" value={session} />
            <ul className="space-y-2">
              {payload.pages.map((p) => (
                <li key={p.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="page_id" value={p.id} className="size-4" />
                    <span className="font-medium">{p.name}</span>
                    <span className="text-muted-foreground">({p.id})</span>
                    {p.instagram_business_account_id && <span className="text-xs text-muted-foreground">· Instagram linked</span>}
                  </label>
                </li>
              ))}
            </ul>
            <Button type="submit">Connect selected</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
