import "server-only";
import { z } from "zod";
import { log } from "@/lib/log";
import { createRateLimiter, createTtlCache } from "@/lib/ttl-cache";
import { decryptSecret } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { PlaceOption } from "@/lib/location";
import { getGraphClient } from "./graph.server";
import { searchPlacesWithFallback, type TokenCandidate, type TokenKind } from "./place-search";
import { loadMetaUserToken } from "./user-token.server";

export const placeQuerySchema = z.string().trim().min(2, "Type at least 2 characters").max(80, "Search is limited to 80 characters");

export type SearchPlacesResult =
  | { ok: true; places: PlaceOption[] }
  | { ok: false; reason: "reconnect" | "unavailable" | "rate_limited" | "not_configured" };

const limiter = createRateLimiter(60, 60_000);
/** Place data is public: cached by query only (5 min). */
const cache = createTtlCache<PlaceOption[]>(5 * 60_000, 200);
/** Which token kind worked last for a user (per instance): avoids a failing first call every time. */
const lastWorked = new Map<string, TokenKind>();

async function pageTokenFor(userId: string, accountId?: string): Promise<string | null> {
  const db = createAdminClient();
  let q = db.from("social_accounts").select("id").eq("user_id", userId).eq("platform", "facebook").eq("status", "active").order("created_at").limit(1);
  if (accountId) q = q.eq("id", accountId);
  const { data: acc } = await q.maybeSingle();
  if (!acc) return null;
  const { data: sec } = await db.from("social_account_secrets").select("access_token_enc").eq("social_account_id", acc.id).eq("user_id", userId).maybeSingle();
  if (!sec) return null;
  try {
    return decryptSecret(sec.access_token_enc, `social-account:${acc.id}`);
  } catch {
    return null;
  }
}

/** Search Facebook location pages for `rawQuery`. Never throws and never returns or logs a token. */
export async function searchPlaces(userId: string, rawQuery: string, opts: { accountId?: string } = {}): Promise<SearchPlacesResult> {
  const q = placeQuerySchema.safeParse(rawQuery);
  if (!q.success) return { ok: true, places: [] };
  const query = q.data;
  if (!limiter.allow(userId)) return { ok: false, reason: "rate_limited" };
  const cached = cache.get(query.toLowerCase());
  if (cached) return { ok: true, places: cached };

  let client: ReturnType<typeof getGraphClient>["client"];
  try {
    client = getGraphClient().client;
  } catch {
    return { ok: false, reason: "not_configured" };
  }
  try {
    const [pageToken, userToken] = await Promise.all([pageTokenFor(userId, opts.accountId), loadMetaUserToken(userId)]);
    const candidates: TokenCandidate[] = [];
    if (pageToken) candidates.push({ kind: "page", token: pageToken });
    if (userToken) candidates.push({ kind: "user", token: userToken });
    const r = await searchPlacesWithFallback({ candidates, query, preferred: lastWorked.get(userId), search: client.searchPlaces });
    if (r.state === "reconnect") return { ok: false, reason: "reconnect" };
    if (r.state === "unavailable") return { ok: false, reason: "unavailable" };
    lastWorked.set(userId, r.used);
    const places: PlaceOption[] = r.places.map((p) => ({ id: p.id, name: p.name, city: p.city, country: p.country, street: p.street }));
    cache.set(query.toLowerCase(), places);
    return { ok: true, places };
  } catch (e) {
    log.error("[places] search failed:", e instanceof Error ? `${e.name}: ${e.message}` : "unknown");
    return { ok: false, reason: "unavailable" };
  }
}
