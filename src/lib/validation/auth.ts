import { z } from "zod";

export const magicLinkSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address")),
});

export const profileSchema = z.object({
  full_name: z.string().trim().max(120, "Name is too long"),
});

/** Only allow same-origin relative redirects (prevents open redirects via ?next=). */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}

/** OTP types accepted on /auth/confirm (email links only). */
export const emailOtpTypeSchema = z.enum(["email", "signup", "magiclink"]);

/** Word the user must type to confirm account deletion. */
export const DELETE_CONFIRMATION = "DELETE";

/** Shown when the allowlist refuses an email at the login form. */
export const NOT_INVITED_MESSAGE = "This email address has not been invited. Ask the owner to add it.";
