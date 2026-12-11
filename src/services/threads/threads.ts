/**
 * Threads API helpers (pure: config passed in, fetch injectable).
 * Verified 2026-12-11 against Meta docs (developers.facebook.com/docs/threads): host `https://graph.threads.com`
 * (docs examples use the `/v1.0/` prefix for publishing), authorization window `https://threads.com/oauth/authorize`
 * (client_id, redirect_uri, response_type=code, scope, state), code exchange `POST /oauth/access_token`
 * (client_id, client_secret, code, grant_type=authorization_code, redirect_uri) -> {access_token, user_id (JSON number)},
 * long-lived `GET /access_token?grant_type=th_exchange_token&client_secret&access_token` -> {access_token, expires_in},
 * refresh `GET /refresh_access_token?grant_type=th_refresh_token&access_token` (token >= 24 h old, not expired, 60 days).
 * NOT retrievable from the docs (prior knowledge): `GET /me?fields=id,username,threads_profile_picture_url`.
 */
import { z } from "zod";

export const THREADS_SCOPES = ["threads_basic", "threads_content_publish"] as const;
export const THREADS_HOST = "https://graph.threads.com";
export const THREADS_AUTHORIZE_URL = "https://threads.com/oauth/authorize";
export const THREADS_API_VERSION = "v1.0";
export const THREADS_TEXT_MAX = 500;

export interface ThreadsConfig {
  appId: string;
  appSecret: string;
  fetch?: typeof fetch;
}

export class ThreadsError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ThreadsError";
  }
}

const errorBody = z.object({
  error: z.object({ message: z.string().optional(), type: z.string().optional(), code: z.number().optional() }).loose().optional(),
  error_message: z.string().optional(),
});

export function buildThreadsAuthorizeUrl(cfg: Pick<ThreadsConfig, "appId">, args: { redirectUri: string; state: string }): string {
  const u = new URL(THREADS_AUTHORIZE_URL);
  u.searchParams.set("client_id", cfg.appId);
  u.searchParams.set("redirect_uri", args.redirectUri);
  u.searchParams.set("scope", THREADS_SCOPES.join(","));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("state", args.state);
  return u.toString();
}

const shortToken = z.object({ access_token: z.string().min(1), user_id: z.union([z.string(), z.number()]).optional() }).loose();
const longToken = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() }).loose();
const profileSchema = z.object({ id: z.union([z.string(), z.number()]), username: z.string().optional(), threads_profile_picture_url: z.string().optional() }).loose();

export interface ThreadsProfile {
  id: string;
  username: string | null;
  pictureUrl: string | null;
}

export function createThreadsClient(cfg: ThreadsConfig) {
  const doFetch = cfg.fetch ?? fetch;

  async function call<T>(url: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new ThreadsError("Could not reach Threads");
    }
    // user_id is a JSON number that can exceed 2^53: read as text and quote big integers before parsing.
    const text = await res.text().catch(() => "");
    let json: unknown;
    try {
      json = JSON.parse(text.replace(/("user_id"\s*:\s*)(\d{15,})/g, '$1"$2"'));
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const e = errorBody.safeParse(json);
      const msg = e.success ? (e.data.error?.message ?? e.data.error_message) : undefined;
      throw new ThreadsError(msg ?? "Threads error", e.success ? e.data.error?.code : undefined, res.status);
    }
    const p = schema.safeParse(json);
    if (!p.success) throw new ThreadsError("Unexpected response from Threads", undefined, res.status);
    return p.data;
  }

  return {
    async exchangeCode(code: string, redirectUri: string): Promise<{ token: string; userId: string | null }> {
      const body = new URLSearchParams({ client_id: cfg.appId, client_secret: cfg.appSecret, code, grant_type: "authorization_code", redirect_uri: redirectUri });
      const r = await call(`${THREADS_HOST}/oauth/access_token`, shortToken, { method: "POST", body });
      return { token: r.access_token, userId: r.user_id === undefined ? null : String(r.user_id) };
    },
    async exchangeLongLived(shortLived: string): Promise<{ token: string; expiresIn: number }> {
      const u = new URL(`${THREADS_HOST}/access_token`);
      u.searchParams.set("grant_type", "th_exchange_token");
      u.searchParams.set("client_secret", cfg.appSecret);
      u.searchParams.set("access_token", shortLived);
      const r = await call(u.toString(), longToken);
      return { token: r.access_token, expiresIn: r.expires_in };
    },
    async refreshToken(token: string): Promise<{ token: string; expiresIn: number }> {
      const u = new URL(`${THREADS_HOST}/refresh_access_token`);
      u.searchParams.set("grant_type", "th_refresh_token");
      u.searchParams.set("access_token", token);
      const r = await call(u.toString(), longToken);
      return { token: r.access_token, expiresIn: r.expires_in };
    },
    async getProfile(token: string): Promise<ThreadsProfile> {
      const u = new URL(`${THREADS_HOST}/${THREADS_API_VERSION}/me`);
      u.searchParams.set("fields", "id,username,threads_profile_picture_url");
      const r = await call(u.toString(), profileSchema, { headers: { Authorization: `Bearer ${token}` } });
      return { id: String(r.id), username: r.username ?? null, pictureUrl: r.threads_profile_picture_url ?? null };
    },
  };
}
