import type { NextRequest } from "next/server";
import { relativeRedirect } from "@/lib/http/redirect";
import { createClient } from "@/lib/supabase/server";
import { getGraphClient } from "@/services/meta/graph.server";
import { saveMetaUserToken } from "@/services/meta/user-token.server";
import { CONNECT_STATE_COOKIE, verifyState } from "@/services/meta/oauth-state";
import { createConnectSession, purgeExpiredConnectSessions } from "@/services/social/connect-sessions";
import { log } from "@/lib/log";

const back = (msg: string) => relativeRedirect(`/dashboard/social-accounts?error=${encodeURIComponent(msg)}`);

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return relativeRedirect("/login");

  const params = request.nextUrl.searchParams;
  const cookieState = request.cookies.get(CONNECT_STATE_COOKIE)?.value;
  const finish = (r: ReturnType<typeof back>) => {
    r.cookies.delete({ name: CONNECT_STATE_COOKIE, path: "/api/social/facebook" });
    return r;
  };
  if (!verifyState(cookieState, user.id, params.get("state"))) return finish(back("Connection expired or invalid. Please try again."));

  if (params.get("error")) return finish(back("Facebook connection was cancelled or denied."));
  const code = params.get("code");
  if (!code) return finish(back("Facebook did not return an authorization code."));

  try {
    const { client, redirectUri } = getGraphClient();
    const short = await client.exchangeCode(code, redirectUri);
    const { token: long, expiresIn } = await client.exchangeLongLivedWithExpiry(short);
    const pages = await client.listPages(long);
    const granted = await client.listGrantedPermissions(long);
    if (pages.length === 0) return finish(back("No Facebook Pages were granted. Select at least one Page in the dialog."));
    // Fallback credential for place search only (encrypted, service-role table). Failing to store it must not break connecting.
    try {
      await saveMetaUserToken(user.id, long, expiresIn);
    } catch {
      log.error("[facebook-connect] could not store the user token for location search");
    }
    await purgeExpiredConnectSessions(user.id);
    const id = await createConnectSession(user.id, {
      granted_permissions: granted,
      pages: await Promise.all(
        pages.map(async (p) => {
          const igId = p.instagram_business_account?.id ?? null;
          const ig = igId ? await client.getInstagramProfile(igId, p.access_token) : null;
          return {
            id: p.id,
            name: p.name,
            access_token: p.access_token,
            tasks: p.tasks ?? [],
            instagram_business_account_id: igId,
            instagram_username: ig?.username ?? null,
            instagram_picture_url: ig?.pictureUrl ?? null,
          };
        }),
      ),
    });
    return finish(relativeRedirect(`/dashboard/social-accounts/connect/facebook?session=${id}`));
  } catch (e) {
    // Never log tokens; GraphError messages come from Meta and contain none.
    log.error("[facebook-connect] callback failed:", e instanceof Error ? `${e.name}: ${e.message}` : "unknown");
    return finish(back("Could not complete the Facebook connection. Please try again."));
  }
}
