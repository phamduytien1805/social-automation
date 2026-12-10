import { NextResponse } from "next/server";

/**
 * Redirect with a RELATIVE Location header so the browser stays on the host it is already on.
 * Absolute redirects built from request.nextUrl can switch 127.0.0.1 <-> localhost in dev (or to an
 * internal host behind a proxy), which drops the session cookie that was just set on the original host.
 * `path` must be a same-origin path (validate user input with safeNextPath first).
 */
export function relativeRedirect(path: string, status: 302 | 303 | 307 = 303): NextResponse {
  return new NextResponse(null, { status, headers: { Location: path } });
}

/**
 * Absolute redirect for proxy.ts (Next middleware rejects relative Location headers). Uses the Host the
 * browser actually sent (x-forwarded-host behind Vercel) instead of request.nextUrl, for the same reason.
 */
export function sameHostRedirect(
  request: { headers: Headers; nextUrl: URL },
  path: string,
  status: 302 | 303 | 307 = 307,
): NextResponse {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host;
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  return NextResponse.redirect(new URL(path, `${proto}://${host}`), status);
}
