/**
 * Facebook Graph / Login helpers for the Page-connect flow. Pure (config passed in, fetch injectable).
 * Verified 2026-12-11 against Meta docs: dialog `https://www.facebook.com/{ver}/dialog/oauth` (client_id,
 * redirect_uri, state, response_type=code, scope | config_id); code exchange and long-lived exchange are both
 * `GET graph.facebook.com/{ver}/oauth/access_token` (grant_type=fb_exchange_token for the latter);
 * `GET /me/accounts`; `POST /{page-id}/feed` (message) returns `{id}`; `POST /{page-id}/photos` (url, caption) returns
 * `{id, post_id}`; Instagram: `POST /{ig}/media` (image_url, caption), `GET /{container}?fields=status_code`
 * (IN_PROGRESS|FINISHED|ERROR|EXPIRED|PUBLISHED), `POST /{ig}/media_publish` (creation_id), 100 posts / 24 h.
 * Place search (verified 2026-12-12): `GET /pages/search?q=&fields=id,name,location,link` with a USER access token; results
 * without `location` are not location pages and are dropped. `/search?type=place` is deprecated.
 * IG profile fields (`username`, `profile_picture_url`) are read with the parent Page token (from prior knowledge,
 * the docs page for the IG User node returned 404 when fetched).
 */
import { z } from "zod";

export const PAGE_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "publish_video", // required to publish Facebook videos (added after the audit, 2026-12-11)
  "business_management", // kept on purpose: Pages owned by a Business Manager need it
  "instagram_basic",
  "instagram_content_publish",
] as const;

export interface GraphConfig {
  appId: string;
  appSecret: string;
  version: string;
  connectConfigId?: string;
  fetch?: typeof fetch;
}

export class GraphError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

const graphErrorBody = z.object({
  error: z.object({ message: z.string().optional(), type: z.string().optional(), code: z.number().optional(), error_subcode: z.number().optional() }).loose(),
});

/** Graph OAuth error 190 = invalid/expired/revoked access token. */
export function isInvalidTokenError(code: number | undefined, message?: string): boolean {
  if (code === 190) return true;
  return code === undefined && !!message && /\(#?190\)|"code"\s*:\s*190|access token.*(invalid|expired|revoked)|session has (expired|been invalidated)/i.test(message);
}

export function buildDialogUrl(cfg: GraphConfig, args: { redirectUri: string; state: string }): string {
  const u = new URL(`https://www.facebook.com/${cfg.version}/dialog/oauth`);
  u.searchParams.set("client_id", cfg.appId);
  u.searchParams.set("redirect_uri", args.redirectUri);
  u.searchParams.set("state", args.state);
  u.searchParams.set("response_type", "code");
  if (cfg.connectConfigId) u.searchParams.set("config_id", cfg.connectConfigId);
  else u.searchParams.set("scope", PAGE_SCOPES.join(","));
  return u.toString();
}

const tokenResponse = z.object({ access_token: z.string().min(1), expires_in: z.number().optional() }).loose();
const pageSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    access_token: z.string().min(1),
    tasks: z.array(z.string()).optional(),
    instagram_business_account: z.object({ id: z.string() }).loose().optional(),
  })
  .loose();
const accountsResponse = z.object({
  data: z.array(pageSchema),
  paging: z.object({ next: z.string().optional() }).loose().optional(),
});
export type FacebookPage = z.infer<typeof pageSchema>;

const permissionsResponse = z.object({ data: z.array(z.object({ permission: z.string(), status: z.string() }).loose()) });
/** Permission needed to publish Facebook videos; stored per account at connect time (metadata.can_publish_video). */
export const VIDEO_PERMISSION = "publish_video";

const igProfileSchema = z.object({ id: z.string().optional(), username: z.string().optional(), profile_picture_url: z.string().optional() }).loose();
export interface InstagramProfile {
  username: string | null;
  pictureUrl: string | null;
}

export interface PlaceResult {
  id: string;
  name: string;
  city: string | null;
  country: string | null;
  street: string | null;
}

const placeSchema = z.object({
  id: z.string().regex(/^\d{1,24}$/),
  name: z.string().min(1),
  location: z.object({ city: z.string().optional(), country: z.string().optional(), street: z.string().optional() }).loose().optional(),
});
export const MAX_PLACE_RESULTS = 8;

/** Keep only results that are real locations (have `location` data), at most MAX_PLACE_RESULTS, de-duplicated by id. */
export function mapPlaceResults(json: unknown): PlaceResult[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: PlaceResult[] = [];
  for (const item of data) {
    const p = placeSchema.safeParse(item);
    if (!p.success || !p.data.location || seen.has(p.data.id)) continue;
    seen.add(p.data.id);
    const l = p.data.location;
    out.push({ id: p.data.id, name: p.data.name.slice(0, 200), city: l.city?.trim() || null, country: l.country?.trim() || null, street: l.street?.trim() || null });
    if (out.length >= MAX_PLACE_RESULTS) break;
  }
  return out;
}

