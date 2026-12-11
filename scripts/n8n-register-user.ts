/**
 * Phase 2 manual provisioning (Phase 3 automates this).  Operator-run:
 *   pnpm n8n:register -- --email <user email> --workflow-id <n8n workflow id> [--rotate]
 *
 * TARGETS WHATEVER SUPABASE `.env.local` / THE PROCESS ENV POINTS AT (local OR hosted) and the n8n instance
 * in N8N_BASE_URL. Real process env wins over `.env.local`, so for the Vercel end-to-end test run it against
 * HOSTED Supabase, e.g.:
 *   NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<hosted service role> \
 *     pnpm n8n:register -- --email you@example.com --workflow-id <id>
 * TOKEN_ENCRYPTION_KEY(+_VERSION) must be the SAME as on Vercel (the backend decrypts what this writes).
 *
 * Idempotent: re-running keeps the webhook path and the webhook/callback secrets (use --rotate to regenerate
 * them), and REPLACES the per-Page credentials (new credential created, DB row switched, old one deleted),
 * so you must re-select credentials in the n8n nodes afterwards. Prints only non-secret information.
 */
import { createHash, randomBytes } from "node:crypto";
import { config as loadEnv } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { parseServerEnv, parsePublicEnv } from "../src/lib/env";
import { createSecretBox } from "../src/lib/security/secret-box";
import { createN8nClient } from "../src/services/n8n/n8n-client";
import type { Database } from "../src/types/database";

