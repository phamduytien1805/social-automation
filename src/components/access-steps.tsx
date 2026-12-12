import { useTranslations } from "next-intl";

/**
 * How a new user gets access while the Meta app is in Development mode: the owner adds them as a Tester (Facebook +
 * Instagram) and a Threads Tester; they accept both invites, then connect their accounts. Shared by the public /access
 * page and the Accounts page. Server component (reads the optional owner contact address).
 */
export function AccessSteps() {
  const t = useTranslations("access");
  const contact = process.env.PRIVACY_CONTACT_EMAIL;
  const owner = contact ? <a className="underline underline-offset-2" href={`mailto:${contact}`}>{t("owner")} ({contact})</a> : t("owner");
  const link = (href: string) => function ExternalLink(chunks: React.ReactNode) {
    return <a className="underline underline-offset-2" href={href} target="_blank" rel="noreferrer">{chunks}</a>;
  };
  return (
    <div className="space-y-5 text-sm leading-relaxed">
      <p className="text-muted-foreground">{t("intro")}</p>
      <ol className="space-y-4">
        <Step n={1} title={t("step1Title")}>{t.rich("step1", { owner: () => owner })}</Step>
        <Step n={2} title={t("step2Title")}>
          {t.rich("step2", { settings: link("https://www.facebook.com/settings/?tab=applications"), developers: link("https://developers.facebook.com/apps") })}
        </Step>
        <Step n={3} title={t("step3Title")}>
          {t.rich("step3", { threads: link("https://www.threads.com/settings/website_permissions") })}
        </Step>
        <Step n={4} title={t("step4Title")}>
          {t.rich("step4", { b: (chunks) => <span className="font-medium">{chunks}</span> })}
        </Step>
      </ol>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[2rem_1fr] gap-x-2">
      <span className="font-mono text-xs leading-6 text-muted-foreground tabular-nums">{String(n).padStart(2, "0")}</span>
      <div className="space-y-0.5">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{children}</p>
      </div>
    </li>
  );
}
