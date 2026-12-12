import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Wordmark } from "@/components/wordmark";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("privacy");
  return { title: t("title") };
}

const UPDATED = new Date("2026-12-12T00:00:00Z");

/** Public page (outside /dashboard, so no sign-in). Linked from the Meta app settings as the Privacy Policy URL. */
export default async function PrivacyPage() {
  const contact = process.env.PRIVACY_CONTACT_EMAIL;
  const t = await getTranslations("privacy");
  const format = await getFormatter();
  const b = (chunks: React.ReactNode) => <strong>{chunks}</strong>;
  const mail = (chunks: React.ReactNode) => <a className="underline" href={`mailto:${contact}`}>{chunks}</a>;
  return (
    <main className="mx-auto w-full max-w-[720px] space-y-8 px-4 py-12 md:px-8">
      <div className="flex items-center justify-between gap-4">
        <Wordmark />
        <LanguageSwitcher />
      </div>
      <header className="space-y-2 border-t-2 border-foreground pt-6">
        <h1 className="type-page">{t("title")}</h1>
        <p className="type-meta">{t("updated", { date: format.dateTime(UPDATED, { dateStyle: "long", timeZone: "UTC" }) })}</p>
      </header>

      <Section title={t("aboutTitle")}>
        <p>{t("about")}</p>
      </Section>

      <Section title={t("collectTitle")}>
        <ul className="list-disc space-y-1 pl-5">
          {(["collect1", "collect2", "collect3", "collect4", "collect5"] as const).map((k) => <li key={k}>{t(k)}</li>)}
        </ul>
      </Section>

      <Section title={t("useTitle")}>
        <p>{t("use")}</p>
      </Section>

      <Section title={t("shareTitle")}>
        <ul className="list-disc space-y-1 pl-5">
          {(["share1", "share2", "share3", "share4"] as const).map((k) => <li key={k}>{t.rich(k, { b })}</li>)}
        </ul>
      </Section>

      <Section title={t("keepTitle")}>
        <p>{t("keep")}</p>
      </Section>

      <Section title={t("deleteTitle")}>
        <p>{t.rich("delete", { b, mail, hasContact: contact ? "true" : "false", contact: contact ?? "" })}</p>
      </Section>

      <Section title={t("securityTitle")}>
        <p>{t("security")}</p>
      </Section>

      <Section title={t("contactTitle")}>
        <p>{contact ? t.rich("contact", { mail, contact }) : t("contactNone")}</p>
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 text-sm leading-relaxed">
      <h2 className="type-section">{title}</h2>
      {children}
    </section>
  );
}
