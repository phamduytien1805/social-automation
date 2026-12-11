/**
 * Operator tool: re-encrypt stored secrets with the CURRENT encryption key (key rotation, audit P2-16).
 *   pnpm exec tsx scripts/reencrypt-secrets.ts            dry run (default): counts rows still on an old key version
 *   pnpm exec tsx scripts/reencrypt-secrets.ts --apply    performs the update
 *   (also: pnpm secrets:reencrypt; add --user <uuid> to limit to one user)
 *
 * Needs the whole keyring: TOKEN_ENCRYPTION_KEY (+ _VERSION) = the NEW key and TOKEN_ENCRYPTION_KEY_V<old> = each old key
 * still in use (see .env.example). TARGETS WHATEVER SUPABASE `.env.local` / THE PROCESS ENV POINTS AT; the host is
 * printed first. Prints counts and ids only, never secret values. Safe to re-run.
 */
import { config as loadEnv } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { parsePublicEnv, parseServerEnv } from "../src/lib/env";
import { keyringFromEnv } from "../src/lib/security/keyring";
import { reencryptAll } from "../src/lib/security/reencrypt";
import { createSecretBox } from "../src/lib/security/secret-box";
import { safeErrorMessage } from "../src/lib/redact";
import type { Database } from "../src/types/database";

loadEnv({ path: ".env.local", quiet: true });

async function main() {
  const apply = process.argv.includes("--apply");
  const pub = parsePublicEnv(process.env);
  const env = parseServerEnv(process.env);
  const ring = keyringFromEnv(process.env);
  console.log(`Supabase target: ${new URL(pub.NEXT_PUBLIC_SUPABASE_URL).host}`);
  console.log(`Current key version: ${ring.currentVersion}; keys available for versions: ${Object.keys(ring.keys).join(", ")}`);
  console.log(apply ? "Mode: APPLY (rows will be updated)" : "Mode: dry run (nothing is written; pass --apply to update)");
  const db = createClient<Database>(pub.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const s = await reencryptAll(db, createSecretBox(ring), ring.currentVersion, { apply, userId: process.argv.includes("--user") ? process.argv[process.argv.indexOf("--user") + 1] : undefined });
  console.log(`scanned ${s.scanned}, on an old key ${s.needed}, updated ${s.updated}, failed ${s.failed.length}`);
  for (const f of s.failed) console.log(`FAIL ${f.table} ${f.id}: ${f.reason}`);
  if (s.failed.length) process.exitCode = 1;
  else if (!apply && s.needed) console.log("Re-run with --apply to migrate them.");
}

main().catch((e) => {
  console.error(safeErrorMessage(e));
  process.exit(1);
});
