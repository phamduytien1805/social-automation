import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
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
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
          <CardDescription>New here? Signing in creates your account automatically.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {ERRORS[error] ?? "Sign-in failed."}
            </p>
          )}
          <form action={signInWithFacebook}>
            <Button type="submit" className="w-full">Continue with Facebook</Button>
          </form>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Separator className="flex-1" /> or <Separator className="flex-1" />
          </div>
          <MagicLinkForm />
        </CardContent>
        <CardFooter className="text-xs text-muted-foreground">
          Facebook login is identity only; it does not connect your Pages.
        </CardFooter>
      </Card>
    </main>
  );
}
