import { createServerClient } from "@supabase/ssr";
import { sameHostRedirect } from "@/lib/http/redirect";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/lib/env";
import { hasPasswordAmr } from "@/lib/auth/amr";

/** Refreshes the Supabase session cookie and gates /dashboard/**. Used by src/proxy.ts. */
export async function updateSession(request: NextRequest) {
  const env = getPublicEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getUser() validates the JWT with the Auth server (do not trust getSession() here).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  // Passwordless only: a session whose amr contains "password" must never be used (the Auth hook already refuses to
  // issue such tokens; this covers a hook that is not configured yet or tokens issued before it was).
  if (user) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (hasPasswordAmr(session?.access_token)) {
      await supabase.auth.signOut();
      const redirect = sameHostRedirect(request, "/login?error=password_disabled");
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }
  if (!user && pathname.startsWith("/dashboard")) {
    const redirect = sameHostRedirect(request, "/login");
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  if (user && pathname === "/login") {
    return sameHostRedirect(request, "/dashboard");
  }
  return response;
}
