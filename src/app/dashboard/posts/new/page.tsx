import { PageHeader } from "@/components/page-header";
import { createClient } from "@/lib/supabase/server";
import { Composer } from "../composer";
import { loadComposerAccounts } from "../load-accounts";
import { aiConfigured } from "@/services/ai/assist.server";

export const dynamic = "force-dynamic";

export default async function Page() {
  const accounts = await loadComposerAccounts(await createClient());
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Content"
        title="New post"
        description="Save a draft to finish later, schedule it (your local time), or publish now to the selected accounts via n8n."
      />
      <Composer accounts={accounts} aiConfigured={aiConfigured()} />
    </div>
  );
}
