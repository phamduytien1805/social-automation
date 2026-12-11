/**
 * Turns a Supabase/PostgREST error into an Error that says what failed and why (code + message), e.g.
 * `store connect session failed (PGRST205): Could not find the table ...` (typical when a migration has not
 * been applied yet). PostgREST error messages never contain row data or secrets, so they are safe to log.
 */
export function adminError(action: string, e: { code?: string | null; message?: string; details?: string | null; hint?: string | null } | null | undefined): Error {
  const parts = [e?.code, e?.message].filter(Boolean).join(" ");
  const err = new Error(`${action} failed${parts ? ` (${parts})` : ""}`);
  console.error(`[db] ${err.message}`, e?.hint ? `hint: ${e.hint}` : "");
  return err;
}
