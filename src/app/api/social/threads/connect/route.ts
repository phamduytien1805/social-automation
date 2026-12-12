import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { relativeRedirect } from "@/lib/http/redirect";
import { createClient } from "@/lib/supabase/server";
import { buildThreadsAuthorizeUrl } from "@/services/threads/threads";
import { getThreadsClient } from "@/services/threads/threads.server";
import { encodeStateCookie, newState, THREADS_STATE_COOKIE, threadsStateCookieOptions } from "@/services/threads/oauth-state";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return relativeRedirect("/login");

  let url: string;
  const state = newState();
  try {
    const { cfg, redirectUri } = getThreadsClient();
    url = buildThreadsAuthorizeUrl(cfg, { redirectUri, state });
  } catch {
    return relativeRedirect("/dashboard/social-accounts?error=" + encodeURIComponent((await getTranslations("msg"))("threadsNotConfigured")));
  }
  const res = NextResponse.redirect(url, 303);
  res.cookies.set(THREADS_STATE_COOKIE, encodeStateCookie(user.id, state), threadsStateCookieOptions);
  return res;
}
