import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { admin, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, ANON_KEY, type TestUser } from "../rls/helpers";
import { startFakeN8n, type FakeN8n } from "../helpers/fake-n8n";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED: local Supabase is not reachable.\n");

const KEY = randomBytes(32).toString("base64");
const APP_SECRET = "threads-app-secret-test";
let currentUserId = "";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUserId ? { id: currentUserId } : null } }) } }),
}));

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: KEY,
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "https://app.example.test",
  N8N_API_KEY: "fake-key",
  N8N_RETIRED_CREDENTIAL_GRACE_SECONDS: "0", // these tests expect replaced credentials to disappear at once
  THREADS_APP_ID: "th-app",
  THREADS_APP_SECRET: APP_SECRET,
  INTERNAL_API_SECRET: "internal-secret-0123456789",
  CRON_SECRET: "cron-secret-0123456789abc",
});

const DAY = 24 * 3600 * 1000;

describe.skipIf(!up)("Phase 4b integration (Threads)", () => {
  const svc = admin();
  let U: TestUser;
  let fake: FakeN8n;
  let accounts: typeof import("@/services/social/accounts");
  let crypto: typeof import("@/lib/security/crypto");
  let refresh: typeof import("@/services/threads/refresh");
  let box: import("@/lib/security/secret-box").SecretBox;
  const realFetch = globalThis.fetch;
  const threadsCalls: string[] = [];
  let refreshFails = false;

  beforeAll(async () => {
    fake = await startFakeN8n();
    process.env.N8N_BASE_URL = fake.url;
    crypto = await import("@/lib/security/crypto");
    accounts = await import("@/services/social/accounts");
    refresh = await import("@/services/threads/refresh");
    const sb = await import("@/lib/security/secret-box");
    box = sb.createSecretBox({ currentVersion: 1, keys: { 1: Buffer.from(KEY, "base64") } });
    U = await createTestUser("p4bu");
    currentUserId = U.id;
    // Mock only the Threads API; everything else (Supabase, fake n8n) is real.
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://graph.threads.com")) return realFetch(input, init);
      threadsCalls.push(url.replace(/access_token=[^&]+/, "access_token=X"));
      if (url.endsWith("/oauth/access_token")) return new Response('{"access_token":"SHORT","user_id":17841400000000555}');
      if (url.includes("/access_token?")) return new Response('{"access_token":"LONG-1","token_type":"bearer","expires_in":5183944}');
      if (url.includes("/refresh_access_token")) return refreshFails ? new Response('{"error":{"message":"Session has expired","code":190}}', { status: 400 }) : new Response('{"access_token":"REFRESHED","token_type":"bearer","expires_in":5183944}');
      if (url.includes("/me?")) return new Response('{"id":"17841400000000555","username":"zz_tester","threads_profile_picture_url":"https://p/x.jpg"}');
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
  });
  afterAll(async () => {
    globalThis.fetch = realFetch;
    await fake?.close();
    if (U) await deleteTestUser(U.id);
  });

  const secretOf = async (accountId: string) => {
    const { data } = await svc.from("social_account_secrets").select("access_token_enc").eq("social_account_id", accountId).single();
    return { enc: data!.access_token_enc, plain: crypto.decryptSecret(data!.access_token_enc, `social-account:${accountId}`) };
  };
  const threadsAcc = async () => (await svc.from("social_accounts").select("*").eq("user_id", U.id).eq("platform", "threads").single()).data!;

  it("connect route sets a CSRF state cookie bound to the user and redirects to Threads", async () => {
    const { POST } = await import("@/app/api/social/threads/connect/route");
    const res = await POST();
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://threads.com/oauth/authorize");
    expect(loc.searchParams.get("redirect_uri")).toBe("https://app.example.test/api/social/threads/callback");
    const cookie = res.cookies.get("threads_connect_state")!;
    expect(cookie.value).toBe(`${U.id}.${loc.searchParams.get("state")}`);
    expect(cookie.httpOnly).toBe(true);
  });

  it("callback with a mismatching state is rejected before any Threads call", async () => {
    const { GET } = await import("@/app/api/social/threads/callback/route");
    const before = threadsCalls.length;
    const req = new NextRequest("http://x.test/api/social/threads/callback?code=c&state=evil", { headers: { cookie: `threads_connect_state=${U.id}.good` } });
    const res = await GET(req);
    expect(decodeURIComponent(res.headers.get("location")!)).toMatch(/expired or invalid/);
    const other = new NextRequest("http://x.test/cb?code=c&state=good", { headers: { cookie: "threads_connect_state=someone-else.good" } });
    expect(decodeURIComponent((await GET(other)).headers.get("location")!)).toMatch(/expired or invalid/);
    expect(threadsCalls.length).toBe(before);
    expect((await svc.from("social_accounts").select("id").eq("user_id", U.id).eq("platform", "threads")).data).toHaveLength(0);
  });

  it("callback exchanges code -> long-lived token -> /me and saves the account + encrypted secret, then reconciles", async () => {
    const { GET } = await import("@/app/api/social/threads/callback/route");
    const req = new NextRequest("http://x.test/cb?code=thecode&state=good", { headers: { cookie: `threads_connect_state=${U.id}.good` } });
    const res = await GET(req);
    expect(decodeURIComponent(res.headers.get("location")!)).toMatch(/notice=Connected @zz_tester/);
    const a = await threadsAcc();
    expect(a).toMatchObject({ platform_account_id: "17841400000000555", display_name: "@zz_tester", status: "active" });
    const days = (Date.parse(a.token_expires_at!) - Date.now()) / DAY;
    expect(days).toBeGreaterThan(59);
    expect(days).toBeLessThan(61);
    const s = await secretOf(a.id);
    expect(s.plain).toBe("LONG-1");
    expect(s.enc).not.toContain("LONG-1");
    // reconcile ran against the fake n8n: a Threads credential + workflow with the Threads branch
    expect(fake.log.some((l) => l.startsWith("POST /api/v1/workflows"))).toBe(true);
    const wf = [...fake.workflows.values()][0];
    expect((wf.nodes as { name: string }[]).some((n) => n.name === "TH publish 17841400000000555")).toBe(true);
    expect([...fake.credentials.values()].some((c) => c.name.endsWith("-th-17841400000000555"))).toBe(true);
    expect(JSON.stringify([...fake.credentials.values()])).toContain("Bearer LONG-1");
  });

  it("refresh job picks only eligible tokens (<7 days left, >=24 h old) and rotates the credential", async () => {
    const a = await threadsAcc();
    const run = () => refresh.refreshThreadsTokensWith({ db: svc, box, client: { refreshToken: (t) => createClientRefresh(t) }, reconcile: async (u) => (await import("@/services/n8n/reconcile")).reconcileWorkflow(u) });
    const createClientRefresh = async (t: string) => {
      const { createThreadsClient } = await import("@/services/threads/threads");
      return createThreadsClient({ appId: "a", appSecret: "s" }).refreshToken(t);
    };
    const set = (expiresInDays: number, issuedAgoHours: number) =>
      svc.from("social_accounts").update({ token_expires_at: new Date(Date.now() + expiresInDays * DAY).toISOString(), metadata: { token_issued_at: new Date(Date.now() - issuedAgoHours * 3600_000).toISOString() } }).eq("id", a.id);

    await set(30, 100); // far from expiry
    expect((await run()).checked).toBe(0);
    await set(3, 2); // expiring but token is only 2 h old
    let r = await run();
    expect(r).toMatchObject({ checked: 1, refreshed: 0, skipped: 1 });
    expect((await secretOf(a.id)).plain).toBe("LONG-1");

    await set(3, 48); // eligible
    const credBefore = [...fake.credentials.values()].filter((c) => c.name.endsWith("-th-17841400000000555")).map((c) => c.id);
    r = await run();
    expect(r).toMatchObject({ checked: 1, refreshed: 1, reconciledUsers: 1 });
    expect((await secretOf(a.id)).plain).toBe("REFRESHED");
    const after = await threadsAcc();
    expect((Date.parse(after.token_expires_at!) - Date.now()) / DAY).toBeGreaterThan(59);
    const credNow = [...fake.credentials.values()].filter((c) => c.name.endsWith("-th-17841400000000555"));
    expect(credNow).toHaveLength(1);
    expect(credBefore.includes(credNow[0].id)).toBe(false);
    expect(credNow[0].data.value).toBe("Bearer REFRESHED");
  });

  it("a refresh Threads rejects marks the account needs_reconnect with a message and removes the credential; expired tokens too", async () => {
    const a = await threadsAcc();
    const run = () => refresh.refreshThreadsTokensWith({
      db: svc, box,
      client: { refreshToken: async (t) => (await import("@/services/threads/threads")).createThreadsClient({ appId: "a", appSecret: "s" }).refreshToken(t) },
      reconcile: async (u) => (await import("@/services/n8n/reconcile")).reconcileWorkflow(u),
    });
    refreshFails = true;
    await svc.from("social_accounts").update({ token_expires_at: new Date(Date.now() + 2 * DAY).toISOString(), metadata: { token_issued_at: new Date(Date.now() - 3 * DAY).toISOString() } }).eq("id", a.id);
    const r = await run();
    expect(r.needsReconnect).toBe(1);
    const x = await threadsAcc();
    expect(x.status).toBe("needs_reconnect");
    expect((x.metadata as { status_message: string }).status_message).toMatch(/Reconnect/);
    expect([...fake.credentials.values()].some((c) => c.name.endsWith("-th-17841400000000555"))).toBe(false);
    // reconnect restores it
    await accounts.connectThreadsAccount(U.id, { threadsUserId: "17841400000000555", username: "zz_tester", pictureUrl: null, token: "LONG-2", expiresInSeconds: 5184000 });
    expect((await threadsAcc()).status).toBe("active");
    // expired -> needs_reconnect without calling Threads
    refreshFails = false;
    const before = threadsCalls.length;
    await svc.from("social_accounts").update({ token_expires_at: new Date(Date.now() - DAY).toISOString() }).eq("id", a.id);
    expect((await run()).needsReconnect).toBe(1);
    expect(threadsCalls.length).toBe(before);
    await accounts.connectThreadsAccount(U.id, { threadsUserId: "17841400000000555", username: "zz_tester", pictureUrl: null, token: "LONG-3", expiresInSeconds: 5184000 });
  });

  it("cron endpoint requires INTERNAL_API_SECRET or CRON_SECRET (GET and POST)", async () => {
    const { GET, POST } = await import("@/app/api/internal/cron/refresh-tokens/route");
    const mk = (m: string, h?: string) => new Request("http://x.test/api/internal/cron/refresh-tokens", { method: m, headers: h ? { authorization: h } : {} });
    expect((await GET(mk("GET"))).status).toBe(401);
    expect((await POST(mk("POST", "Bearer wrong-secret-0123456789"))).status).toBe(401);
    const ok1 = await GET(mk("GET", "Bearer cron-secret-0123456789abc"));
    expect(ok1.status).toBe(200);
    expect(await ok1.json()).toMatchObject({ ok: true, refreshed: 0 });
    expect((await POST(mk("POST", "Bearer internal-secret-0123456789"))).status).toBe(200);
  });

  it("uninstall / delete callbacks: invalid signature -> 400 and nothing changes; valid -> disconnected, token dropped, branch removed", async () => {
    const { signRequest } = await import("@/services/threads/signed-request");
    const uninstall = await import("@/app/api/social/threads/uninstall/route");
    const del = await import("@/app/api/social/threads/delete/route");
    const post = (route: { POST: (r: Request) => Promise<Response> }, signed: string) => {
      const fd = new URLSearchParams({ signed_request: signed });
      return route.POST(new Request("http://x.test/cb", { method: "POST", body: fd, headers: { "content-type": "application/x-www-form-urlencoded" } }));
    };
    const a = await threadsAcc();
    expect((await post(uninstall, signRequest({ user_id: a.platform_account_id }, "wrong-secret"))).status).toBe(400);
    expect((await post(del, "garbage")).status).toBe(400);
    expect((await threadsAcc()).status).toBe("active");

    expect((await post(uninstall, signRequest({ user_id: a.platform_account_id }, APP_SECRET))).status).toBe(200);
    const d = await threadsAcc();
    expect(d.status).toBe("disconnected");
    expect((await svc.from("social_account_secrets").select("social_account_id").eq("social_account_id", a.id)).data).toHaveLength(0);
    expect([...fake.credentials.values()].some((c) => c.name.endsWith("-th-17841400000000555"))).toBe(false);

    const res = await post(del, signRequest({ user_id: a.platform_account_id }, APP_SECRET));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; confirmation_code: string };
    expect(body.confirmation_code).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.url).toContain("https://app.example.test/api/social/threads/delete");
    expect((await threadsAcc()).display_name).toMatch(/deleted/);
  });
});
