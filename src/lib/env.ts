/**
 * Environment schemas (Zod). Two halves:
 *  - public env: NEXT_PUBLIC_* only, safe in client bundles.
 *  - server env: secrets. Parsed ONLY via `getServerEnv()` in `./env.server.ts`
 *    (which imports `server-only`, so client components cannot import it).
 * This file contains schemas/parsers only, no secret values, so it is safe to import anywhere
 * and easy to unit test.
 */
import { z } from "zod";

/** Treat empty strings (e.g. `FOO=` in .env) as unset. */
const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.url().optional());

const base64Key32 = z.string().refine(
  (v) => {
    const buf = Buffer.from(v, "base64");
    return buf.length === 32 && buf.toString("base64") === v;
  },
  { message: "must be base64 encoding of exactly 32 bytes (generate: openssl rand -base64 32)" },
);

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  // Sentry DSNs are public by design. Unset = Sentry is completely off (Phase 7).
  NEXT_PUBLIC_SENTRY_DSN: optionalUrl,
});
export type PublicEnv = z.infer<typeof publicEnvSchema>;

export const serverEnvSchema = z.object({
  // --- required from Phase 1 ---
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  TOKEN_ENCRYPTION_KEY: base64Key32,
  TOKEN_ENCRYPTION_KEY_VERSION: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(1),
  ),
  APP_BASE_URL: z.url(),

  // --- Phase-1-irrelevant: optional for now, become required in the phase that uses them ---
  // Meta / Threads OAuth (Phase 2 / 4)
  META_APP_ID: optionalString,
  META_APP_SECRET: optionalString,
  // Facebook Login for Business "Configuration ID" for APP LOGIN (identity only: public_profile + email).
  // Needed when the Meta app is a Business-type app (Page/Instagram use cases) that rejects plain scopes.
  META_LOGIN_CONFIG_ID: optionalString,
  // Facebook Login for Business Configuration ID for the PAGE-CONNECT flow (user access token;
  // pages_show_list, pages_read_engagement, pages_manage_posts, publish_video, business_management, instagram_*).
  // When unset the connect flow falls back to a plain `scope` parameter.
  META_CONNECT_CONFIG_ID: optionalString,
  META_GRAPH_VERSION: z.preprocess(emptyToUndefined, z.string().regex(/^v\d+\.\d+$/, "like v25.0").default("v25.0")),
  THREADS_APP_ID: optionalString,
  THREADS_APP_SECRET: optionalString,
  // n8n (Phase 2 / 3)
  N8N_BASE_URL: optionalUrl,
  N8N_API_KEY: optionalString,
  // Caddy basic auth in front of everything except /webhook/* (API calls need both it and the API key)
  N8N_BASIC_AUTH_USER: optionalString,
  N8N_BASIC_AUTH_PASSWORD: optionalString,
  // How long a replaced/removed n8n credential is kept before deletion (in-flight executions may still use it). Default 900 s.
  N8N_RETIRED_CREDENTIAL_GRACE_SECONDS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(900)),
  // Shared secret for pg_cron -> /api/internal/dispatch (Phase 2 / 6)
  INTERNAL_API_SECRET: optionalString,
  // Vercel Cron sends `Authorization: Bearer $CRON_SECRET` to /api/internal/cron/*; INTERNAL_API_SECRET is accepted too.
  CRON_SECRET: optionalString,
  // Sign-up allowlist fallback (comma separated emails). Checked in addition to the `allowed_emails` table so the owner
  // is never locked out. Both empty = nobody can sign in.
  ALLOWED_EMAILS: optionalString,
  // E-mail alerts over SMTP. All of HOST/USER/PASS/FROM must be set to enable sending; otherwise alerts only show in-app.
  SMTP_HOST: optionalString,
  SMTP_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).optional()),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  SMTP_FROM: optionalString,
  // AI caption assistant (Audit fixes C). Server-only. Unset = the Assist panel shows "AI assistant is not configured" and
  // no request is ever made.
  // OpenRouter (OpenAI-compatible API). AI_MODEL = primary model, AI_FALLBACK_MODELS = comma list tried by OpenRouter if it fails.
  OPENROUTER_API_KEY: optionalString,
  AI_MODEL: optionalString,
  AI_FALLBACK_MODELS: optionalString,
  // Sentry (optional, Phase 7). Unset SENTRY_DSN = no events leave the server. The auth token / org / project are only
  // read at BUILD time (next.config.ts) for source map upload; without the token the build skips the upload.
  SENTRY_DSN: optionalUrl,
  SENTRY_AUTH_TOKEN: optionalString,
  SENTRY_ORG: optionalString,
  SENTRY_PROJECT: optionalString,
});
export type ServerEnv = z.infer<typeof serverEnvSchema>;

function format(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

export function parsePublicEnv(source: Record<string, string | undefined>): PublicEnv {
  const r = publicEnvSchema.safeParse(source);
  if (!r.success) throw new Error(`Invalid public environment: ${format(r.error)}`);
  return r.data;
}

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const r = serverEnvSchema.safeParse(source);
  if (!r.success) throw new Error(`Invalid server environment: ${format(r.error)}`);
  return r.data;
}

/** NEXT_PUBLIC_* must be referenced literally so Next can inline them into client bundles. */
export function getPublicEnv(): PublicEnv {
  return parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
  });
}
