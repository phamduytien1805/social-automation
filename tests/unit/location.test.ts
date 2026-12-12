import { describe, expect, it, vi } from "vitest";
import { createGraphClient, GraphError, mapPlaceResults, type PlaceResult } from "@/services/meta/graph";
import { isTokenRejection, orderCandidates, searchPlacesWithFallback } from "@/services/meta/place-search";
import { locationAvailability, locationIdForTarget, moveActive, parseLocationFields, placeLabel, placeSubtitle, shortLocationName, storedLocationName } from "@/lib/location";
import { createRateLimiter, createTtlCache } from "@/lib/ttl-cache";
import { isLocationError, normalizeError } from "@/services/publishing/error";
import { renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "@/services/n8n/template";
import { locationSuffix } from "@/services/n8n/template/kit";

// Fake tokens are built at runtime so no realistic literal lives in the repo.
const fake = (tag: string) => ["fake", tag, "x".repeat(12)].join("-");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const graphErr = (code: number, message = "boom", status = 400) => json({ error: { message, code, type: "OAuthException" } }, status);

describe("mapPlaceResults", () => {
  it("keeps only results with location data, maps fields, dedupes and caps at 8", () => {
    const data = [
      { id: "1", name: "Thành phố Hồ Chí Minh", location: { city: "Ho Chi Minh City", country: "Vietnam", street: "" }, link: "x" },
      { id: "2", name: "A page without a location" },
      { id: "1", name: "Duplicate", location: { city: "X" } },
      { id: "not-numeric", name: "Bad id", location: { city: "X" } },
      ...Array.from({ length: 20 }, (_, i) => ({ id: String(100 + i), name: `Place ${i}`, location: { country: "Vietnam" } })),
    ];
    const r = mapPlaceResults({ data });
    expect(r[0]).toEqual({ id: "1", name: "Thành phố Hồ Chí Minh", city: "Ho Chi Minh City", country: "Vietnam", street: null });
    expect(r.find((p) => p.id === "2")).toBeUndefined();
    expect(r.find((p) => p.id === "not-numeric")).toBeUndefined();
    expect(r).toHaveLength(8);
    expect(mapPlaceResults(null)).toEqual([]);
    expect(mapPlaceResults({ data: "x" })).toEqual([]);
  });
});

describe("graph.searchPlaces", () => {
  it("calls /pages/search with fields and sends the token in the Authorization header, not the URL", async () => {
    const token = fake("t1");
    const f = vi.fn(async () => json({ data: [{ id: "5", name: "Hanoi", location: { city: "Hanoi", country: "Vietnam" } }] }));
    const g = createGraphClient({ appId: "1", appSecret: "s", version: "v25.0", fetch: f as unknown as typeof fetch });
    const r = await g.searchPlaces(token, "ha noi");
    expect(r).toHaveLength(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.pathname).toBe("/v25.0/pages/search");
    expect(u.searchParams.get("q")).toBe("ha noi");
    expect(u.searchParams.get("fields")).toBe("id,name,location,link");
    expect(url).not.toContain(token);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
  });
  it("throws a GraphError with the Meta code and never includes the token in the message", async () => {
    const token = fake("t2");
    const g = createGraphClient({ appId: "1", appSecret: "s", version: "v25.0", fetch: (async () => graphErr(10, "Application does not have permission")) as unknown as typeof fetch });
    const e = await g.searchPlaces(token, "abc").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GraphError);
    expect((e as GraphError).code).toBe(10);
    expect((e as GraphError).message).not.toContain(token);
  });
  it("exchangeLongLivedWithExpiry returns the expiry; exchangeLongLived keeps returning the token string", async () => {
    const f = async () => json({ access_token: "LONG", expires_in: 5183944 });
    const g = createGraphClient({ appId: "1", appSecret: "s", version: "v25.0", fetch: f as unknown as typeof fetch });
    expect(await g.exchangeLongLivedWithExpiry("S")).toEqual({ token: "LONG", expiresIn: 5183944 });
    expect(await g.exchangeLongLived("S")).toBe("LONG");
  });
});

