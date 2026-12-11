import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { admin, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, ANON_KEY, type TestUser } from "../rls/helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED: local Supabase is not reachable (start it, then `pnpm test:integration`).\n");

const KEY = randomBytes(32).toString("base64");
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: KEY,
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "http://127.0.0.1:3001",
  N8N_BASE_URL: "https://n8n.fake.test",
  N8N_API_KEY: "fake-key",
});

const execFileAsync = promisify(execFile);
const bearer = (s: string) => ({ authorization: `Bearer ${s}` });

describe.skipIf(!up)("Phase 2 integration (local Supabase)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  const d = {} as Record<string, string>;
  let crypto: typeof import("@/lib/security/crypto");
  let jobsRoute: typeof import("@/app/api/internal/jobs/[dispatchId]/route");
  let resultsRoute: typeof import("@/app/api/internal/results/route");
  let dispatch: typeof import("@/services/publishing/dispatch");
  let accounts: typeof import("@/services/social/accounts");
  let sessions: typeof import("@/services/social/connect-sessions");

  async function seedUser(u: TestUser, tag: string) {
    const callback = randomBytes(32).toString("base64url");
    const webhook = randomBytes(32).toString("base64url");
    d[`cb${tag}`] = callback;
    const acc = await svc.from("social_accounts").insert({ user_id: u.id, platform: "facebook", platform_account_id: `pg-${tag}-${randomUUID()}`, display_name: `Page ${tag}` }).select().single();
    d[`acc${tag}`] = acc.data!.id;
    expect((await svc.from("n8n_workflows").insert({ user_id: u.id, n8n_workflow_id: "wf", webhook_path: `p-${randomUUID()}` })).error).toBeNull();
    expect((await svc.from("n8n_workflow_secrets").insert({
      user_id: u.id,
      webhook_secret_enc: crypto.encryptSecret(webhook, `webhook-secret:${u.id}`),
      callback_secret_hash: crypto.sha256Hex(callback),
      callback_secret_enc: crypto.encryptSecret(callback, `callback-secret:${u.id}`),
    })).error).toBeNull();
    d[`wh${tag}`] = webhook;
  }

  /** post with N queued targets under one dispatch (one account => only one target per post, so use N posts) */
  async function queued(u: TestUser, accId: string, n = 1) {
    const dispatchId = randomUUID();
    const targets: string[] = [];
    const posts: string[] = [];
    for (let i = 0; i < n; i++) {
      const p = await svc.from("posts").insert({ user_id: u.id, caption: `hello ${i}` }).select().single();
      const t = await svc.from("post_targets").insert({ post_id: p.data!.id, user_id: u.id, social_account_id: accId, platform: "facebook", status: "queued", due_at: new Date().toISOString(), dispatch_id: dispatchId }).select().single();
      expect(t.error).toBeNull();
      posts.push(p.data!.id);
      targets.push(t.data!.id);
    }
    await Promise.all(posts.map((id) => svc.rpc("recompute_post_status", { p_post_id: id })));
    return { dispatchId, targets, posts };
  }

  const getJob = (secret: string, dispatchId: string) =>
    jobsRoute.GET(new Request(`http://x/api/internal/jobs/${dispatchId}`, { headers: bearer(secret) }), { params: Promise.resolve({ dispatchId }) });
  const postResults = (secret: string | null, body: unknown) =>
    resultsRoute.POST(new Request("http://x/api/internal/results", { method: "POST", headers: { ...(secret ? bearer(secret) : {}), "content-type": "application/json" }, body: JSON.stringify(body) }));

  beforeAll(async () => {
    crypto = await import("@/lib/security/crypto");
    jobsRoute = await import("@/app/api/internal/jobs/[dispatchId]/route");
    resultsRoute = await import("@/app/api/internal/results/route");
    dispatch = await import("@/services/publishing/dispatch");
    accounts = await import("@/services/social/accounts");
    sessions = await import("@/services/social/connect-sessions");
    A = await createTestUser("p2a");
    B = await createTestUser("p2b");
    await seedUser(A, "A");
    await seedUser(B, "B");
  });
  afterAll(async () => {
    if (A) await deleteTestUser(A.id);
    if (B) await deleteTestUser(B.id);
  });

  it("rejects missing/unknown callback secrets", async () => {
    const q = await queued(A, d.accA);
    expect((await getJob("x".repeat(40), q.dispatchId)).status).toBe(401);
    expect((await getJob(d.cbA.slice(0, -1) + "Z", q.dispatchId)).status).toBe(401);
    expect((await postResults(null, { results: [{ target_id: q.targets[0], status: "published" }] })).status).toBe(401);
    expect((await postResults(d.cbA, { results: [] })).status).toBe(400);
    expect((await getJob(d.cbA, "not-a-uuid")).status).toBe(400);
  });

  it("claims atomically: two concurrent claims -> exactly one wins; repeat returns empty", async () => {
    const q = await queued(A, d.accA, 2);
    const [r1, r2] = await Promise.all([getJob(d.cbA, q.dispatchId), getJob(d.cbA, q.dispatchId)]);
    const b1 = await r1.json();
    const b2 = await r2.json();
    expect(b1.targets.length + b2.targets.length).toBe(2);
    expect(Math.min(b1.targets.length, b2.targets.length)).toBe(0);
    const won = (b1.targets.length ? b1 : b2).targets;
    expect(won[0]).toMatchObject({ platform: "facebook", social_account_id: d.accA, attempt_count: 1 });
    expect(won[0].platform_account_id).toBeTruthy();
    expect(won[0].caption).toMatch(/^hello/);
    const again = await (await getJob(d.cbA, q.dispatchId)).json();
    expect(again.targets).toEqual([]);
    const row = await svc.from("post_targets").select("status, attempt_count, claimed_at").eq("id", q.targets[0]).single();
    expect(row.data).toMatchObject({ status: "publishing", attempt_count: 1 });
    expect(row.data!.claimed_at).not.toBeNull();
  });

  it("tenant check: user B's secret can neither claim nor report user A's targets", async () => {
    const q = await queued(A, d.accA);
    const stolen = await (await getJob(d.cbB, q.dispatchId)).json();
    expect(stolen.targets).toEqual([]);
    expect((await svc.from("post_targets").select("status").eq("id", q.targets[0]).single()).data!.status).toBe("queued");
    await (await getJob(d.cbA, q.dispatchId)).json();
    const res = await postResults(d.cbB, { results: [{ target_id: q.targets[0], status: "published", platform_post_id: "evil" }] });
    expect((await res.json()).results[0].applied).toBe(false);
    expect((await svc.from("post_targets").select("status, platform_post_id").eq("id", q.targets[0]).single()).data).toMatchObject({ status: "publishing", platform_post_id: null });
  });

  it("results: published/failed, attempts inserted, post status recomputed (partial success), replay ignored", async () => {
    // one post, two accounts of A => two targets, one dispatch
    const acc2 = await svc.from("social_accounts").insert({ user_id: A.id, platform: "facebook", platform_account_id: `pg2-${randomUUID()}`, display_name: "Page A2" }).select().single();
    const dispatchId = randomUUID();
    const post = await svc.from("posts").insert({ user_id: A.id, caption: "partial" }).select().single();
    const mk = async (acc: string) =>
      (await svc.from("post_targets").insert({ post_id: post.data!.id, user_id: A.id, social_account_id: acc, platform: "facebook", status: "queued", due_at: new Date().toISOString(), dispatch_id: dispatchId }).select().single()).data!.id;
    const [t1, t2] = [await mk(d.accA), await mk(acc2.data!.id)];
    await svc.rpc("recompute_post_status", { p_post_id: post.data!.id });
    expect((await svc.from("posts").select("status").eq("id", post.data!.id).single()).data!.status).toBe("processing");
    expect((await (await getJob(d.cbA, dispatchId)).json()).targets).toHaveLength(2);

    const res = await postResults(d.cbA, {
      execution_id: "exec-1",
      results: [
        { target_id: t1, status: "published", platform_post_id: "1_2", permalink: "https://www.facebook.com/1_2" },
        { target_id: t2, status: "failed", error: { message: "Error validating access token", code: 190, type: "OAuthException" } },
      ],
    });
    expect((await res.json()).results.map((r: { applied: boolean }) => r.applied)).toEqual([true, true]);
    const post2 = await svc.from("posts").select("status, published_at").eq("id", post.data!.id).single();
    expect(post2.data!.status).toBe("partially_published");
    expect(post2.data!.published_at).not.toBeNull();
    expect((await svc.from("post_targets").select("status, platform_post_url").eq("id", t1).single()).data).toMatchObject({ status: "published", platform_post_url: "https://www.facebook.com/1_2" });
    const failed = await svc.from("post_targets").select("status, last_error").eq("id", t2).single();
    expect(failed.data!.status).toBe("failed");
    expect(failed.data!.last_error).toContain("190");
    expect((await svc.from("social_accounts").select("status").eq("id", acc2.data!.id).single()).data!.status).toBe("needs_reconnect");
    expect((await svc.from("social_accounts").select("status").eq("id", d.accA).single()).data!.status).toBe("active");
    const attempts = await svc.from("publish_attempts").select("outcome, n8n_execution_id").in("target_id", [t1, t2]);
    expect(attempts.data!.map((a) => a.outcome).sort()).toEqual(["failed", "success"]);
    expect(attempts.data![0].n8n_execution_id).toBe("exec-1");
    // replay: no longer `publishing`
    const replay = await postResults(d.cbA, { results: [{ target_id: t1, status: "failed", error: "late" }] });
    expect((await replay.json()).results[0].applied).toBe(false);
    expect((await svc.from("post_targets").select("status").eq("id", t1).single()).data!.status).toBe("published");
  });

  it("dispatch: POSTs the webhook with the decrypted secret and only { dispatch_id }", async () => {
    const q = await queued(A, d.accA);
    let seen: { url: string; auth: string | null; body: string } | undefined;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get("authorization"), body: init.body as string };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    expect(await dispatch.dispatchToN8n(A.id, q.dispatchId, fake)).toEqual({ ok: true });
    expect(seen!.url).toMatch(/^https:\/\/n8n\.fake\.test\/webhook\/p-/);
    expect(seen!.auth).toBe(`Bearer ${d.whA}`);
    expect(JSON.parse(seen!.body)).toEqual({ dispatch_id: q.dispatchId });
  });

  it("dispatch failure fails still-queued targets; unprovisioned user gets a clear error", async () => {
    const q = await queued(A, d.accA);
    const res = await dispatch.dispatchToN8n(A.id, q.dispatchId, (async () => new Response("no", { status: 502 })) as unknown as typeof fetch);
    expect(res.ok).toBe(false);
    const t = await svc.from("post_targets").select("status, last_error").eq("id", q.targets[0]).single();
    expect(t.data!.status).toBe("failed");
    expect(t.data!.last_error).toContain("502");
    expect((await svc.from("posts").select("status").eq("id", q.posts[0]).single()).data!.status).toBe("failed");

    const C = await createTestUser("p2c");
    try {
      const acc = await svc.from("social_accounts").insert({ user_id: C.id, platform: "facebook", platform_account_id: `pg-c-${randomUUID()}` }).select().single();
      const qc = await queued(C, acc.data!.id);
      const r = await dispatch.dispatchToN8n(C.id, qc.dispatchId);
      expect(r).toMatchObject({ ok: false });
      expect((await svc.from("post_targets").select("last_error").eq("id", qc.targets[0]).single()).data!.last_error).toContain("Workflow not provisioned");
    } finally {
      await deleteTestUser(C.id);
    }
  });

  it("connect sessions: encrypted at rest, owner-only, expiry; users cannot read the table (RLS)", async () => {
    const id = await sessions.createConnectSession(A.id, { pages: [{ id: "p1", name: "P", access_token: "PAGE-TOKEN-XYZ", tasks: [], instagram_business_account_id: "ig9" }] });
    const raw = await svc.from("social_connect_sessions").select("payload_encrypted").eq("id", id).single();
    expect(raw.data!.payload_encrypted).not.toContain("PAGE-TOKEN-XYZ");
    expect((await sessions.loadConnectSession(A.id, id))?.pages[0].instagram_business_account_id).toBe("ig9");
    expect(await sessions.loadConnectSession(B.id, id)).toBeNull();
    expect((await A.client.from("social_connect_sessions").select("*")).data ?? []).toHaveLength(0);
    expect((await A.client.from("social_connect_sessions").insert({ user_id: A.id, provider: "facebook", payload_encrypted: "x" })).error).not.toBeNull();
    await svc.from("social_connect_sessions").update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", id);
    expect(await sessions.loadConnectSession(A.id, id)).toBeNull();
    await sessions.purgeExpiredConnectSessions(A.id);
    expect((await svc.from("social_connect_sessions").select("id").eq("id", id)).data).toHaveLength(0);
  });

  it("connect Pages upserts account + encrypted secret (reconnect = same row); disconnect clears secret and n8n credential", async () => {
    const payload = { pages: [{ id: `pg-${randomUUID()}`, name: "Conn Page", access_token: "TOKEN-1", tasks: ["CREATE_CONTENT"], instagram_business_account_id: null }] };
    expect(await accounts.connectFacebookPages(A.id, payload, [payload.pages[0].id])).toBe(1);
    payload.pages[0].access_token = "TOKEN-2";
    await accounts.connectFacebookPages(A.id, payload, [payload.pages[0].id]);
    const acc = await svc.from("social_accounts").select("*").eq("user_id", A.id).eq("platform_account_id", payload.pages[0].id);
    expect(acc.data).toHaveLength(1);
    expect(acc.data![0]).toMatchObject({ status: "active", display_name: "Conn Page", token_expires_at: null });
    const sec = await svc.from("social_account_secrets").select("access_token_enc").eq("social_account_id", acc.data![0].id).single();
    expect(crypto.decryptSecret(sec.data!.access_token_enc, `social-account:${acc.data![0].id}`)).toBe("TOKEN-2");

    await svc.from("n8n_credentials").insert({ user_id: A.id, social_account_id: acc.data![0].id, n8n_credential_id: "cred-77" });
    const deleted: string[] = [];
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (async (u: string, init?: RequestInit) => {
      if (String(u).startsWith("https://n8n.fake.test")) {
        deleted.push(`${init?.method} ${u}`);
        return new Response("{}", { status: 200 });
      }
      return realFetch(u, init);
    }) as typeof fetch);
    try {
      await accounts.disconnectAccount(A.id, acc.data![0].id);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(deleted).toEqual(["DELETE https://n8n.fake.test/api/v1/credentials/cred-77"]);
    expect((await svc.from("social_accounts").select("status").eq("id", acc.data![0].id).single()).data!.status).toBe("disconnected");
    expect((await svc.from("social_account_secrets").select("*").eq("social_account_id", acc.data![0].id)).data).toHaveLength(0);
    expect((await svc.from("n8n_credentials").select("*").eq("social_account_id", acc.data![0].id)).data).toHaveLength(0);
    await expect(accounts.disconnectAccount(B.id, acc.data![0].id)).rejects.toThrow(); // not B's account
  });

  describe("register script (fake n8n server)", () => {
    let server: Server;
    let port = 0;
    const created: { name: string; data: { value: string } }[] = [];
    const deletedIds: string[] = [];
    beforeAll(async () => {
      let next = 100;
      server = createServer((req, res) => {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          res.setHeader("content-type", "application/json");
          if (req.method === "GET" && req.url === "/api/v1/workflows/wf-1") return res.end(JSON.stringify({ id: "wf-1", name: "Template", active: false }));
          if (req.method === "POST" && req.url === "/api/v1/credentials") {
            const j = JSON.parse(body);
            created.push(j);
            return res.end(JSON.stringify({ id: String(next++), name: j.name, type: j.type }));
          }
          if (req.method === "DELETE" && req.url?.startsWith("/api/v1/credentials/")) {
            deletedIds.push(req.url.split("/").pop()!);
            return res.end("{}");
          }
          res.statusCode = 404;
          res.end("{}");
        });
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      port = (server.address() as { port: number }).port;
    });
    afterAll(() => server?.close());

    it("is idempotent, rotates on request, never prints secrets", async () => {
      const D = await createTestUser("p2d");
      try {
        await accounts.connectFacebookPages(D.id, { pages: [{ id: "pgD", name: "D", access_token: "PAGE-TOKEN-D", tasks: [], instagram_business_account_id: null }] }, ["pgD"]);
        const run = async (extra: string[] = []) =>
          (await execFileAsync("node_modules/.bin/tsx", ["scripts/n8n-register-user.ts", "--email", D.email, "--workflow-id", "wf-1", ...extra], {
            env: { ...process.env, N8N_BASE_URL: `http://127.0.0.1:${port}`, N8N_API_KEY: "k" },
            encoding: "utf8",
            cwd: process.cwd(),
          })).stdout;
        const out1 = await run();
        expect(out1).toContain("webhook path:");
        expect(out1).not.toContain("PAGE-TOKEN-D");
        for (const c of created) expect(out1).not.toContain(c.data.value);
        expect(created).toHaveLength(3);
        expect(created.find((c) => c.name.endsWith("-fb-pgD"))!.data.value).toBe("Bearer PAGE-TOKEN-D");
        const wf1 = (await svc.from("n8n_workflows").select("webhook_path, n8n_workflow_id").eq("user_id", D.id).single()).data!;
        const sec1 = (await svc.from("n8n_workflow_secrets").select("callback_secret_hash").eq("user_id", D.id).single()).data!;
        const cbSecret = created.find((c) => c.name.endsWith("-callback"))!.data.value.replace("Bearer ", "");
        expect(crypto.sha256Hex(cbSecret)).toBe(sec1.callback_secret_hash);
        expect((await svc.from("n8n_credentials").select("kind").eq("user_id", D.id)).data!.map((r) => r.kind).sort()).toEqual(["callback", "social", "webhook"]);

        await run(); // idempotent: same path + secrets, only the social credential is replaced
        expect(created).toHaveLength(4);
        expect(deletedIds).toHaveLength(1);
        expect((await svc.from("n8n_workflows").select("webhook_path").eq("user_id", D.id).single()).data!.webhook_path).toBe(wf1.webhook_path);
        expect((await svc.from("n8n_workflow_secrets").select("callback_secret_hash").eq("user_id", D.id).single()).data!.callback_secret_hash).toBe(sec1.callback_secret_hash);
        expect((await svc.from("n8n_credentials").select("id").eq("user_id", D.id)).data).toHaveLength(3);

        await run(["--rotate"]);
        expect((await svc.from("n8n_workflow_secrets").select("callback_secret_hash").eq("user_id", D.id)).data![0].callback_secret_hash).not.toBe(sec1.callback_secret_hash);
        expect((await svc.from("n8n_credentials").select("id").eq("user_id", D.id)).data).toHaveLength(3);
        expect((await svc.from("n8n_workflows").select("id").eq("user_id", D.id)).data).toHaveLength(1);
      } finally {
        await deleteTestUser(D.id);
      }
    });
  });
});
