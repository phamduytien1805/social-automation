import type { Metadata } from "next";
import { Wordmark } from "@/components/wordmark";

export const metadata: Metadata = { title: "Privacy policy" };

const UPDATED = "12 December 2026";

/** Public page (outside /dashboard, so no sign-in). Linked from the Meta app settings as the Privacy Policy URL. */
export default function PrivacyPage() {
  const contact = process.env.PRIVACY_CONTACT_EMAIL;
  return (
    <main className="mx-auto w-full max-w-[720px] space-y-8 px-4 py-12 md:px-8">
      <Wordmark />
      <header className="space-y-2 border-t-2 border-foreground pt-6">
        <h1 className="type-page">Privacy policy</h1>
        <p className="type-meta">Last updated {UPDATED}</p>
      </header>

      <Section title="About this app">
        <p>This is a private, invitation-only tool for writing, scheduling and publishing posts to Facebook Pages, Instagram professional accounts and Threads profiles. It is not a commercial service. Only people the owner has invited can sign in.</p>
      </Section>

      <Section title="What we collect">
        <ul className="list-disc space-y-1 pl-5">
          <li>Your email address and sign-in details, so you can sign in.</li>
          <li>The Facebook Pages, Instagram accounts and Threads profiles you choose to connect: their IDs, names, usernames and profile pictures.</li>
          <li>Access tokens Meta issues when you connect those accounts. They are encrypted before they are stored.</li>
          <li>The posts you create: captions, images, videos, chosen locations, schedules, and publishing results such as post links and error messages.</li>
          <li>Basic usage records needed to run the service, such as rate-limit counters for the AI caption assistant.</li>
        </ul>
      </Section>

      <Section title="How we use it">
        <p>Only to publish and schedule the posts you ask for, show their status, and search places when you tag a location. We do not sell your data, show ads, or use it to build profiles.</p>
      </Section>

      <Section title="Who we share it with">
        <ul className="list-disc space-y-1 pl-5">
          <li><strong>Meta</strong> (Facebook, Instagram, Threads): your posts and media, sent to the accounts you choose.</li>
          <li><strong>Hosting providers</strong> that store and run the app (database, file storage, server hosting and the automation server).</li>
          <li><strong>An AI model provider</strong>, only when you use the caption assistant: the caption text and options you send. The provider is asked not to keep or train on this data.</li>
          <li><strong>An email provider</strong>, to send sign-in links and alert emails.</li>
        </ul>
      </Section>

      <Section title="How long we keep it">
        <p>Your data is kept while your account exists. Uploaded media that is never attached to a post is removed automatically. When you disconnect an account, its access tokens are deleted.</p>
      </Section>

      <Section title="Deleting your data">
        <p>Sign in and open <strong>Settings → Delete account</strong>. This permanently deletes your account, connected accounts, access tokens, posts, media and history. You can also remove this app from Facebook at <strong>Settings &amp; privacy → Settings → Apps and websites</strong>, then ask the owner to delete your data{contact ? <> at <a className="underline" href={`mailto:${contact}`}>{contact}</a></> : null}.</p>
      </Section>

      <Section title="Security">
        <p>Data is sent over HTTPS. Access tokens and other secrets are encrypted at rest, and database rules keep each user&apos;s data separate.</p>
      </Section>

      <Section title="Contact">
        <p>{contact ? <>Questions about this policy: <a className="underline" href={`mailto:${contact}`}>{contact}</a>.</> : <>Questions about this policy: contact the person who invited you.</>}</p>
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
