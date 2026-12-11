import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { Composer } from "../composer";
import { loadComposerAccounts } from "../load-accounts";

export const dynamic = "force-dynamic";

export default async function Page() {
  const accounts = await loadComposerAccounts(await createClient());
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">New post</h1>
      <Card>
        <CardHeader>
          <CardTitle>Compose</CardTitle>
          <CardDescription>Save a draft to finish later, schedule it (your local time), or publish now to the selected accounts via n8n.</CardDescription>
        </CardHeader>
        <CardContent><Composer accounts={accounts} /></CardContent>
      </Card>
    </div>
  );
}
