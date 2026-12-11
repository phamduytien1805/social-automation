import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { parseServerEnv } from "@/lib/env";
import { resultsBodySchema, dispatchIdSchema } from "@/lib/validation/internal";
import { buildDialogUrl, createGraphClient, GraphError, isInvalidTokenError } from "@/services/meta/graph";
import { encodeStateCookie, newState, verifyState } from "@/services/meta/oauth-state";
import { createN8nClient, N8nApiError } from "@/services/n8n/n8n-client";
import { parseBearer } from "@/services/publishing/auth-header";
import { normalizeError } from "@/services/publishing/error";

const cfg = { appId: "123", appSecret: "sec", version: "v25.0" };

describe("oauth state (CSRF)", () => {
  it("accepts only the matching user + state", () => {
    const s = newState();
    const cookie = encodeStateCookie("user-1", s);
    expect(verifyState(cookie, "user-1", s)).toBe(true);
    expect(verifyState(cookie, "user-2", s)).toBe(false);
    expect(verifyState(cookie, "user-1", newState())).toBe(false);
    expect(verifyState(undefined, "user-1", s)).toBe(false);
    expect(verifyState(cookie, "user-1", null)).toBe(false);
  });
  it("generates unique states", () => expect(newState()).not.toBe(newState()));
});

describe("dialog url", () => {
  it("uses config_id when set, scope otherwise", () => {
    const a = new URL(buildDialogUrl({ ...cfg, connectConfigId: "999" }, { redirectUri: "https://x.test/cb", state: "st" }));
    expect(a.pathname).toBe("/v25.0/dialog/oauth");
    expect(a.searchParams.get("config_id")).toBe("999");
    expect(a.searchParams.get("scope")).toBeNull();
    expect(a.searchParams.get("response_type")).toBe("code");
    expect(a.searchParams.get("state")).toBe("st");
    const b = new URL(buildDialogUrl(cfg, { redirectUri: "https://x.test/cb", state: "st" }));
    expect(b.searchParams.get("scope")).toContain("pages_manage_posts");
    expect(b.searchParams.get("config_id")).toBeNull();
  });
});

describe("callback secret auth header", () => {
  it("parses only well-formed bearer tokens", () => {
    expect(parseBearer("Bearer abcdefghijklmnop1234")).toBe("abcdefghijklmnop1234");
    expect(parseBearer("bearer abcdefghijklmnop1234")).toBeNull();
    expect(parseBearer("Bearer short")).toBeNull();
    expect(parseBearer("Basic abcdefghijklmnop1234")).toBeNull();
    expect(parseBearer("Bearer abc def ghijklmnopqrst")).toBeNull();
    expect(parseBearer(null)).toBeNull();
  });
});

describe("internal schemas", () => {
  it("validates results bodies", () => {
    const id = randomUUID();
    expect(resultsBodySchema.safeParse({ results: [{ target_id: id, status: "published", platform_post_id: "1_2", permalink: "https://www.facebook.com/1_2" }] }).success).toBe(true);
    expect(resultsBodySchema.safeParse({ results: [{ target_id: id, status: "failed", error: { message: "x", code: 190 } }] }).success).toBe(true);
    expect(resultsBodySchema.safeParse({ results: [] }).success).toBe(false);
    expect(resultsBodySchema.safeParse({ results: [{ target_id: "nope", status: "published" }] }).success).toBe(false);
    expect(resultsBodySchema.safeParse({ results: [{ target_id: id, status: "weird" }] }).success).toBe(false);
  });
  it("validates dispatch ids", () => {
    expect(dispatchIdSchema.safeParse(randomUUID()).success).toBe(true);
    expect(dispatchIdSchema.safeParse("1; drop table").success).toBe(false);
  });
});

describe("graph error mapping", () => {
  it("flags OAuth code 190 as invalid token", () => {
    expect(isInvalidTokenError(190)).toBe(true);
    expect(isInvalidTokenError(100)).toBe(false);
    expect(normalizeError({ message: "Error validating access token", code: 190 })?.invalidToken).toBe(true);
    expect(normalizeError({ message: "bad", code: "190" })?.invalidToken).toBe(true);
    expect(normalizeError('{"error":{"message":"expired","type":"OAuthException","code":190}}')?.invalidToken).toBe(true);
    expect(normalizeError({ message: "Duplicate status", code: 506 })?.invalidToken).toBe(false);
    expect(normalizeError("timeout")?.invalidToken).toBe(false);
    expect(normalizeError(null)).toBeNull();
  });
});

