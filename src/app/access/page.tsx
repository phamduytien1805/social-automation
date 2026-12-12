import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AccessSteps } from "@/components/access-steps";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Wordmark } from "@/components/wordmark";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("access");
  return { title: t("title") };
}

/** Public page (outside /dashboard): share it with new testers. */
export default async function AccessPage() {
  const t = await getTranslations("access");
  return (
    <main className="mx-auto w-full max-w-[720px] space-y-8 px-4 py-12 md:px-8">
      <div className="flex items-center justify-between gap-4">
        <Wordmark />
        <LanguageSwitcher />
      </div>
      <header className="space-y-2 border-t-2 border-foreground pt-6">
        <h1 className="type-page">{t("title")}</h1>
      </header>
      <AccessSteps />
      <p className="text-sm"><Link className="underline underline-offset-2" href="/login">{t("signIn")}</Link></p>
    </main>
  );
}
