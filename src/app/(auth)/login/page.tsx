import { Notice } from "@/components/notice";
import { PlatformIcon } from "@/components/platform-icon";
import { Sphere, StageTile, Tile } from "@/components/tile";
import { Button } from "@/components/ui/button";
import { Wordmark } from "@/components/wordmark";
import { signInWithFacebook } from "./actions";
import { MagicLinkForm } from "./magic-link-form";

const ERRORS: Record<string, string> = {
  oauth_start_failed: "Could not start Facebook login.",
  password_disabled: "Password sign-in is disabled. Use Facebook or an email sign-in link.",
  auth_callback_failed: "Sign-in failed or the link has expired. Please try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[960px] flex-col justify-center gap-10 px-4 py-12 md:px-8">
      <div className="space-y-5 text-center">
        <Wordmark className="justify-center" />
        <p className="text-[17px] font-medium text-orange-text">New · Carousels and video</p>
        <h1 className="type-display mx-auto max-w-3xl text-balance">Publish once. Reach every channel.</h1>
        <p className="type-body-lg mx-auto max-w-lg text-muted-foreground">Compose, schedule and track posts to Facebook Pages, Instagram and Threads from one place.</p>
      </div>
      <div className="grid gap-5 md:grid-cols-5">
        <Tile hero className="space-y-6 md:col-span-3 md:p-10">
          <div className="space-y-1.5">
            <h2 className="type-section">Sign in</h2>
            <p className="text-[15px] text-muted-foreground">New here? Signing in creates your account automatically.</p>
          </div>
          {error && <Notice tone="error">{ERRORS[error] ?? "Sign-in failed."}</Notice>}
          <form action={signInWithFacebook}>
            <Button type="submit" size="lg" className="w-full"><PlatformIcon platform="facebook" className="size-5" /> Continue with Facebook</Button>
          </form>
          <div className="flex items-center gap-3 text-[13px] text-muted-foreground" role="separator" aria-label="or">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          <MagicLinkForm />
          <p className="type-meta">Facebook login is identity only; it does not connect your Pages.</p>
        </Tile>
        <StageTile aria-hidden className="hidden items-center justify-center md:col-span-2 md:flex">
          <Sphere className="w-3/5 max-w-48" />
        </StageTile>
      </div>
    </main>
  );
}
