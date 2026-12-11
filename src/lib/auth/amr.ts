/**
 * Passwordless enforcement helper (defence in depth; the primary block is the Postgres Custom Access Token hook
 * `public.reject_password_sessions`). Reads the `amr` claim of an access token that the caller has ALREADY validated
 * (e.g. via supabase.auth.getUser()); the signature is not checked here.
 * amr entries are `{ method, timestamp }` objects (older GoTrue versions: plain strings).
 */
export function amrMethods(accessToken: string | null | undefined): string[] {
  if (!accessToken) return [];
  const part = accessToken.split(".")[1];
  if (!part) return [];
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { amr?: unknown };
    if (!Array.isArray(claims.amr)) return [];
    return claims.amr
      .map((a) => (typeof a === "string" ? a : a && typeof a === "object" && typeof (a as { method?: unknown }).method === "string" ? (a as { method: string }).method : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export const hasPasswordAmr = (accessToken: string | null | undefined) => amrMethods(accessToken).includes("password");
