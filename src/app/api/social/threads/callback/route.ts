import type { NextRequest } from "next/server";
import { relativeRedirect } from "@/lib/http/redirect";
import { createClient } from "@/lib/supabase/server";
import { tryReconcile } from "@/services/n8n/reconcile";
import { connectThreadsAccount } from "@/services/social/accounts";
import { THREADS_COOKIE_PATH, THREADS_STATE_COOKIE, verifyState } from "@/services/threads/oauth-state";
import { getThreadsClient } from "@/services/threads/threads.server";
import { log } from "@/lib/log";

const enc = encodeURIComponent;
const back = (msg: string) => relativeRedirect(`/dashboard/social-accounts?error=${enc(msg)}`);

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return relativeRedirect("/login");

  const params = request.nextUrl.searchParams;
  const finish = (r: ReturnType<typeof back>) => {
    r.cookies.delete({ name: THREADS_STATE_COOKIE, path: THREADS_COOKIE_PATH });
    return r;
  };
  if (!verifyState(request.cookies.get(THREADS_STATE_COOKIE)?.value, user.id, params.get("state"))) return finish(back("Connection expired or invalid. Please try again."));
  if (params.get("error")) return finish(back("Threads connection was cancelled or denied."));
  // Threads appends "#_" to the redirect; it never reaches the server, but strip it defensively.
  const code = params.get("code")?.replace(/#_$/, "");
  if (!code) return finish(back("Threads did not return an authorization code."));

  try {
    const { client, redirectUri } = getThreadsClient();
    const short = await client.exchangeCode(code, redirectUri);
    const long = await client.exchangeLongLived(short.token);
    const profile = await client.getProfile(long.token);
    await connectThreadsAccount(user.id, { threadsUserId: profile.id, username: profile.username, pictureUrl: profile.pictureUrl, token: long.token, expiresInSeconds: long.expiresIn });
    const setup = await tryReconcile(user.id);
    const who = profile.username ? `@${profile.username}` : "Threads account";
    return finish(relativeRedirect("/dashboard/social-accounts?notice=" + enc(`Connected ${who}` + (setup.ok ? ". Publishing is ready." : ". Publishing setup failed, retrying automatically."))));
  } catch (e) {
    // Never log tokens; ThreadsError messages come from Meta and contain none.
    log.error("[threads-connect] callback failed:", e instanceof Error ? `${e.name}: ${e.message}` : "unknown");
    return finish(back("Could not complete the Threads connection. Make sure you accepted the Threads tester invite, then try again."));
  }
}