describe("token fallback", () => {
  const places: PlaceResult[] = [{ id: "1", name: "P", city: null, country: null, street: null }];
  const page = { kind: "page" as const, token: fake("page") };
  const user = { kind: "user" as const, token: fake("user") };

  it("uses the Page token first and reports which kind worked", async () => {
    const search = vi.fn(async () => places);
    const r = await searchPlacesWithFallback({ candidates: [user, page], query: "q", search });
    expect(r).toEqual({ state: "ok", places, used: "page" });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(page.token, "q");
  });
  it("falls back to the user token when Meta rejects the Page token (permission / OAuth)", async () => {
    for (const err of [new GraphError("x", 190, 400), new GraphError("(#10) permission", 10, 403), new GraphError("(#200) denied", 200, 403), new GraphError("Page Public Metadata Access required", 100, 400)]) {
      const search = vi.fn(async (t: string) => {
        if (t === page.token) throw err;
        return places;
      });
      const r = await searchPlacesWithFallback({ candidates: [page, user], query: "q", search });
      expect(r).toEqual({ state: "ok", places, used: "user" });
    }
  });
  it("tries the remembered kind first (no failing first call)", async () => {
    const search = vi.fn(async () => places);
    await searchPlacesWithFallback({ candidates: [page, user], query: "q", preferred: "user", search });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(user.token, "q");
    expect(orderCandidates([page, user], "user").map((c) => c.kind)).toEqual(["user", "page"]);
    expect(orderCandidates([user, page], undefined).map((c) => c.kind)).toEqual(["page", "user"]);
  });
  it("asks to reconnect when every token is rejected or none exists", async () => {
    const reject = vi.fn(async () => {
      throw new GraphError("expired", 190, 401);
    });
    expect(await searchPlacesWithFallback({ candidates: [page, user], query: "q", search: reject })).toEqual({ state: "reconnect" });
    expect(reject).toHaveBeenCalledTimes(2);
    expect(await searchPlacesWithFallback({ candidates: [], query: "q", search: reject })).toEqual({ state: "reconnect" });
  });
  it("does not try another token for rate limits, outages or network errors", async () => {
    for (const err of [new GraphError("rate", 4, 400), new GraphError("down", 2, 503), new GraphError("Could not reach Facebook")]) {
      const search = vi.fn(async () => {
        throw err;
      });
      expect(await searchPlacesWithFallback({ candidates: [page, user], query: "q", search })).toEqual({ state: "unavailable" });
      expect(search).toHaveBeenCalledTimes(1);
    }
    expect(isTokenRejection(new Error("x"))).toBe(false);
  });
});

describe("rate limiter and cache", () => {
  it("allows N hits per window per key and recovers", () => {
    let t = 0;
    const l = createRateLimiter(3, 1000, () => t);
    expect([l.allow("a"), l.allow("a"), l.allow("a"), l.allow("a")]).toEqual([true, true, true, false]);
    expect(l.allow("b")).toBe(true);
    t = 1001;
    expect(l.allow("a")).toBe(true);
  });
  it("expires cache entries and evicts the oldest at capacity", () => {
    let t = 0;
    const c = createTtlCache<number>(100, 2, () => t);
    c.set("a", 1);
    c.set("b", 2);
    c.set("c", 3);
    expect(c.get("a")).toBeUndefined();
    expect(c.get("c")).toBe(3);
    t = 101;
    expect(c.get("c")).toBeUndefined();
  });
});