export function createGraphClient(cfg: GraphConfig) {
  const doFetch = cfg.fetch ?? fetch;
  const base = `https://graph.facebook.com/${cfg.version}`;

  async function get<T>(url: string, schema: z.ZodType<T>, headers?: Record<string, string>): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(url, { signal: AbortSignal.timeout(15_000), ...(headers ? { headers } : {}) });
    } catch {
      throw new GraphError("Could not reach Facebook");
    }
    const json: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const e = graphErrorBody.safeParse(json);
      throw new GraphError(e.success ? (e.data.error.message ?? "Facebook error") : "Facebook error", e.success ? e.data.error.code : undefined, res.status);
    }
    const p = schema.safeParse(json);
    if (!p.success) throw new GraphError("Unexpected response from Facebook", undefined, res.status);
    return p.data;
  }

  /** Same exchange, also returning `expires_in` seconds when Meta sends it (stored for the place-search token). */
  async function exchangeLongLivedWithExpiry(shortToken: string): Promise<{ token: string; expiresIn: number | null }> {
    const u = new URL(`${base}/oauth/access_token`);
    u.searchParams.set("grant_type", "fb_exchange_token");
    u.searchParams.set("client_id", cfg.appId);
    u.searchParams.set("client_secret", cfg.appSecret);
    u.searchParams.set("fb_exchange_token", shortToken);
    const r = await get(u.toString(), tokenResponse);
    return { token: r.access_token, expiresIn: r.expires_in ?? null };
  }

  return {
    async exchangeCode(code: string, redirectUri: string): Promise<string> {
      const u = new URL(`${base}/oauth/access_token`);
      u.searchParams.set("client_id", cfg.appId);
      u.searchParams.set("client_secret", cfg.appSecret);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("code", code);
      return (await get(u.toString(), tokenResponse)).access_token;
    },
    exchangeLongLivedWithExpiry,
    async exchangeLongLived(shortToken: string): Promise<string> {
      return (await exchangeLongLivedWithExpiry(shortToken)).token;
    },
    /**
     * `GET /pages/search?q=...&fields=id,name,location,link` (Pages Search, needs a USER access token). The token travels in
     * the Authorization header, never in the URL. Results without `location` are dropped (see `mapPlaceResults`).
     */
    async searchPlaces(token: string, query: string): Promise<PlaceResult[]> {
      const u = new URL(`${base}/pages/search`);
      u.searchParams.set("q", query);
      u.searchParams.set("fields", "id,name,location,link");
      u.searchParams.set("limit", "15");
      const r = await get(u.toString(), z.unknown(), { Authorization: `Bearer ${token}` });
      return mapPlaceResults(r);
    },
    /** Username + avatar of a linked Instagram account, read with that Page's token. Never throws: falls back to nulls. */
    async getInstagramProfile(igUserId: string, pageToken: string): Promise<InstagramProfile> {
      try {
        const u = new URL(`${base}/${encodeURIComponent(igUserId)}`);
        u.searchParams.set("fields", "username,profile_picture_url");
        u.searchParams.set("access_token", pageToken);
        const r = await get(u.toString(), igProfileSchema);
        return { username: r.username ?? null, pictureUrl: r.profile_picture_url ?? null };
      } catch {
        return { username: null, pictureUrl: null };
      }
    },
    /** Permissions currently granted to the app by this user token (`GET /me/permissions`). Null when it cannot be read. */
    async listGrantedPermissions(userToken: string): Promise<string[] | null> {
      try {
        const u = new URL(`${base}/me/permissions`);
        u.searchParams.set("access_token", userToken);
        const r = await get(u.toString(), permissionsResponse);
        return r.data.filter((p) => p.status === "granted").map((p) => p.permission);
      } catch {
        return null;
      }
    },
    /** All Pages the user granted (follows paging). Page tokens derived from a long-lived user token do not expire. */
    async listPages(userToken: string): Promise<FacebookPage[]> {
      const u = new URL(`${base}/me/accounts`);
      u.searchParams.set("fields", "id,name,access_token,tasks,instagram_business_account");
      u.searchParams.set("limit", "100");
      u.searchParams.set("access_token", userToken);
      const pages: FacebookPage[] = [];
      let next: string | undefined = u.toString();
      for (let i = 0; next && i < 10; i++) {
        const r: z.infer<typeof accountsResponse> = await get(next, accountsResponse);
        pages.push(...r.data);
        next = r.paging?.next;
      }
      return pages;
    },
  };
}
