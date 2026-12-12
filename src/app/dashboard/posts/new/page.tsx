import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { createClient } from "@/lib/supabase/server";
import { Composer } from "../composer";
import { loadComposerAccounts } from "../load-accounts";
import { aiConfigured } from "@/services/ai/assist.server";

export const dynamic = "force-dynamic";

export default async function Page() {
  const t = await getTranslations("composer");
  const tc = await getTranslations("common");
  const accounts = await loadComposerAccounts(await createClient());
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={tc("contentEyebrow")}
        title={t("titleNew")}
        description={t("newDescription")}
      />
      <Composer accounts={accounts} aiConfigured={aiConfigured()} />
    </div>
  );
}