describe("location rules", () => {
  it("formats the chip label and stores it within 200 chars", () => {
    const p = { name: "Thành phố Hồ Chí Minh", city: "Ho Chi Minh City", country: "Vietnam" };
    expect(placeLabel(p)).toBe("Thành phố Hồ Chí Minh · Ho Chi Minh City, Vietnam");
    expect(placeSubtitle({ name: "Hanoi", city: "Hanoi", country: "Vietnam" })).toBe("Vietnam");
    expect(placeLabel({ name: "Somewhere", city: null, country: null })).toBe("Somewhere");
    expect(storedLocationName({ name: "x".repeat(300), city: null, country: null })).toHaveLength(200);
    expect(shortLocationName(placeLabel(p))).toBe("Thành phố Hồ Chí Minh");
  });
  it("parses form fields strictly (numeric id, non-empty name)", () => {
    expect(parseLocationFields("123", " Hanoi ")).toEqual({ id: "123", name: "Hanoi" });
    expect(parseLocationFields("", "Hanoi")).toBeNull();
    expect(parseLocationFields("12a", "Hanoi")).toBeNull();
    expect(parseLocationFields("123", "  ")).toBeNull();
    expect(parseLocationFields(null, null)).toBeNull();
  });
  it("dispatch payload: facebook non-video + instagram get the id, facebook video and threads never", () => {
    const img = { type: "image" };
    const vid = { type: "video" };
    expect(locationIdForTarget("facebook", [], "9")).toBe("9");
    expect(locationIdForTarget("facebook", [img], "9")).toBe("9");
    expect(locationIdForTarget("facebook", [img, img, img], "9")).toBe("9");
    expect(locationIdForTarget("facebook", [vid], "9")).toBeNull();
    expect(locationIdForTarget("instagram", [img], "9")).toBe("9");
    expect(locationIdForTarget("instagram", [vid], "9")).toBe("9");
    expect(locationIdForTarget("instagram", [img, vid], "9")).toBe("9");
    expect(locationIdForTarget("threads", [], "9")).toBeNull();
    expect(locationIdForTarget("threads", [img], "9")).toBeNull();
    expect(locationIdForTarget("facebook", [img], null)).toBeNull();
    expect(locationIdForTarget("instagram", [img], undefined)).toBeNull();
  });
  it("availability text", () => {
    expect(locationAvailability(["facebook", "instagram", "threads"], [{ type: "image" }]).text).toBe("Tagged on Facebook and Instagram · not available on Threads");
    expect(locationAvailability(["facebook"], [{ type: "video" }]).text).toBe("Not tagged on any selected account · not on Facebook videos");
    expect(locationAvailability(["facebook", "instagram"], [{ type: "video" }]).text).toBe("Tagged on Instagram · not on Facebook videos");
    expect(locationAvailability(["instagram"], []).tagged).toEqual(["instagram"]);
  });
  it("combobox keyboard movement wraps", () => {
    expect(moveActive(-1, "ArrowDown", 3)).toBe(0);
    expect(moveActive(2, "ArrowDown", 3)).toBe(0);
    expect(moveActive(0, "ArrowUp", 3)).toBe(2);
    expect(moveActive(-1, "ArrowUp", 3)).toBe(2);
    expect(moveActive(1, "Home", 3)).toBe(0);
    expect(moveActive(0, "End", 3)).toBe(2);
    expect(moveActive(0, "ArrowDown", 0)).toBe(-1);
  });
});

describe("invalid location errors", () => {
  it("maps Instagram INVALID_LOCATION_ID to a readable message", () => {
    expect(isLocationError("INSTAGRAM_PLATFORM_API__INVALID_LOCATION_ID")).toBe(true);
    const n = normalizeError({ message: "Invalid parameter", code: 100, error_user_msg: "INSTAGRAM_PLATFORM_API__INVALID_LOCATION_ID" }, "instagram");
    expect(n?.message).toMatch(/^Instagram rejected the location\. Pick another place or remove it\./);
    expect(n?.invalidToken).toBe(false);
    expect(normalizeError("INSTAGRAM_PLATFORM_API__INVALID_LOCATION_ID", "instagram")?.message).toBe("Instagram rejected the location. Pick another place or remove it.");
  });
  it("maps Facebook place errors and leaves unrelated errors alone", () => {
    expect(normalizeError({ message: "(#100) Invalid place id", code: 100 }, "facebook")?.message).toMatch(/^Facebook rejected the location\./);
    expect(normalizeError({ message: "(#100) The place parameter is not valid", code: 100 }, "facebook")?.message).toMatch(/^Facebook rejected the location\./);
    expect(normalizeError({ message: "Duplicate status message", code: 506 }, "facebook")?.message).toContain("Duplicate status message");
    expect(normalizeError({ message: "Invalid location", code: 100 }, "threads")?.message).not.toMatch(/rejected the location/);
  });
});

