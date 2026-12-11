/**
 * Operator tool: run the n8n reconcile (architecture C1) for one user or all users.
 *   pnpm n8n:reconcile -- --email <user email> [--force] [--rotate-secrets]
 *   pnpm n8n:reconcile -- --all [--force]
 * Use it for template upgrades (bump TEMPLATE_VERSION, then --all), repairs, or adopting a Phase 2 manual setup.
 *
 * TARGETS WHATEVER SUPABASE `.env.local` / THE PROCESS ENV POINTS AT (local OR hosted) and the n8n instance in
 * N8N_BASE_URL; both hosts are printed first. Real process env wins over `.env.local`, so for production run e.g.
 *   NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<hosted service role> \
 *     TOKEN_ENCRYPTION_KEY=<same as Vercel> APP_BASE_URL=https://social.brewthings.dev pnpm n8n:reconcile -- --all
 * TOKEN_ENCRYPTION_KEY(+_VERSION) and APP_BASE_URL must match Vercel (the backend decrypts what this writes and
 * the workflow calls APP_BASE_URL). Prints only non-secret information.
 */
import { config as loadEnv } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { parsePublicEnv, parseServerEnv } from "../src/lib/env";
import { createSecretBox } from "../src/lib/security/secret-box";
import { createN8nClient } from "../src/services/n8n/n8n-client";
import { reconcileWorkflowWith } from "../src/services/n8n/reconcile-core";
import type { Database } from "../src/types/database";

loadEnv({ path: ".env.local", quiet: true });

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const email = arg("email");
  const all = flag("all");
  if (!!email === all) throw new Error("Usage: pnpm n8n:reconcile -- (--email <user email> | --all) [--force] [--rotate-secrets]");

  const pub = parsePublicEnv(process.env);
  const env = parseServerEnv(process.env);
  if (!env.N8N_BASE_URL || !env.N8N_API_KEY) throw new Error("N8N_BASE_URL and N8N_API_KEY are required");
  console.log(`Supabase target: ${new URL(pub.NEXT_PUBLIC_SUPABASE_URL).host}`);
  console.log(`n8n target:      ${new URL(env.N8N_BASE_URL).host}`);
  console.log(`app base URL:    ${new URL(env.APP_BASE_URL).origin} (embedded in the workflows)`);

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

  let users: { id: string; email: string | null }[];
  if (email) {
    const { data } = await db.from("profiles").select("id, email").ilike("email", email).maybeSingle();
    if (!data) throw new Error(`No user with email ${email} in this Supabase project`);
    users = [data];
  } else {
    // Users that have, or should have, a workflow: any active Facebook account or an existing workflow row.
    const [{ data: accs }, { data: wfs }] = await Promise.all([
      db.from("social_accounts").select("user_id").eq("status", "active"),
      db.from("n8n_workflows").select("user_id"),
    ]);
    const ids = [...new Set([...(accs ?? []), ...(wfs ?? [])].map((r) => r.user_id))];
    const { data } = await db.from("profiles").select("id, email").in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
    users = data ?? [];
  }

  let failed = 0;
  for (const u of users) {
    try {
      const r = await reconcileWorkflowWith(
        { db, n8n, box, appBaseUrl: env.APP_BASE_URL, graphVersion: env.META_GRAPH_VERSION, keyVersion: env.TOKEN_ENCRYPTION_KEY_VERSION },
        u.id,
        { force: flag("force"), rotateSecrets: flag("rotate-secrets") },
      );
      console.log(`ok   ${u.email}: workflow ${r.workflowId} ${r.action}, ${r.accounts} account(s), +${r.credentialsCreated}/-${r.credentialsDeleted} credentials, webhook path ${r.webhookPath}`);
      for (const w of r.warnings) console.log(`     ! ${w}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${u.email}: ${e instanceof Error ? e.message : "unknown error"}`);
    }
  }
  console.log(`\nDone: ${users.length - failed} ok, ${failed} failed.`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(`Error: ${e instanceof Error ? e.message : "unknown error"}`);
  process.exit(1);
});
