import "server-only";
import { encryptSecret, keyVersionOf } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { getN8nClient } from "@/services/n8n/get-client";
import type { ConnectPayload } from "./connect-sessions";

/** Upsert selected Pages (connect or reconnect) with their encrypted page tokens. Returns count connected. */
export async function connectFacebookPages(userId: string, payload: ConnectPayload, pageIds: string[]): Promise<number> {
  const db = createAdminClient();
  let n = 0;
  for (const page of payload.pages.filter((p) => pageIds.includes(p.id))) {
    const { data: acc, error } = await db
      .from("social_accounts")
      .upsert(
        {
          user_id: userId,
          platform: "facebook",
          platform_account_id: page.id,
          display_name: page.name,
          status: "active",
          token_expires_at: null, // Page tokens from a long-lived user token do not expire
          last_checked_at: new Date().toISOString(),
          metadata: { tasks: page.tasks, instagram_business_account_id: page.instagram_business_account_id },
        },
        { onConflict: "user_id,platform,platform_account_id" },
      )
      .select("id")
      .single();
    if (error || !acc) throw new Error("Could not save account");
    const enc = encryptSecret(page.access_token, `social-account:${acc.id}`);
    const { error: sErr } = await db
      .from("social_account_secrets")
      .upsert({ social_account_id: acc.id, user_id: userId, access_token_enc: enc, key_version: keyVersionOf(enc) }, { onConflict: "social_account_id" });
    if (sErr) throw new Error("Could not save account secret");
    n++;
  }
  return n;
}

/** Disconnect: status -> disconnected, drop the secret, drop the n8n credential if any. Never hard-deletes the account. */
export async function disconnectAccount(userId: string, accountId: string): Promise<{ n8nWarning?: string }> {
  const db = createAdminClient();
  const { data: acc } = await db.from("social_accounts").select("id").eq("id", accountId).eq("user_id", userId).maybeSingle();
  if (!acc) throw new Error("Account not found");
  await db.from("social_account_secrets").delete().eq("social_account_id", acc.id);
  await db.from("social_accounts").update({ status: "disconnected" }).eq("id", acc.id);

  let n8nWarning: string | undefined;
  const { data: cred } = await db.from("n8n_credentials").select("id, n8n_credential_id").eq("social_account_id", acc.id).maybeSingle();
  if (cred) {
    try {
      await getN8nClient().deleteCredential(cred.n8n_credential_id);
      await db.from("n8n_credentials").delete().eq("id", cred.id);
    } catch (e) {
      n8nWarning = e instanceof Error ? e.message : "Could not delete the n8n credential";
    }
  }
  return { n8nWarning };
}