describe("template v6: location parameter", () => {
  const FB = "00000000-0000-4000-8000-0000000000f1";
  const IG = "00000000-0000-4000-8000-0000000000a1";
  const TH = "00000000-0000-4000-8000-0000000000b1";
  const accounts: RenderAccount[] = [
    { socialAccountId: FB, platform: "facebook", platformAccountId: "101", name: "Page", credentialId: "c1" },
    { socialAccountId: IG, platform: "instagram", platformAccountId: "17841", name: "ig", credentialId: "c2" },
    { socialAccountId: TH, platform: "threads", platformAccountId: "99001", name: "th", credentialId: "c3" },
  ];
  const w = renderWorkflow({ templateVersion: TEMPLATE_VERSION, appBaseUrl: "https://app.example.com", graphVersion: "v25.0", webhookPath: "abc", webhookCredId: "wh", callbackCredId: "cb", accounts });
  const url = (name: string) => String(w.nodes.find((n) => n.name === name)!.parameters.url);
  // Evaluate the URL expression the way n8n would, with a fake `$('Split targets').item.json`.
  const evalUrl = (name: string, locationId: string | undefined) => {
    const u = url(name);
    if (!u.startsWith("=")) return u;
    const $ = () => ({ item: { json: { location_id: locationId } } });
    return u.slice(1).replace(/\{\{([\s\S]*?)\}\}/g, (_m, e: string) => String(new Function("$", `return (${e})`)($)));
  };

  it("is version 6", () => expect(TEMPLATE_VERSION).toBe(6));

  const WITH: [string, string, string][] = [
    ["Post to Page (101)", "https://graph.facebook.com/v25.0/101/feed", "place"],
    ["Photo to 101", "https://graph.facebook.com/v25.0/101/photos", "place"],
    ["FB feed 101", "https://graph.facebook.com/v25.0/101/feed", "place"],
    ["IG container image 17841", "https://graph.facebook.com/v25.0/17841/media", "location_id"],
    ["IG container reel 17841", "https://graph.facebook.com/v25.0/17841/media", "location_id"],
    ["IG container carousel 17841", "https://graph.facebook.com/v25.0/17841/media", "location_id"],
  ];
  for (const [node, base, param] of WITH) {
    it(`${node}: adds ${param} only when the target has a location`, () => {
      expect(evalUrl(node, "123456789")).toBe(`${base}?${param}=123456789`);
      expect(evalUrl(node, undefined)).toBe(base);
      expect(evalUrl(node, "")).toBe(base);
      // never an empty parameter, in the body either
      const body = (w.nodes.find((n) => n.name === node)!.parameters.bodyParameters as { parameters: { name: string }[] }).parameters;
      expect(body.map((p) => p.name)).not.toContain(param);
    });
  }
  it("does not tag Facebook videos, unpublished multi-photo uploads, IG carousel children or any Threads/status/publish node", () => {
    const tagged = new Set(WITH.map(([n]) => n));
    for (const n of w.nodes) {
      const u = String(n.parameters.url ?? "");
      if (tagged.has(n.name)) continue;
      expect(u, n.name).not.toContain("location_id");
      expect(u, n.name).not.toContain("?place=");
    }
    expect(JSON.stringify(w.nodes.find((n) => n.name === "FB video 101")!.parameters)).not.toMatch(/place|location/);
    expect(JSON.stringify(w.nodes.find((n) => n.name === "FB photo unpublished 101")!.parameters)).not.toMatch(/place|location/);
    expect(JSON.stringify(w.nodes.find((n) => n.name === "IG child 17841")!.parameters)).not.toMatch(/place|location/);
  });
  it("encodes the id in the URL", () => {
    expect(locationSuffix({ splitName: "S", param: "place" })).toContain("encodeURIComponent");
    expect(evalUrl("Post to Page (101)", "1&x=2")).toBe("https://graph.facebook.com/v25.0/101/feed?place=1%26x%3D2");
  });
});
