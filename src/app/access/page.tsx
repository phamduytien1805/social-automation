import type { Metadata } from "next";
import Link from "next/link";
import { AccessSteps } from "@/components/access-steps";
import { Wordmark } from "@/components/wordmark";

export const metadata: Metadata = { title: "How to get access" };

/** Public page (outside /dashboard): share it with new testers. */
export default function AccessPage() {
  return (
    <main className="mx-auto w-full max-w-[720px] space-y-8 px-4 py-12 md:px-8">
      <Wordmark />
      <header className="space-y-2 border-t-2 border-foreground pt-6">
        <h1 className="type-page">How to get access</h1>
      </header>
      <AccessSteps />
      <p className="text-sm"><Link className="underline underline-offset-2" href="/login">Sign in</Link></p>
    </main>
  );
}
