import "server-only";
import { decryptSecret, encryptSecret, keyVersionOf } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";

/**
 * The long-lived Facebook USER token, stored at Facebook connect as the fallback credential for place search ONLY.
 * Table `meta_user_tokens` is service-role only. The token is never put in a dispatch payload, a log line or a response.
 */
const aad = (userId: string) => `meta-user-token:${userId}`;

export async function saveMetaUserToken(userId: string, token: string, expiresInSeconds: number | null): Promise<void> {
  const enc = encryptSecret(token, aad(userId));
  const { error } = await createAdminClient()
    .from("meta_user_tokens")
    .upsert(
      {
        user_id: userId,
        token_enc: enc,
        key_version: keyVersionOf(enc),
        expires_at: expiresInSeconds ? new Date(Date.now() + expiresInSeconds * 1000).toISOString() : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  if (error) throw adminError("save meta user token", error);
}

/** The decrypted token, or null when none is stored, it expired, or it cannot be decrypted. */
export async function loadMetaUserToken(userId: string): Promise<string | null> {
  const { data, error } = await createAdminClient().from("meta_user_tokens").select("token_enc, expires_at").eq("user_id", userId).maybeSingle();
  if (error) throw adminError("load meta user token", error);
  if (!data) return null;
  if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) return null;
  try {
    return decryptSecret(data.token_enc, aad(userId));
  } catch {
    return null;
  }
}
