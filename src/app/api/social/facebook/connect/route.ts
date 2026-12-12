import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { relativeRedirect } from "@/lib/http/redirect";
import { createClient } from "@/lib/supabase/server";
import { buildDialogUrl } from "@/services/meta/graph";
import { getGraphClient } from "@/services/meta/graph.server";
import { CONNECT_STATE_COOKIE, encodeStateCookie, newState, stateCookieOptions } from "@/services/meta/oauth-state";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return relativeRedirect("/login");

  let dialog: string;
  const state = newState();
  try {
    const { cfg, redirectUri } = getGraphClient();
    dialog = buildDialogUrl(cfg, { redirectUri, state });
  } catch {
    return relativeRedirect("/dashboard/social-accounts?error=" + encodeURIComponent((await getTranslations("msg"))("metaNotConfigured")));
  }
  const res = NextResponse.redirect(dialog, 303);
  res.cookies.set(CONNECT_STATE_COOKIE, encodeStateCookie(user.id, state), stateCookieOptions);
  return res;
}
