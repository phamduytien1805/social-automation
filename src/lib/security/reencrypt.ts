/**
 * Re-encrypt stored secrets with the CURRENT key version (key rotation). Pure of env / server-only: used by
 * `scripts/reencrypt-secrets.ts` and by tests. Dry run by default (`apply: false` writes nothing).
 *
 * Columns covered (every table that stores `v<version>:` ciphertext with a `key_version` column):
 *   social_account_secrets.access_token_enc  (aad `social-account:<social_account_id>`)
 *   n8n_workflow_secrets.webhook_secret_enc  (aad `webhook-secret:<user_id>`)
 *   n8n_workflow_secrets.callback_secret_enc (aad `callback-secret:<user_id>`)
 *   meta_user_tokens.token_enc               (aad `meta-user-token:<user_id>`)
 * `social_connect_sessions.payload_encrypted` is NOT migrated: rows are short-lived (minutes) and expire on their own.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { SecretBox } from "./secret-box";

export type ReencryptBox = Pick<SecretBox, "encrypt" | "decrypt" | "keyVersionOf">;

/** New ciphertext when `payload` is not on `currentVersion`, else null. Throws when it cannot be decrypted (missing old key). */
export function reencryptPayload(box: ReencryptBox, currentVersion: number, payload: string, aad: string): string | null {
  if (box.keyVersionOf(payload) === currentVersion) return null;
  return box.encrypt(box.decrypt(payload, aad), aad);
}

export interface ReencryptSummary {
  scanned: number;
  needed: number;
  updated: number;
  failed: { table: string; id: string; reason: string }[];
}

export async function reencryptAll(db: SupabaseClient<Database>, box: ReencryptBox, currentVersion: number, opts: { apply: boolean; userId?: string }): Promise<ReencryptSummary> {
  const out: ReencryptSummary = { scanned: 0, needed: 0, updated: 0, failed: [] };
  const fail = (table: string, id: string, e: unknown) => out.failed.push({ table, id, reason: e instanceof Error ? e.message : "error" });

  const accQ = db.from("social_account_secrets").select("social_account_id, access_token_enc");
  const { data: accs, error: aErr } = await (opts.userId ? accQ.eq("user_id", opts.userId) : accQ);
  if (aErr) throw new Error(`load social_account_secrets failed (${aErr.code ?? "no code"})`);
  for (const r of accs ?? []) {
    out.scanned++;
    try {
      const next = reencryptPayload(box, currentVersion, r.access_token_enc, `social-account:${r.social_account_id}`);
      if (!next) continue;
      out.needed++;
      if (!opts.apply) continue;
      const { error } = await db.from("social_account_secrets").update({ access_token_enc: next, key_version: currentVersion }).eq("social_account_id", r.social_account_id);
      if (error) throw new Error(`update failed (${error.code ?? "no code"})`);
      out.updated++;
    } catch (e) {
      fail("social_account_secrets", r.social_account_id, e);
    }
  }

  const wfQ = db.from("n8n_workflow_secrets").select("user_id, webhook_secret_enc, callback_secret_enc");
  const { data: wfs, error: wErr } = await (opts.userId ? wfQ.eq("user_id", opts.userId) : wfQ);
  if (wErr) throw new Error(`load n8n_workflow_secrets failed (${wErr.code ?? "no code"})`);
  for (const r of wfs ?? []) {
    out.scanned++;
    try {
      const w = reencryptPayload(box, currentVersion, r.webhook_secret_enc, `webhook-secret:${r.user_id}`);
      const c = reencryptPayload(box, currentVersion, r.callback_secret_enc, `callback-secret:${r.user_id}`);
      if (!w && !c) continue;
      out.needed++;
      if (!opts.apply) continue;
      // Both columns share one key_version, so migrate them together (re-encrypt the one that was already current as well).
      const webhook = w ?? box.encrypt(box.decrypt(r.webhook_secret_enc, `webhook-secret:${r.user_id}`), `webhook-secret:${r.user_id}`);
      const callback = c ?? box.encrypt(box.decrypt(r.callback_secret_enc, `callback-secret:${r.user_id}`), `callback-secret:${r.user_id}`);
      const { error } = await db.from("n8n_workflow_secrets").update({ webhook_secret_enc: webhook, callback_secret_enc: callback, key_version: currentVersion }).eq("user_id", r.user_id);
      if (error) throw new Error(`update failed (${error.code ?? "no code"})`);
      out.updated++;
    } catch (e) {
      fail("n8n_workflow_secrets", r.user_id, e);
    }
  }

  const tkQ = db.from("meta_user_tokens").select("user_id, token_enc");
  const { data: tks, error: tErr } = await (opts.userId ? tkQ.eq("user_id", opts.userId) : tkQ);
  if (tErr) throw new Error(`load meta_user_tokens failed (${tErr.code ?? "no code"})`);
  for (const r of tks ?? []) {
    out.scanned++;
    try {
      const next = reencryptPayload(box, currentVersion, r.token_enc, `meta-user-token:${r.user_id}`);
      if (!next) continue;
      out.needed++;
      if (!opts.apply) continue;
      const { error } = await db.from("meta_user_tokens").update({ token_enc: next, key_version: currentVersion }).eq("user_id", r.user_id);
      if (error) throw new Error(`update failed (${error.code ?? "no code"})`);
      out.updated++;
    } catch (e) {
      fail("meta_user_tokens", r.user_id, e);
    }
  }
  return out;
}
