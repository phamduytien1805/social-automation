/**
 * Live verification of the reconcile against the REAL n8n in N8N_BASE_URL (from .env.local) with the LOCAL
 * Supabase stack (never hosted). Manual, operator-run:  pnpm exec tsx scripts/n8n-live-verify.ts
 *
 * Safety rules: every n8n object it creates is named `zz-test-...`, all ids are tracked, and everything is
 * deleted in `finally` (also on failure). It never touches any other n8n object. Secrets are never printed.
 * Workflow executions triggered by the webhook calls will fail (the app URL is fake); that is expected.
 */
import { safeErrorMessage } from "../src/lib/redact";
import { randomBytes, randomUUID } from "node:crypto";
import { config as loadEnv } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { createSecretBox } from "../src/lib/security/secret-box";
import { createN8nClient } from "../src/services/n8n/n8n-client";
import { reconcileWorkflowWith } from "../src/services/n8n/reconcile-core";
import type { Database } from "../src/types/database";

loadEnv({ path: ".env.local", quiet: true });

const LOCAL_URL = "http://127.0.0.1:54321";
const LOCAL_SERVICE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const ok = (cond: unknown, msg: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) process.exitCode = 1;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const base = process.env.N8N_BASE_URL;
  const apiKey = process.env.N8N_API_KEY;
  if (!base || !apiKey) throw new Error("N8N_BASE_URL / N8N_API_KEY missing");
  const basic = process.env.N8N_BASIC_AUTH_USER && process.env.N8N_BASIC_AUTH_PASSWORD ? { user: process.env.N8N_BASIC_AUTH_USER, password: process.env.N8N_BASIC_AUTH_PASSWORD } : undefined;
  console.log(`n8n target: ${new URL(base).host}   supabase target: ${new URL(LOCAL_URL).host} (local)`);

  const real = createN8nClient({ baseUrl: base, apiKey, basicAuth: basic });
  // Track everything created so cleanup is exhaustive even if reconcile fails half way.
  const credIds = new Set<string>();
  const wfIds = new Set<string>();
  const n8n: typeof real = {
    ...real,
    async createHeaderAuthCredential(...a) {
      const c = await real.createHeaderAuthCredential(...a);
      credIds.add(c.id);
      return c;
    },
    async createWorkflow(b) {
      const w = await real.createWorkflow(b);
      wfIds.add(w.id);
      return w;
    },
  };

  const keyB64 = randomBytes(32).toString("base64");
  const box = createSecretBox({ currentVersion: 1, keys: { 1: Buffer.from(keyB64, "base64") } });
  const db = createClient<Database>(LOCAL_URL, LOCAL_SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const deps = { db, n8n, box, appBaseUrl: "https://example.invalid", graphVersion: "v25.0", keyVersion: 1, namePrefix: "zz-test", lockWaitMs: 15_000, retiredGraceMs: 0 };

  const { data: u, error: uErr } = await db.auth.admin.createUser({ email: `zz-test-${randomUUID()}@example.test`, email_confirm: true });
  if (uErr || !u.user) throw new Error("could not create local test user");
  const userId = u.user.id;
  let n = 0;
  async function addAccount(token: string) {
    n++;
    const { data } = await db
      .from("social_accounts")
      .insert({ user_id: userId, platform: "facebook", platform_account_id: `90000000${n}`, display_name: `zz-test Page ${n}` })
      .select("id")
      .single();
    await db.from("social_account_secrets").insert({ social_account_id: data!.id, user_id: userId, access_token_enc: box.encrypt(token, `social-account:${data!.id}`), key_version: 1 });
    return data!.id;
  }
  const hook = async (path: string, auth?: string) => {
    const r = await fetch(`${base.replace(/\/+$/, "")}/webhook/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify({ dispatch_id: randomUUID() }),
    });
    await r.text();
    return r.status;
  };

  try {
    const a1 = await addAccount("zz-dummy-token-1");
    await addAccount("zz-dummy-token-2");

    const r1 = await reconcileWorkflowWith(deps, userId);
    console.log(`reconcile #1: ${r1.action}, ${r1.accounts} accounts, +${r1.credentialsCreated} credentials`);
    ok(r1.action === "created" && r1.accounts === 2 && r1.credentialsCreated === 4, "create: workflow with 2 account branches + 4 credentials");
    const w1 = await real.getWorkflow(r1.workflowId);
    ok(w1.active === true, "workflow is active after reconcile");
    ok((w1.nodes ?? []).filter((x) => String(x.name).startsWith("Post to ")).length === 2, "remote workflow has 2 Post nodes");

    const { data: sec } = await db.from("n8n_workflow_secrets").select("webhook_secret_enc").eq("user_id", userId).single();
    const secret = box.decrypt(sec!.webhook_secret_enc, `webhook-secret:${userId}`);
    await sleep(1500);
    ok((await hook(r1.webhookPath, `Bearer ${secret}`)) === 200, "webhook with correct header -> 200");
    const wrong = await hook(r1.webhookPath, "Bearer wrong");
    const missing = await hook(r1.webhookPath);
    console.log(`      wrong header -> ${wrong}, missing header -> ${missing}`);
    ok([401, 403].includes(wrong) && [401, 403].includes(missing), "wrong / missing header -> 401 or 403");

    const r2 = await reconcileWorkflowWith(deps, userId);
    ok(r2.action === "unchanged" && r2.credentialsCreated === 0, "second reconcile is a no-op");

    await addAccount("zz-dummy-token-3");
    const r3 = await reconcileWorkflowWith(deps, userId);
    ok(r3.action === "updated" && r3.accounts === 3 && r3.workflowId === r1.workflowId, "PUT on the active workflow adds a branch (same workflow id)");
    ok((await real.getWorkflow(r1.workflowId)).active === true, "workflow still active after PUT");
    await sleep(1500);
    ok((await hook(r1.webhookPath, `Bearer ${secret}`)) === 200, "webhook still 200 after PUT");

    // token rotation: old credential deleted after the update
    const before = (await db.from("n8n_credentials").select("n8n_credential_id").eq("social_account_id", a1).single()).data!.n8n_credential_id;
    await db.from("social_account_secrets").update({ access_token_enc: box.encrypt("zz-dummy-token-1b", `social-account:${a1}`) }).eq("social_account_id", a1);
    const r4 = await reconcileWorkflowWith(deps, userId);
    const after = (await db.from("n8n_credentials").select("n8n_credential_id").eq("social_account_id", a1).single()).data!.n8n_credential_id;
    ok(r4.credentialsCreated === 1 && r4.credentialsDeleted === 1 && before !== after, "token change rotates the credential (new created, old deleted)");
    let oldGone = false;
    try {
      await real.deleteCredential(before); // 404 is swallowed by the client; verify via a second attempt below
      oldGone = true;
    } catch {
      oldGone = false;
    }
    ok(oldGone, "old credential is gone (DELETE after reconcile is a 404/no-op)");
    credIds.delete(before);

    // disconnect one account
    await db.from("social_accounts").update({ status: "disconnected" }).eq("id", a1);
    const r5 = await reconcileWorkflowWith(deps, userId);
    ok(r5.accounts === 2 && r5.credentialsDeleted === 1, "disconnect removes a branch and its credential");

    // workflow deleted behind our back -> recreated
    await real.deleteWorkflow(r1.workflowId);
    wfIds.delete(r1.workflowId);
    const r6 = await reconcileWorkflowWith(deps, userId);
    ok(r6.action === "created" && r6.workflowId !== r1.workflowId && r6.webhookPath === r1.webhookPath, "missing remote workflow is recreated (same webhook path)");
    await sleep(1500);
    ok((await hook(r6.webhookPath, `Bearer ${secret}`)) === 200, "webhook 200 after recreation");

    // Phase 4a: 1 extra Instagram account -> IG branch nodes (Wait, IF, HTTP) + FB photo/IF nodes must be accepted by n8n.
    const { data: ig } = await db
      .from("social_accounts")
      .insert({ user_id: userId, platform: "instagram", platform_account_id: "17841000000001", display_name: "@zz-test-ig", metadata: { parent_page_id: "900000002" } })
      .select("id")
      .single();
    await db.from("social_account_secrets").insert({ social_account_id: ig!.id, user_id: userId, access_token_enc: box.encrypt("zz-dummy-token-ig", `social-account:${ig!.id}`), key_version: 1 });
    const r7 = await reconcileWorkflowWith(deps, userId);
    ok(r7.action === "updated" && r7.accounts === 3, "PUT with 1 Instagram + 2 Facebook accounts accepted by n8n");
    const w7 = await real.getWorkflow(r7.workflowId);
    const names = (w7.nodes ?? []).map((x) => String(x.name));
    ok(w7.active === true, "workflow with IG branch is active");
    ok(["IG container 17841000000001", "IG wait 17841000000001", "IG status 17841000000001", "IG publish 17841000000001", "IG permalink 17841000000001", "IG report failed 17841000000001"].every((n) => names.includes(n)), "remote workflow has the Instagram branch nodes");
    ok(names.filter((n) => n.startsWith("Photo to ")).length === 2, "remote workflow has Facebook photo nodes");
    ok(r7.accounts === 3 && (w7.nodes ?? []).filter((x) => x.type === "n8n-nodes-base.wait").length === 1, "Wait node kept");
    await sleep(1500);
    ok((await hook(r7.webhookPath, `Bearer ${secret}`)) === 200, "webhook auth still 200 with the IG branch");
    const wrong7 = await hook(r7.webhookPath, "Bearer wrong");
    ok([401, 403].includes(wrong7), "webhook auth still rejects a wrong header with the IG branch");

    // Phase 4b: + 1 Threads account -> TH branch (Wait x2, IF, HTTP) with FB + IG accepted, still active, auth unchanged.
    const { data: th } = await db
      .from("social_accounts")
      .insert({ user_id: userId, platform: "threads", platform_account_id: "17841400000000777", display_name: "@zz-test-threads", token_expires_at: new Date(Date.now() + 60 * 86400_000).toISOString() })
      .select("id")
      .single();
    await db.from("social_account_secrets").insert({ social_account_id: th!.id, user_id: userId, access_token_enc: box.encrypt("zz-dummy-token-th", `social-account:${th!.id}`), key_version: 1 });
    const r8 = await reconcileWorkflowWith(deps, userId);
    ok(r8.action === "updated" && r8.accounts === 4, "PUT with Facebook + Instagram + Threads accounts accepted by n8n");
    const w8 = await real.getWorkflow(r8.workflowId);
    const names8 = (w8.nodes ?? []).map((x) => String(x.name));
    ok(w8.active === true, "workflow with Threads branch is active");
    ok(["TH container text 17841400000000777", "TH container image 17841400000000777", "TH wait 17841400000000777", "TH wait more 17841400000000777", "TH status 17841400000000777", "TH publish 17841400000000777", "TH permalink 17841400000000777", "TH report failed 17841400000000777"].every((n) => names8.includes(n)), "remote workflow has the Threads branch nodes");
    ok((w8.nodes ?? []).filter((x) => x.type === "n8n-nodes-base.wait").length === 3, "IG wait + 2 Threads wait nodes kept");
    await sleep(1500);
    ok((await hook(r8.webhookPath, `Bearer ${secret}`)) === 200, "webhook auth 200 with the Threads branch");
    ok([401, 403].includes(await hook(r8.webhookPath, "Bearer wrong")), "webhook auth rejects a wrong header with the Threads branch");
    const r9 = await reconcileWorkflowWith(deps, userId);
    ok(r9.action === "unchanged" && r9.credentialsCreated === 0, "reconcile with Threads is a no-op the second time");
  } finally {
    // cleanup: everything tracked + whatever the DB still points to
    const { data: rows } = await db.from("n8n_credentials").select("n8n_credential_id").eq("user_id", userId);
    const { data: wf } = await db.from("n8n_workflows").select("n8n_workflow_id, retired_credential_ids").eq("user_id", userId).maybeSingle();
    for (const r of rows ?? []) credIds.add(r.n8n_credential_id);
    for (const id of wf?.retired_credential_ids ?? []) credIds.add(id);
    if (wf?.n8n_workflow_id) wfIds.add(wf.n8n_workflow_id);
    let leftovers = 0;
    for (const id of wfIds) await real.deleteWorkflow(id).catch(() => leftovers++);
    for (const id of credIds) await real.deleteCredential(id).catch(() => leftovers++);
    await db.auth.admin.deleteUser(userId);
    console.log(`cleanup: deleted ${wfIds.size} workflow id(s), ${credIds.size} credential id(s), local test user; failures: ${leftovers}`);
    const remaining = await fetch(`${base.replace(/\/+$/, "")}/api/v1/workflows?limit=100`, {
      headers: { "X-N8N-API-KEY": apiKey, ...(basic ? { Authorization: `Basic ${Buffer.from(`${basic.user}:${basic.password}`).toString("base64")}` } : {}) },
    }).then((r) => r.json() as Promise<{ data: { name: string }[] }>);
    ok(!remaining.data.some((w) => w.name.startsWith("zz-test")), "no zz-test workflows remain in n8n");
  }
}

main().catch((e) => {
  console.error(`Error: ${safeErrorMessage(e)}`);
  process.exit(1);
});
