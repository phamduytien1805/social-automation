/** Pure allowlist helpers (no env, no I/O) so they can be unit tested. */

/** Lower-case + trim; null for anything that is not a plausible email. */
export function normalizeEmail(email: string | null | undefined): string | null {
  const e = (email ?? "").trim().toLowerCase();
  return e && e.includes("@") && e.length <= 254 ? e : null;
}

/** Parse the ALLOWED_EMAILS env value (comma/semicolon/whitespace separated) into a set of normalised emails. */
export function parseAllowedEmails(value: string | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const part of (value ?? "").split(/[,;\s]+/)) {
    const e = normalizeEmail(part);
    if (e) out.add(e);
  }
  return out;
}

/** True when the email is in the env list. The `allowed_emails` table is consulted separately by the caller. */
export function isInEnvAllowlist(email: string | null | undefined, envValue: string | null | undefined): boolean {
  const e = normalizeEmail(email);
  return !!e && parseAllowedEmails(envValue).has(e);
}

/** Masks an email for logs: "ab***@example.com". */
export function maskEmail(email: string | null | undefined): string {
  const e = normalizeEmail(email);
  if (!e) return "(none)";
  const [local, domain] = e.split("@");
  return `${local.slice(0, 2)}***@${domain}`;
}
