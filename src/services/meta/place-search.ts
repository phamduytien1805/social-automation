/**
 * Place search with token fallback (pure: tokens and the Graph search call are injected, so it is unit-testable).
 *
 * `GET /pages/search` needs a USER access token (Meta docs, checked 2026-12-12). We first try the selected Facebook
 * Page's Page token (it may work), and when Meta rejects it for permission/OAuth reasons we fall back to the stored
 * long-lived Facebook USER token. The kind that worked is remembered per user (`mode`) so the next call does not start
 * with a request that is known to fail.
 *
 *   ok          places found (possibly an empty list)
 *   reconnect   no usable token (none stored / expired / Meta rejected all): "Reconnect Facebook to enable location search"
 *   unavailable Meta or the network failed in a way another token would not fix (rate limit, 5xx, offline)
 */
import { GraphError, type PlaceResult } from "./graph";

export type TokenKind = "page" | "user";
export interface TokenCandidate {
  kind: TokenKind;
  token: string;
}
export type PlaceSearchOutcome =
  | { state: "ok"; places: PlaceResult[]; used: TokenKind }
  | { state: "reconnect" }
  | { state: "unavailable" };

/** True when Meta refused THIS token (invalid/expired, missing permission or capability), so another token may work. */
export function isTokenRejection(e: unknown): boolean {
  if (!(e instanceof GraphError)) return false;
  const c = e.code;
  // 190 invalid/expired token, 10 and 200-299 permission errors, 100 "invalid parameter" (Meta uses it for missing capabilities).
  if (c === 190 || c === 10 || c === 100 || (c !== undefined && c >= 200 && c <= 299)) return true;
  if (c === 3 || c === undefined) return e.status === 401 || e.status === 403 || /permission|capabilit|Page Public (Metadata|Content) Access|not authorized|OAuth|access token/i.test(e.message);
  return false;
}

/** Order the candidates: the kind that worked last time first, otherwise Page token first. */
export function orderCandidates(candidates: TokenCandidate[], preferred: TokenKind | undefined): TokenCandidate[] {
  const first: TokenKind = preferred ?? "page";
  return [...candidates].sort((a, b) => (a.kind === first ? -1 : 0) - (b.kind === first ? -1 : 0));
}

export async function searchPlacesWithFallback(args: {
  candidates: TokenCandidate[];
  query: string;
  preferred?: TokenKind;
  search: (token: string, query: string) => Promise<PlaceResult[]>;
}): Promise<PlaceSearchOutcome> {
  const ordered = orderCandidates(args.candidates, args.preferred);
  for (const c of ordered) {
    try {
      return { state: "ok", places: await args.search(c.token, args.query), used: c.kind };
    } catch (e) {
      if (isTokenRejection(e)) continue;
      return { state: "unavailable" };
    }
  }
  return { state: "reconnect" };
}
