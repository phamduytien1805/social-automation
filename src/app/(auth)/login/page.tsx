import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/notice";
import { PlatformIcon } from "@/components/platform-icon";
import { Wordmark } from "@/components/wordmark";
import { signInWithFacebook } from "./actions";
import { MagicLinkForm } from "./magic-link-form";

const ERROR_KEYS = ["oauth_start_failed", "password_disabled", "auth_callback_failed"] as const;

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; deleted?: string }> }) {
  const { error, deleted } = await searchParams;
  const t = await getTranslations("login");
  const errorKey = (ERROR_KEYS as readonly string[]).includes(error ?? "") ? (error as (typeof ERROR_KEYS)[number]) : "generic";
  return (
    <main className="relative mx-auto grid min-h-screen w-full max-w-[1200px] grid-cols-1 content-center gap-12 px-4 py-12 md:grid-cols-12 md:gap-x-6 md:px-8">
      <div className="absolute top-4 right-4 md:top-6 md:right-8"><LanguageSwitcher /></div>
      <div className="space-y-6 md:col-span-6 md:pr-12">
        <Wordmark />
        <h1 className="type-page text-balance md:text-5xl md:leading-[1.05]">{t("headline")}</h1>
        <p className="max-w-md text-base text-muted-foreground">{t("intro")}</p>
      </div>
      <div className="md:col-span-5 md:col-start-8">
        <div className="space-y-6 border-t-2 border-foreground pt-6">
          <div className="space-y-1">
            <p className="type-eyebrow">{t("signIn")}</p>
            <p className="text-sm text-muted-foreground">{t("newHere")}</p>
          </div>
          {deleted === "1" && <Notice tone="success">{t("deleted")}</Notice>}
          {error && <Notice tone="error">{t(`errors.${errorKey}`)}</Notice>}
          <form action={signInWithFacebook}>
            <Button type="submit" className="w-full"><PlatformIcon platform="facebook" /> {t("continueFacebook")}</Button>
          </form>
          <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator" aria-label={t("or")}>
            <span className="h-px flex-1 bg-border" /> {t("orText")} <span className="h-px flex-1 bg-border" />
          </div>
          <MagicLinkForm />
          <p className="type-meta">{t("identityOnly")}</p>
          <p className="type-meta">{t("needInvite")} <Link className="underline underline-offset-2" href="/access">{t("howToAccess")}</Link></p>
        </div>
      </div>
    </main>
  );
}