describe("graph client (mocked fetch)", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  it("exchanges code, long-lived token, and lists pages with paging", async () => {
    const urls: string[] = [];
    const fetchMock = (async (u: string) => {
      urls.push(u);
      const url = new URL(u);
      if (url.pathname.endsWith("/oauth/access_token")) {
        return json({ access_token: url.searchParams.get("grant_type") === "fb_exchange_token" ? "LONG" : "SHORT" });
      }
      if (url.pathname.endsWith("/me/accounts")) {
        return url.searchParams.has("after")
          ? json({ data: [{ id: "2", name: "P2", access_token: "t2" }] })
          : json({ data: [{ id: "1", name: "P1", access_token: "t1", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig1" } }], paging: { next: u + "&after=x" } });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;
    const g = createGraphClient({ ...cfg, fetch: fetchMock });
    expect(await g.exchangeCode("c", "https://x.test/cb")).toBe("SHORT");
    expect(await g.exchangeLongLived("SHORT")).toBe("LONG");
    const pages = await g.listPages("LONG");
    expect(pages.map((p) => p.id)).toEqual(["1", "2"]);
    expect(pages[0].instagram_business_account?.id).toBe("ig1");
    expect(urls.some((u) => u.includes("fields=id%2Cname%2Caccess_token%2Ctasks%2Cinstagram_business_account"))).toBe(true);
  });
  it("maps Graph errors without leaking tokens", async () => {
    const g = createGraphClient({ ...cfg, fetch: (async () => json({ error: { message: "Invalid OAuth access token", code: 190 } }, 400)) as unknown as typeof fetch });
    const err = await g.listPages("SECRET-TOKEN").catch((e) => e);
    expect(err).toBeInstanceOf(GraphError);
    expect(err.code).toBe(190);
    expect(String(err.message)).not.toContain("SECRET-TOKEN");
  });
});

describe("n8n client (mocked fetch)", () => {
  it("sends basic auth + api key, creates and deletes credentials", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchMock = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (init.method === "POST") return new Response(JSON.stringify({ id: "42", name: "n", type: "httpHeaderAuth", createdAt: "x" }), { status: 200 });
      return new Response("{}", { status: init.method === "DELETE" ? 404 : 200 });
    }) as unknown as typeof fetch;
    const c = createN8nClient({ baseUrl: "https://n8n.test/", apiKey: "KEY", basicAuth: { user: "u", password: "p" }, fetch: fetchMock });
    const cred = await c.createHeaderAuthCredential("n", "Authorization", "Bearer s3cret");
    expect(cred.id).toBe("42");
    const h = calls[0].init.headers as Record<string, string>;
    expect(calls[0].url).toBe("https://n8n.test/api/v1/credentials");
    expect(h["X-N8N-API-KEY"]).toBe("KEY");
    expect(h.Authorization).toBe(`Basic ${Buffer.from("u:p").toString("base64")}`);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ name: "n", type: "httpHeaderAuth", data: { name: "Authorization", value: "Bearer s3cret" } });
    await expect(c.deleteCredential("42")).resolves.toBeUndefined(); // 404 = already gone
  });
  it("errors do not include secrets", async () => {
    const c = createN8nClient({ baseUrl: "https://n8n.test", apiKey: "KEY", fetch: (async () => new Response('{"message":"nope"}', { status: 401 })) as unknown as typeof fetch });
    const err = await c.createHeaderAuthCredential("n", "Authorization", "Bearer s3cret").catch((e) => e);
    expect(err).toBeInstanceOf(N8nApiError);
    expect(err.status).toBe(401);
    expect(err.message).not.toContain("s3cret");
    expect(err.message).not.toContain("KEY");
  });
});

describe("env additions", () => {
  const base = { SUPABASE_SERVICE_ROLE_KEY: "s", TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"), APP_BASE_URL: "http://127.0.0.1:3001" };
  it("defaults the Graph version and treats the new vars as optional", () => {
    const e = parseServerEnv(base);
    expect(e.META_GRAPH_VERSION).toBe("v25.0");
    expect(e.N8N_BASIC_AUTH_USER).toBeUndefined();
    expect(parseServerEnv({ ...base, META_GRAPH_VERSION: "v26.0", META_CONNECT_CONFIG_ID: "1" }).META_GRAPH_VERSION).toBe("v26.0");
    expect(() => parseServerEnv({ ...base, META_GRAPH_VERSION: "26" })).toThrow();
  });
});
