import { describe, expect, it } from "vitest";
import { threadsLength, validateCaption } from "@/lib/validation/caption";
import { isCronAuthorized } from "@/services/publishing/cron-auth";
import { normalizeError } from "@/services/publishing/error";
import { hashWorkflow, renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "@/services/n8n/template";
import { signRequest, verifySignedRequest } from "@/services/threads/signed-request";
import { buildThreadsAuthorizeUrl, createThreadsClient } from "@/services/threads/threads";

const fb: RenderAccount = { socialAccountId: "00000000-0000-4000-8000-000000000001", platform: "facebook", platformAccountId: "101", name: "Page 1", credentialId: "c1" };
const ig: RenderAccount = { socialAccountId: "00000000-0000-4000-8000-0000000000a1", platform: "instagram", platformAccountId: "17841", name: "@ig", credentialId: "c2" };
const th: RenderAccount = { socialAccountId: "00000000-0000-4000-8000-0000000000b1", platform: "threads", platformAccountId: "99001", name: "@th", credentialId: "c3" };
const input = (accounts: RenderAccount[]) => ({ templateVersion: TEMPLATE_VERSION, appBaseUrl: "https://app.example.com", graphVersion: "v25.0", webhookPath: "abc", webhookCredId: "wh", callbackCredId: "cb", accounts });
type N = { name: string; type: string; parameters: Record<string, unknown> & { url?: string; jsonBody?: string; amount?: number; bodyParameters?: { parameters: { name: string; value: string }[] } }; credentials?: { httpHeaderAuth: { id: string } } };

describe("renderWorkflow Threads branch (template v4)", () => {
  const w = renderWorkflow(input([fb, ig, th]));
  const node = (n: string) => w.nodes.find((x) => x.name === n) as unknown as N;
  const conn = (n: string) => w.connections[n]?.main.map((o) => o.map((l) => l.node));
  const params = (n: string) => Object.fromEntries(node(n).parameters.bodyParameters!.parameters.map((p) => [p.name, p.value]));

  it("is version 4, deterministic and order independent; FB/IG nodes are unchanged by adding Threads", () => {
    expect(TEMPLATE_VERSION).toBe(4);
    expect(hashWorkflow(renderWorkflow(input([th, ig, fb])))).toBe(hashWorkflow(w));
    expect(hashWorkflow(w)).not.toBe(hashWorkflow(renderWorkflow(input([fb, ig]))));
    const without = renderWorkflow(input([fb, ig]));
    const strip = (x: typeof w) => x.nodes.filter((n) => !n.name.startsWith("TH ") && n.type !== "n8n-nodes-base.switch" && !n.name.startsWith("Report ")).map((n) => JSON.stringify(n)).sort();
    expect(strip(w)).toEqual(expect.arrayContaining(strip(without)));
  });

  it("TEXT / IMAGE / VIDEO containers behind IFs, all feeding one container-ok check", () => {
    expect(conn("TH is text 99001")).toEqual([["TH container text 99001"], ["TH is single 99001"]]);
    expect(conn("TH is video 99001")).toEqual([["TH container video 99001"], ["TH container image 99001"]]);
    expect(params("TH container text 99001")).toEqual({ media_type: "TEXT", text: "={{ $json.caption }}" });
    expect(params("TH container image 99001")).toEqual({ media_type: "IMAGE", image_url: "={{ $json.media[0].url }}", text: "={{ $json.caption }}" });
    expect(params("TH container video 99001")).toEqual({ media_type: "VIDEO", video_url: "={{ $json.media[0].url }}", text: "={{ $json.caption }}" });
    expect(node("TH container text 99001").parameters.url).toBe("https://graph.threads.com/v1.0/99001/threads");
    for (const c of ["text", "image", "video", "carousel"]) expect(conn(`TH container ${c} 99001`)).toEqual([["TH container ok 99001"]]);
  });

  it("waits 30 s, checks status, publishes on FINISHED, keeps polling IN_PROGRESS for ~290 s, fails otherwise", () => {
    expect(node("TH wait 99001").parameters.amount).toBe(30);
    expect(conn("TH container ok 99001")).toEqual([["TH started 99001"], ["TH report failed 99001"]]);
    expect(conn("TH started 99001")).toEqual([["TH wait 99001"]]);
    expect(node("TH status 99001").parameters.url).toContain("?fields=status,error_message");
    expect(conn("TH finished 99001")).toEqual([["TH publish 99001"], ["TH processing 99001"]]);
    expect(JSON.stringify(node("TH processing 99001").parameters)).toContain("< 290000");
    expect(conn("TH processing 99001")).toEqual([["TH wait more 99001"], ["TH report failed 99001"]]);
    expect(conn("TH wait more 99001")).toEqual([["TH status 99001"]]);
    expect(params("TH publish 99001")).toEqual({ creation_id: "={{ $('TH container ok 99001').item.json.id }}" });
    expect(node("TH publish 99001").parameters.url).toBe("https://graph.threads.com/v1.0/99001/threads_publish");
    expect(conn("TH published 99001")).toEqual([["TH permalink 99001"], ["TH report failed 99001"]]);
    expect(node("TH permalink 99001").parameters.url).toContain("?fields=permalink");
  });

  it("uses its own Bearer credential, routes via the Switch and reports the container id on all paths", () => {
    for (const n of ["TH container text 99001", "TH status 99001", "TH publish 99001", "TH permalink 99001"]) expect(node(n).credentials?.httpHeaderAuth.id).toBe("c3");
    expect(conn("Route by account")).toContainEqual(["TH is text 99001"]);
    expect(node("TH report ok 99001").parameters.jsonBody).toContain("platform_container_id");
    expect(node("TH report failed 99001").parameters.jsonBody).toContain("platform_container_id");
    expect(node("TH report failed 99001").parameters.jsonBody).toContain("error_message");
    // every connection target exists
    const names = new Set(w.nodes.map((n) => n.name));
    for (const [from, c] of Object.entries(w.connections)) {
      expect(names.has(from)).toBe(true);
      for (const o of c.main) for (const l of o) expect(names.has(l.node)).toBe(true);
    }
  });
});

describe("Threads caption rules", () => {
  it("limits Threads to 500 characters; image optional", () => {
    expect(validateCaption({ caption: "a".repeat(500), hasImage: false, platforms: ["threads"] })).toEqual([]);
    expect(validateCaption({ caption: "a".repeat(501), hasImage: false, platforms: ["threads"] })[0]).toMatch(/limited to 500/);
    expect(validateCaption({ caption: "a".repeat(501), hasImage: false, platforms: ["facebook"] })).toEqual([]);
  });
  it("counts emoji by UTF-8 bytes", () => {
    expect(threadsLength("ab")).toBe(2);
    expect(threadsLength("a😀")).toBe(5);
  });
});

describe("error mapping", () => {
  it("190 / OAuthException -> invalid token", () => {
    expect(normalizeError({ message: "Error validating access token: Session has expired", type: "OAuthException", code: 190 }, "threads")?.invalidToken).toBe(true);
    expect(normalizeError({ message: "The access token is invalid", type: "OAuthException" }, "threads")?.invalidToken).toBe(true);
    expect(normalizeError({ message: "plain", code: 100 }, "threads")?.invalidToken).toBe(false);
  });
  it("Threads rate limit gets a clear message, other platforms keep the Meta text", () => {
    expect(normalizeError({ message: "x", code: 613 }, "threads")?.message).toMatch(/Threads publishing limit reached/);
    expect(normalizeError({ message: "x", code: 613 }, "facebook")?.message).toMatch(/Meta rate limit/);
  });
});

describe("signed_request", () => {
  it("accepts a valid signature and rejects tampering / wrong secret / garbage", () => {
    const s = signRequest({ user_id: "12345678901234567" }, "secret");
    expect(verifySignedRequest(s, "secret")).toEqual({ user_id: "12345678901234567" });
    expect(verifySignedRequest(s, "other")).toBeNull();
    const [sig, p] = s.split(".");
    const forged = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" })).toString("base64url");
    expect(verifySignedRequest(`${sig}.${forged}`, "secret")).toBeNull();
    expect(p).toBeTruthy();
    for (const bad of ["", "abc", "a.b.c", null, undefined]) expect(verifySignedRequest(bad, "secret")).toBeNull();
    expect(verifySignedRequest(signRequest({ user_id: "1", algorithm: "HMAC-SHA1" }, "secret"), "secret")).toBeNull();
    expect(verifySignedRequest(signRequest({ user_id: "abc" }, "secret"), "secret")).toBeNull();
  });
});

describe("cron auth", () => {
  const req = (h?: string) => new Request("https://x.test", { headers: h ? { authorization: h } : {} });
  it("accepts INTERNAL_API_SECRET or CRON_SECRET only", () => {
    const secrets = ["internal-secret-0123456", "cron-secret-0123456789"];
    expect(isCronAuthorized(req("Bearer internal-secret-0123456"), secrets)).toBe(true);
    expect(isCronAuthorized(req("Bearer cron-secret-0123456789"), secrets)).toBe(true);
    expect(isCronAuthorized(req("Bearer wrong-secret-0123456789"), secrets)).toBe(false);
    expect(isCronAuthorized(req(), secrets)).toBe(false);
    expect(isCronAuthorized(req("Bearer anything-0123456789012"), [undefined, undefined])).toBe(false);
  });
});

describe("Threads client", () => {
  const mk = (handler: (url: string, init?: RequestInit) => Response) => createThreadsClient({ appId: "app1", appSecret: "sec1", fetch: (async (u: string, i?: RequestInit) => handler(String(u), i)) as unknown as typeof fetch });
  it("authorize URL has scopes, state and response_type", () => {
    const u = new URL(buildThreadsAuthorizeUrl({ appId: "app1" }, { redirectUri: "https://a/cb", state: "st" }));
    expect(u.origin + u.pathname).toBe("https://threads.com/oauth/authorize");
    expect(u.searchParams.get("scope")).toBe("threads_basic,threads_content_publish");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("state")).toBe("st");
  });
  it("code exchange keeps a big numeric user_id exact; long-lived and refresh use the documented grants", async () => {
    const seen: { url: string; body?: string }[] = [];
    const c = mk((url, init) => {
      seen.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url.endsWith("/oauth/access_token")) return new Response('{"access_token":"SHORT","user_id":17841400000000001}');
      return new Response('{"access_token":"LONG","token_type":"bearer","expires_in":5183944}');
    });
    expect(await c.exchangeCode("code1", "https://a/cb")).toEqual({ token: "SHORT", userId: "17841400000000001" });
    expect(seen[0].body).toContain("grant_type=authorization_code");
    expect(await c.exchangeLongLived("SHORT")).toEqual({ token: "LONG", expiresIn: 5183944 });
    expect(seen[1].url).toContain("grant_type=th_exchange_token");
    expect(seen[1].url).toContain("client_secret=sec1");
    expect((await c.refreshToken("LONG")).token).toBe("LONG");
    expect(seen[2].url).toContain("/refresh_access_token?grant_type=th_refresh_token");
  });
  it("profile uses a Bearer header; errors carry Meta's message and code without secrets", async () => {
    let auth = "";
    const ok = mk((_u, i) => ((auth = String((i?.headers as Record<string, string>).Authorization)), new Response('{"id":"7","username":"bob","threads_profile_picture_url":"https://p"}')));
    expect(await ok.getProfile("TOK")).toEqual({ id: "7", username: "bob", pictureUrl: "https://p" });
    expect(auth).toBe("Bearer TOK");
    const bad = mk(() => new Response('{"error":{"message":"Session has expired","type":"OAuthException","code":190}}', { status: 400 }));
    await expect(bad.refreshToken("TOK")).rejects.toMatchObject({ code: 190, status: 400, message: "Session has expired" });
  });
});
