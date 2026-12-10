import { signInWithFacebook } from "./actions";
import { MagicLinkForm } from "./magic-link-form";

const ERRORS: Record<string, string> = {
  oauth_start_failed: "Could not start Facebook login.",
  auth_callback_failed: "Sign-in failed or the link has expired. Please try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      {error && <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-700">{ERRORS[error] ?? "Sign-in failed."}</p>}
      <form action={signInWithFacebook}>
        <button type="submit" className="w-full rounded bg-[#1877F2] px-3 py-2 text-sm text-white">
          Continue with Facebook
        </button>
      </form>
      <div className="text-center text-xs text-gray-500">or</div>
      <MagicLinkForm />
      <p className="text-xs text-gray-500">New here? Signing in creates your account automatically.</p>
    </main>
  );
}