loadEnv({ path: ".env.local", quiet: true });

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("email");
  const workflowId = arg("workflow-id");
  const rotate = process.argv.includes("--rotate");
  if (!email || !workflowId) throw new Error("Usage: pnpm n8n:register -- --email <user email> --workflow-id <id> [--rotate]");

  const pub = parsePublicEnv(process.env);
  const env = parseServerEnv(process.env);
  if (!env.N8N_BASE_URL || !env.N8N_API_KEY) throw new Error("N8N_BASE_URL and N8N_API_KEY are required");
  console.log(`Supabase target: ${new URL(pub.NEXT_PUBLIC_SUPABASE_URL).host}`);
  console.log(`n8n target:      ${new URL(env.N8N_BASE_URL).host}`);

  const box = createSecretBox({
    currentVersion: env.TOKEN_ENCRYPTION_KEY_VERSION,
    keys: { [env.TOKEN_ENCRYPTION_KEY_VERSION]: Buffer.from(env.TOKEN_ENCRYPTION_KEY, "base64") },
  });
  const n8n = createN8nClient({
    baseUrl: env.N8N_BASE_URL,
    apiKey: env.N8N_API_KEY,
    basicAuth: env.N8N_BASIC_AUTH_USER && env.N8N_BASIC_AUTH_PASSWORD ? { user: env.N8N_BASIC_AUTH_USER, password: env.N8N_BASIC_AUTH_PASSWORD } : undefined,
  });
  const db = createClient<Database>(pub.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // user + workflow sanity
  const { data: profile } = await db.from("profiles").select("id").ilike("email", email).maybeSingle();
  if (!profile) throw new Error(`No user with email ${email} in this Supabase project`);
  const userId = profile.id;
  const tag = userId.slice(0, 8);
  const wf = await n8n.getWorkflow(workflowId);
  console.log(`n8n workflow:    "${wf.name}" (id ${wf.id})`);

  // 1. workflow row (keeps webhook_path on re-run)
  const { data: existingWf } = await db.from("n8n_workflows").select("webhook_path").eq("user_id", userId).maybeSingle();
  const webhookPath = existingWf?.webhook_path ?? randomBytes(16).toString("hex");
  const { error: wfErr } = await db
    .from("n8n_workflows")
    .upsert({ user_id: userId, n8n_workflow_id: wf.id, webhook_path: webhookPath }, { onConflict: "user_id" });
  if (wfErr) throw new Error(`n8n_workflows upsert failed: ${wfErr.message}`);

  // 2. secrets (keep unless missing or --rotate)
  const { data: existingSecrets } = await db.from("n8n_workflow_secrets").select("user_id").eq("user_id", userId).maybeSingle();
  let webhookSecret: string | undefined;
  let callbackSecret: string | undefined;
  if (!existingSecrets || rotate) {
    webhookSecret = randomBytes(32).toString("base64url");
    callbackSecret = randomBytes(32).toString("base64url");
    const { error } = await db.from("n8n_workflow_secrets").upsert(
      {
        user_id: userId,
        webhook_secret_enc: box.encrypt(webhookSecret, `webhook-secret:${userId}`),
        callback_secret_hash: createHash("sha256").update(callbackSecret).digest("hex"),
        callback_secret_enc: box.encrypt(callbackSecret, `callback-secret:${userId}`),
        key_version: env.TOKEN_ENCRYPTION_KEY_VERSION,
      },
      { onConflict: "user_id" },
    );
    if (error) throw new Error(`n8n_workflow_secrets upsert failed: ${error.message}`);
  } else {
    const { data } = await db.from("n8n_workflow_secrets").select("webhook_secret_enc, callback_secret_enc").eq("user_id", userId).single();
    webhookSecret = box.decrypt(data!.webhook_secret_enc, `webhook-secret:${userId}`);
    callbackSecret = box.decrypt(data!.callback_secret_enc, `callback-secret:${userId}`);
  }

  const { data: existingCreds } = await db.from("n8n_credentials").select("id, kind, social_account_id, n8n_credential_id").eq("user_id", userId);
  const rows = existingCreds ?? [];
  const report: { kind: string; name: string; id: string }[] = [];

  /** create new credential, point the row at it, delete the old one */
  async function replace(kind: "callback" | "webhook" | "social", name: string, value: string, accountId: string | null) {
    const old = rows.find((r) => r.kind === kind && (kind !== "social" || r.social_account_id === accountId));
    const cred = await n8n.createHeaderAuthCredential(name, "Authorization", value);
    if (old) {
      const { error } = await db.from("n8n_credentials").update({ n8n_credential_id: cred.id }).eq("id", old.id);
      if (error) throw new Error(`n8n_credentials update failed: ${error.message}`);
      await n8n.deleteCredential(old.n8n_credential_id);
    } else {
      const { error } = await db.from("n8n_credentials").insert({ user_id: userId, kind, social_account_id: accountId, n8n_credential_id: cred.id });
      if (error) throw new Error(`n8n_credentials insert failed: ${error.message}`);
    }
    report.push({ kind, name: cred.name, id: cred.id });
  }

  // 3. callback + webhook credentials: only when new secrets were generated or the row is missing
  const have = (k: string) => rows.some((r) => r.kind === k);
  if (rotate || !existingSecrets || !have("callback")) await replace("callback", `sp-${tag}-callback`, `Bearer ${callbackSecret}`, null);
  if (rotate || !existingSecrets || !have("webhook")) await replace("webhook", `sp-${tag}-webhook`, `Bearer ${webhookSecret}`, null);

  // 4. one credential per active Facebook account (always replaced: the page token may have been refreshed)
  const { data: accounts } = await db
    .from("social_accounts")
    .select("id, display_name, platform_account_id")
    .eq("user_id", userId)
    .eq("platform", "facebook")
    .eq("status", "active");
  for (const a of accounts ?? []) {
    const { data: sec } = await db.from("social_account_secrets").select("access_token_enc").eq("social_account_id", a.id).maybeSingle();
    if (!sec) {
      console.warn(`! skipping ${a.display_name ?? a.platform_account_id}: no stored token (reconnect it)`);
      continue;
    }
    const token = box.decrypt(sec.access_token_enc, `social-account:${a.id}`);
    await replace("social", `sp-${tag}-fb-${a.platform_account_id}`, `Bearer ${token}`, a.id);
  }

  // 5. cleanup credentials of accounts that are no longer active
  const activeIds = new Set((accounts ?? []).map((a) => a.id));
  for (const r of rows.filter((r) => r.kind === "social" && r.social_account_id && !activeIds.has(r.social_account_id))) {
    await n8n.deleteCredential(r.n8n_credential_id);
    await db.from("n8n_credentials").delete().eq("id", r.id);
    console.log(`removed credential of inactive account ${r.social_account_id}`);
  }

  console.log("\n=== Registered (no secrets printed) ===");
  console.log(`user:          ${email} (${userId})`);
  console.log(`webhook path:  ${webhookPath}`);
  console.log(`webhook URL:   ${env.N8N_BASE_URL.replace(/\/+$/, "")}/webhook/${webhookPath}`);
  console.log("credentials in n8n:");
  for (const c of report) console.log(`  - [${c.kind}] "${c.name}" (id ${c.id})`);
  if (!report.length) console.log("  (nothing changed)");
  console.log(`
=== Hand-wire the imported workflow (n8n/templates/README.md has details) ===
1. Import n8n/templates/phase2-facebook-text.json (Workflows > Import from file).
2. Webhook node: Path = ${webhookPath}; Credential for Header Auth = "sp-${tag}-webhook".
3. Nodes "Load job" and "Report result" / "Report no credential": Header Auth credential = "sp-${tag}-callback".
4. Node "Post to Page": Header Auth credential = "sp-${tag}-fb-<PAGE_ID>"; set the Page id in node "Is this Page?".
5. Replace APP_BASE_URL in the HTTP nodes' URLs with ${env.APP_BASE_URL} if you did not already.
6. Save and ACTIVATE the workflow (production webhook URL only works when active).
`);
}

main().catch((e) => {
  console.error(`Error: ${e instanceof Error ? e.message : "unknown error"}`);
  process.exit(1);
});
