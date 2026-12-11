import { randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, ANON_KEY, type TestUser } from "../rls/helpers";
import { startFakeN8n, type FakeN8n } from "../helpers/fake-n8n";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED: local Supabase is not reachable (start it, then `pnpm test:integration`).\n");

const KEY = randomBytes(32).toString("base64");
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: KEY,
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "https://app.example.test",
  N8N_BASE_URL: "https://n8n.fake.test",
  N8N_API_KEY: "fake-key",
});

type WfNode = { name: string; type: string; credentials?: { httpHeaderAuth: { id: string } } };
const page = (id: string, name: string, token: string) => ({ pages: [{ id, name, access_token: token, tasks: [], instagram_business_account_id: null }] });

describe.skipIf(!up)("reconcile (local Supabase + fake n8n)", () => {
  const svc = admin();
  let fake: FakeN8n;
  let accounts: typeof import("@/services/social/accounts");
  let core: typeof import("@/services/n8n/reconcile-core");
  let n8nClient: typeof import("@/services/n8n/n8n-client");
  let dispatch: typeof import("@/services/publishing/dispatch");
  let tmpl: typeof import("@/services/n8n/template");
  let secretBox: typeof import("@/lib/security/secret-box");
  const users: TestUser[] = [];

  const mkUser = async (label: string) => {
    const u = await createTestUser(label);
    users.push(u);
    return u;
  };
  const deps = () => ({
    db: svc,
    n8n: n8nClient.createN8nClient({ baseUrl: fake.url, apiKey: "k" }),
    box: secretBox.createSecretBox({ currentVersion: 1, keys: { 1: Buffer.from(KEY, "base64") } }),
    appBaseUrl: "https://app.example.test",
    graphVersion: "v25.0",
    keyVersion: 1,
    lockWaitMs: 10_000,
    retiredGraceMs: 0, // delete replaced credentials immediately (the grace period has its own test)
  });
  const reconcile = (u: TestUser, opts?: Parameters<typeof core.reconcileWorkflowWith>[2]) => core.reconcileWorkflowWith(deps(), u.id, opts);
  const connect = (u: TestUser, id: string, name: string, token: string) => accounts.connectFacebookPages(u.id, page(id, name, token), [id]);
  const accId = async (u: TestUser, pageId: string) =>
    (await svc.from("social_accounts").select("id").eq("user_id", u.id).eq("platform_account_id", pageId).single()).data!.id;
  const mutations = () => fake.log.filter((l) => !l.startsWith("GET "));
  const wfOf = (u: TestUser) => svc.from("n8n_workflows").select("*").eq("user_id", u.id).single().then((r) => r.data!);
  const nodesOf = (id: string) => fake.workflows.get(id)!.nodes as WfNode[];
  const postNodes = (id: string) => nodesOf(id).filter((n) => n.name.startsWith("Post to "));

  beforeAll(async () => {
    fake = await startFakeN8n();
    accounts = await import("@/services/social/accounts");
    core = await import("@/services/n8n/reconcile-core");
    n8nClient = await import("@/services/n8n/n8n-client");
    dispatch = await import("@/services/publishing/dispatch");
    tmpl = await import("@/services/n8n/template");
    secretBox = await import("@/lib/security/secret-box");
  });
  afterAll(async () => {
    for (const u of users) await deleteTestUser(u.id);
    await fake?.close();
  });

  it("first run creates + activates the workflow and credentials; second run is a no-op", async () => {
    const u = await mkUser("rc1");
    await connect(u, "1001", "Page One", "TOKEN-ONE");
    const r1 = await reconcile(u);
    expect(r1).toMatchObject({ action: "created", accounts: 1, credentialsCreated: 3 });
    const w = fake.workflows.get(r1.workflowId)!;
    expect(w.active).toBe(true);
    expect(fake.workflows.size).toBe(1);
    expect(postNodes(w.id)).toHaveLength(1);
    const row = await wfOf(u);
    expect(row).toMatchObject({ n8n_workflow_id: w.id, webhook_path: r1.webhookPath, template_version: tmpl.TEMPLATE_VERSION, rendered_hash: r1.renderedHash, last_reconcile_error: null });
    expect(row.last_reconciled_at).not.toBeNull();
    expect(row.lock_token).toBeNull();
    expect(((await svc.from("n8n_credentials").select("kind").eq("user_id", u.id)).data ?? []).map((c) => c.kind).sort()).toEqual(["callback", "social", "webhook"]);
    // the token reached n8n as a Bearer header credential; secrets are not in the workflow JSON
    expect([...fake.credentials.values()].some((c) => c.data.value === "Bearer TOKEN-ONE")).toBe(true);
    expect(JSON.stringify([...fake.workflows.values()])).not.toContain("TOKEN-ONE");

    fake.log.length = 0;
    const r2 = await reconcile(u);
    expect(r2).toMatchObject({ action: "unchanged", credentialsCreated: 0, credentialsDeleted: 0, renderedHash: r1.renderedHash });
    expect(mutations()).toEqual([]);
  });

  it("adding a Page adds a branch + credential; a token change rotates the credential and deletes the old one AFTER the update", async () => {
    const u = await mkUser("rc2");
    await connect(u, "2001", "Alpha", "TOKEN-A1");
    const r1 = await reconcile(u);
    const oldCredId = postNodes(r1.workflowId)[0].credentials!.httpHeaderAuth.id;

    await connect(u, "2002", "Beta", "TOKEN-B1");
    fake.log.length = 0;
    const r2 = await reconcile(u);
    expect(r2).toMatchObject({ action: "updated", accounts: 2, credentialsCreated: 1, credentialsDeleted: 0 });
    expect(postNodes(r1.workflowId)).toHaveLength(2);
    expect(mutations().filter((l) => l.startsWith("PUT"))).toHaveLength(1);

    // token change for Alpha
    await connect(u, "2001", "Alpha", "TOKEN-A2");
    fake.log.length = 0;
    const r3 = await reconcile(u);
    expect(r3).toMatchObject({ action: "updated", credentialsCreated: 1, credentialsDeleted: 1 });
    const m = mutations();
    const iCreate = m.indexOf("POST /api/v1/credentials");
    const iPut = m.findIndex((l) => l.startsWith("PUT /api/v1/workflows/"));
    const iDel = m.findIndex((l) => l.startsWith("DELETE /api/v1/credentials/"));
    expect(iCreate).toBeGreaterThanOrEqual(0);
    expect(iPut).toBeGreaterThan(iCreate);
    expect(iDel).toBeGreaterThan(iPut);
    expect(m[iDel]).toBe(`DELETE /api/v1/credentials/${oldCredId}`);
    expect(fake.credentials.has(oldCredId)).toBe(false);
    const newIds = postNodes(r1.workflowId).map((n) => n.credentials!.httpHeaderAuth.id);
    expect(newIds).not.toContain(oldCredId);
    for (const id of newIds) expect(fake.credentials.has(id)).toBe(true);
    expect([...fake.credentials.values()].some((c) => c.data.value === "Bearer TOKEN-A2")).toBe(true);
    expect([...fake.credentials.values()].some((c) => c.data.value === "Bearer TOKEN-A1")).toBe(false);
    expect((await wfOf(u)).retired_credential_ids).toEqual([]);
    expect((await svc.from("n8n_credentials").select("id").eq("user_id", u.id)).data).toHaveLength(4); // webhook, callback, 2 social

    // the same token again is a no-op
    fake.log.length = 0;
    expect((await reconcile(u)).action).toBe("unchanged");
    expect(mutations()).toEqual([]);
  });

  it("disconnect removes the branch and the credential (after the update)", async () => {
    const u = await mkUser("rc3");
    await connect(u, "3001", "Keep", "TOKEN-K");
    await connect(u, "3002", "Drop", "TOKEN-D");
    const r1 = await reconcile(u);
    const dropCred = postNodes(r1.workflowId).find((n) => n.name.includes("Drop"))!.credentials!.httpHeaderAuth.id;
    await accounts.disconnectAccount(u.id, await accId(u, "3002"));
    fake.log.length = 0;
    const r2 = await reconcile(u);
    expect(r2).toMatchObject({ action: "updated", accounts: 1, credentialsDeleted: 1 });
    expect(postNodes(r1.workflowId).map((n) => n.name)).toEqual(["Post to Keep (3001)"]);
    expect(fake.credentials.has(dropCred)).toBe(false);
    const m = mutations();
    expect(m.findIndex((l) => l.startsWith("DELETE"))).toBeGreaterThan(m.findIndex((l) => l.startsWith("PUT")));
    expect((await svc.from("n8n_credentials").select("kind").eq("user_id", u.id)).data!.map((c) => c.kind).sort()).toEqual(["callback", "social", "webhook"]);

    // disconnecting the last account leaves a valid workflow that only reports failures
    await accounts.disconnectAccount(u.id, await accId(u, "3001"));
    const r3 = await reconcile(u);
    expect(r3).toMatchObject({ accounts: 0, action: "updated" });
    expect(postNodes(r1.workflowId)).toHaveLength(0);
    expect(fake.workflows.get(r1.workflowId)!.active).toBe(true);
  });

  it("recreates the workflow when it is missing in n8n, and reactivates an inactive one", async () => {
    const u = await mkUser("rc4");
    await connect(u, "4001", "Gone", "TOKEN-G");
    const r1 = await reconcile(u);
    fake.workflows.delete(r1.workflowId);
    const r2 = await reconcile(u);
    expect(r2.action).toBe("created");
    expect(r2.workflowId).not.toBe(r1.workflowId);
    expect(r2.webhookPath).toBe(r1.webhookPath);
    expect(fake.workflows.get(r2.workflowId)!.active).toBe(true);
    expect((await wfOf(u)).n8n_workflow_id).toBe(r2.workflowId);

    fake.workflows.get(r2.workflowId)!.active = false;
    const r3 = await reconcile(u);
    expect(r3.action).toBe("updated");
    expect(fake.workflows.get(r2.workflowId)!.active).toBe(true);
  });

  it("concurrent reconciles of one user create exactly one workflow", async () => {
    const u = await mkUser("rc5");
    await connect(u, "5001", "Race", "TOKEN-R");
    fake.delayMs = 25;
    const before = fake.workflows.size;
    try {
      const results = await Promise.all(Array.from({ length: 6 }, () => reconcile(u)));
      expect(fake.workflows.size).toBe(before + 1);
      expect(new Set(results.map((r) => r.workflowId)).size).toBe(1);
      expect(results.filter((r) => r.action === "created")).toHaveLength(1);
      const creds = [...fake.credentials.values()].filter((c) => c.name.includes(u.id.slice(0, 8)));
      expect(creds).toHaveLength(3);
    } finally {
      fake.delayMs = 0;
    }
  });

  it("records a truncated error without secrets and recovers on the next run", async () => {
    const u = await mkUser("rc6");
    await connect(u, "6001", "Err", "TOKEN-E");
    fake.failNext.set("POST /api/v1/workflows", 500);
    await expect(reconcile(u)).rejects.toMatchObject({ name: "ReconcileError", code: "n8n" });
    const row = await wfOf(u);
    expect(row.last_reconcile_error).toContain("500");
    expect(row.last_reconcile_error!.length).toBeLessThanOrEqual(500);
    expect(row.last_reconcile_error).not.toContain("TOKEN-E");
    expect(row.lock_token).toBeNull();
    const ok = await reconcile(u);
    expect(ok.action).toBe("created");
    expect((await wfOf(u)).last_reconcile_error).toBeNull();
  });

  it("adopts a Phase 2 manual setup: replaces the hand-wired workflow in place and rotates unfingerprinted credentials", async () => {
    const u = await mkUser("rc7");
    await connect(u, "7001", "Legacy", "TOKEN-L");
    // what the old register script left behind: workflow row + legacy credentials without a fingerprint
    const hand = await n8nClient.createN8nClient({ baseUrl: fake.url, apiKey: "k" }).createWorkflow({ name: "hand wired", nodes: [], connections: {}, settings: {} });
    const box = deps().box;
    const wh = randomBytes(32).toString("base64url");
    const cb = randomBytes(32).toString("base64url");
    await svc.from("n8n_workflows").insert({ user_id: u.id, n8n_workflow_id: hand.id, webhook_path: "legacy-path" });
    await svc.from("n8n_workflow_secrets").insert({
      user_id: u.id,
      webhook_secret_enc: box.encrypt(wh, `webhook-secret:${u.id}`),
      callback_secret_hash: (await import("node:crypto")).createHash("sha256").update(cb).digest("hex"),
      callback_secret_enc: box.encrypt(cb, `callback-secret:${u.id}`),
    });
    const legacy: string[] = [];
    for (const kind of ["webhook", "callback"] as const) {
      const c = await n8nClient.createN8nClient({ baseUrl: fake.url, apiKey: "k" }).createHeaderAuthCredential(`legacy-${kind}`, "Authorization", "Bearer x");
      legacy.push(c.id);
      await svc.from("n8n_credentials").insert({ user_id: u.id, kind, n8n_credential_id: c.id });
    }
    const r = await reconcile(u);
    expect(r).toMatchObject({ workflowId: hand.id, webhookPath: "legacy-path", action: "updated" });
    expect(fake.workflows.get(hand.id)!.active).toBe(true);
    expect(fake.workflows.get(hand.id)!.name).toContain("Social Publisher");
    for (const id of legacy) expect(fake.credentials.has(id)).toBe(false);
    // the existing secrets were kept (callback hash unchanged -> in-flight callbacks keep working)
    expect((await svc.from("n8n_workflow_secrets").select("callback_secret_hash").eq("user_id", u.id).single()).data!.callback_secret_hash).toBe(
      (await import("node:crypto")).createHash("sha256").update(cb).digest("hex"),
    );
  });

  it("operator CLI (pnpm n8n:reconcile) prints targets first, reconciles a user and never prints secrets", async () => {
    const u = await mkUser("cli");
    await connect(u, "8001", "Cli Page", "TOKEN-CLI");
    const run = async (...args: string[]) =>
      (await promisify(execFile)("node_modules/.bin/tsx", ["scripts/n8n-reconcile.ts", ...args], {
        env: { ...process.env, N8N_BASE_URL: fake.url, N8N_API_KEY: "k" },
        encoding: "utf8",
        cwd: process.cwd(),
      })).stdout;
    const out = await run("--email", u.email);
    expect(out.indexOf("Supabase target:")).toBeLessThan(out.indexOf("ok   "));
    expect(out).toContain("n8n target:");
    expect(out).toMatch(/workflow \S+ created, 1 account\(s\)/);
    expect(out).not.toContain("TOKEN-CLI");
    expect(await run("--email", u.email)).toMatch(/unchanged/);
    expect(await run("--email", u.email, "--force")).toMatch(/updated/);
  });

  describe("dispatch self-heal", () => {
    const okFetch = (calls: string[]) =>
      (async (url: string) => {
        calls.push(String(url));
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;
    async function seedQueued(u: TestUser) {
      await connect(u, `9${u.id.slice(0, 4).replace(/\D/g, "1")}`, "Heal", "TOKEN-H");
      const acc = (await svc.from("social_accounts").select("id").eq("user_id", u.id).single()).data!.id;
      const dispatchId = randomUUID();
      const p = await svc.from("posts").insert({ user_id: u.id, caption: "hi" }).select().single();
      await svc.from("post_targets").insert({ post_id: p.data!.id, user_id: u.id, social_account_id: acc, platform: "facebook", status: "queued", due_at: new Date().toISOString(), dispatch_id: dispatchId });
      return dispatchId;
    }

    it("reconciles first when the user has no workflow, then calls the webhook", async () => {
      const u = await mkUser("hl1");
      const dispatchId = await seedQueued(u);
      const calls: string[] = [];
      const order: string[] = [];
      const res = await dispatch.dispatchToN8n(u.id, dispatchId, okFetch(calls), async (id, o) => {
        order.push("reconcile");
        return core.reconcileWorkflowWith(deps(), id, o);
      });
      expect(res).toEqual({ ok: true });
      expect(order).toEqual(["reconcile"]);
      expect(calls[0]).toMatch(/^https:\/\/n8n\.fake\.test\/webhook\/[0-9a-f]{32}$/);
    });

    it("does not reconcile a healthy workflow; reconciles on recorded error or outdated template", async () => {
      const u = await mkUser("hl2");
      const dispatchId = await seedQueued(u);
      await reconcile(u);
      let n = 0;
      const stub = async () => {
        n++;
        return core.reconcileWorkflowWith(deps(), u.id);
      };
      await dispatch.dispatchToN8n(u.id, dispatchId, okFetch([]), stub);
      expect(n).toBe(0);
      await svc.from("n8n_workflows").update({ last_reconcile_error: "boom" }).eq("user_id", u.id);
      await dispatch.dispatchToN8n(u.id, dispatchId, okFetch([]), stub);
      expect(n).toBe(1);
      expect((await wfOf(u)).last_reconcile_error).toBeNull();
      await svc.from("n8n_workflows").update({ template_version: 0 }).eq("user_id", u.id);
      await dispatch.dispatchToN8n(u.id, dispatchId, okFetch([]), stub);
      expect(n).toBe(2);
      expect((await wfOf(u)).template_version).toBe(tmpl.TEMPLATE_VERSION);
    });

    it("a reconcile failure fails the queued targets with a clear message; a 404 webhook triggers one forced reconcile + retry", async () => {
      const u = await mkUser("hl3");
      const dispatchId = await seedQueued(u);
      const res = await dispatch.dispatchToN8n(u.id, dispatchId, okFetch([]), async () => {
        throw new Error("n8n unreachable");
      });
      expect(res).toEqual({ ok: false, error: "Publishing setup failed: n8n unreachable" });
      expect((await svc.from("post_targets").select("status, last_error").eq("dispatch_id", dispatchId).single()).data).toMatchObject({ status: "failed", last_error: "Publishing setup failed: n8n unreachable" });

      await reconcile(u);
      const d3 = randomUUID();
      const acc = (await svc.from("social_accounts").select("id").eq("user_id", u.id).single()).data!.id;
      const p = await svc.from("posts").insert({ user_id: u.id, caption: "again" }).select().single();
      await svc.from("post_targets").insert({ post_id: p.data!.id, user_id: u.id, social_account_id: acc, platform: "facebook", status: "queued", due_at: new Date().toISOString(), dispatch_id: d3 });
      const statuses = [404, 200];
      let forced = 0;
      const f = (async () => new Response("{}", { status: statuses.shift()! })) as unknown as typeof fetch;
      const r = await dispatch.dispatchToN8n(u.id, d3, f, async (id, o) => {
        if (o?.force) forced++;
        return core.reconcileWorkflowWith(deps(), id, o);
      });
      expect(r).toEqual({ ok: true });
      expect(forced).toBe(1);
    });
  });

  it("replaced credentials are only deleted after the grace period (in-flight executions keep resolving them)", async () => {
    const u = await mkUser("rcgrace");
    await connect(u, "6001", "Gamma", "TOKEN-G1");
    let clock = 1_700_000_000_000;
    const withGrace = () => ({ ...deps(), retiredGraceMs: 15 * 60_000, now: () => clock });
    const r1 = await core.reconcileWorkflowWith(withGrace(), u.id);
    const oldCredId = postNodes(r1.workflowId)[0].credentials!.httpHeaderAuth.id;

    await connect(u, "6001", "Gamma", "TOKEN-G2"); // token change => new credential, old one retired
    const r2 = await core.reconcileWorkflowWith(withGrace(), u.id);
    expect(r2).toMatchObject({ credentialsCreated: 1, credentialsDeleted: 0 });
    expect(r2.warnings.join(" ")).toMatch(/grace period/);
    expect(fake.credentials.has(oldCredId)).toBe(true); // still there for in-flight runs
    expect(postNodes(r1.workflowId)[0].credentials!.httpHeaderAuth.id).not.toBe(oldCredId); // but no longer referenced
    expect((await wfOf(u)).retired_credential_ids).toEqual([`${oldCredId}@${clock}`]);

    clock += 5 * 60_000; // still inside the grace period
    expect((await core.reconcileWorkflowWith(withGrace(), u.id)).credentialsDeleted).toBe(0);
    expect(fake.credentials.has(oldCredId)).toBe(true);
    expect((await wfOf(u)).retired_credential_ids).toHaveLength(1); // timestamp kept, not refreshed

    clock += 11 * 60_000; // grace over: the next reconcile deletes it
    expect((await core.reconcileWorkflowWith(withGrace(), u.id)).credentialsDeleted).toBe(1);
    expect(fake.credentials.has(oldCredId)).toBe(false);
    expect((await wfOf(u)).retired_credential_ids).toEqual([]);
  });

  it("an Instagram account gets its own credential and branch; the Page token is the secret; disconnecting removes both", async () => {
    const u = await mkUser("rcig");
    const pg = { id: "7001", name: "IG Parent", access_token: "TOKEN-IG-PAGE", tasks: [], instagram_business_account_id: "17841000000007", instagram_username: "igboss", instagram_picture_url: null };
    await accounts.connectFacebookPages(u.id, { pages: [pg] }, ["7001"], ["17841000000007"]);
    const r1 = await reconcile(u);
    expect(r1).toMatchObject({ action: "created", accounts: 2, credentialsCreated: 4 });
    const names = nodesOf(r1.workflowId).map((n) => n.name);
    expect(names).toContain("IG container image 17841000000007");
    expect(names).toContain("Photo to 7001");
    expect(names).toContain("Post to IG Parent (7001)");
    expect(JSON.stringify([...fake.workflows.values()])).not.toContain("TOKEN-IG-PAGE");
    expect([...fake.credentials.values()].filter((c) => c.data.value === "Bearer TOKEN-IG-PAGE")).toHaveLength(2);
    const fbId = await accId(u, "7001");
    await accounts.disconnectAccount(u.id, fbId); // also disconnects the IG account
    const r2 = await reconcile(u);
    expect(r2).toMatchObject({ accounts: 0, credentialsDeleted: 2 });
    expect(nodesOf(r1.workflowId).some((n) => n.name.startsWith("IG "))).toBe(false);
  });
});
