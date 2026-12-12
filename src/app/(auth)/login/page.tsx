import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/notice";
import { PlatformIcon } from "@/components/platform-icon";
import { Wordmark } from "@/components/wordmark";
import { signInWithFacebook } from "./actions";
import { MagicLinkForm } from "./magic-link-form";

const ERRORS: Record<string, string> = {
  oauth_start_failed: "Could not start Facebook login.",
  password_disabled: "Password sign-in is disabled. Use Facebook or an email sign-in link.",
  auth_callback_failed: "Sign-in failed or the link has expired. Please try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; deleted?: string }> }) {
  const { error, deleted } = await searchParams;
  return (
    <main className="mx-auto grid min-h-screen w-full max-w-[1200px] grid-cols-1 content-center gap-12 px-4 py-12 md:grid-cols-12 md:gap-x-6 md:px-8">
      <div className="space-y-6 md:col-span-6 md:pr-12">
        <Wordmark />
        <h1 className="type-page text-balance md:text-5xl md:leading-[1.05]">Publish once. Reach every channel.</h1>
        <p className="max-w-md text-base text-muted-foreground">Compose, schedule and track posts to Facebook Pages, Instagram and Threads from one place.</p>
      </div>
      <div className="md:col-span-5 md:col-start-8">
        <div className="space-y-6 border-t-2 border-foreground pt-6">
          <div className="space-y-1">
            <p className="type-eyebrow">Sign in</p>
            <p className="text-sm text-muted-foreground">New here? Your account is created automatically on first sign-in.</p>
          </div>
          {deleted === "1" && <Notice tone="success">Your account and all its data were deleted.</Notice>}
          {error && <Notice tone="error">{ERRORS[error] ?? "Sign-in failed."}</Notice>}
          <form action={signInWithFacebook}>
            <Button type="submit" className="w-full"><PlatformIcon platform="facebook" /> Continue with Facebook</Button>
          </form>
          <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator" aria-label="or">
            <span className="h-px flex-1 bg-border" /> OR <span className="h-px flex-1 bg-border" />
          </div>
          <MagicLinkForm />
          <p className="type-meta">Facebook login is identity only; it does not connect your Pages.</p>
          <p className="type-meta">To connect Facebook, Instagram or Threads you need a tester invitation first. <Link className="underline underline-offset-2" href="/access">How to get access</Link></p>
        </div>
      </div>
    </main>
  );
}
