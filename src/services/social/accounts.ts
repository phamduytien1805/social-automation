import "server-only";
import { encryptSecret, keyVersionOf } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { VIDEO_PERMISSION } from "@/services/meta/graph";
import type { ConnectPayload } from "./connect-sessions";

async function saveSecret(db: ReturnType<typeof createAdminClient>, userId: string, accountId: string, token: string) {
  const enc = encryptSecret(token, `social-account:${accountId}`);
  const { error } = await db
    .from("social_account_secrets")
    .upsert({ social_account_id: accountId, user_id: userId, access_token_enc: enc, key_version: keyVersionOf(enc) }, { onConflict: "social_account_id" });
  if (error) throw adminError("save account secret", error);
}

async function upsertAccount(
  db: ReturnType<typeof createAdminClient>,
  row: { user_id: string; platform: "facebook" | "instagram" | "threads"; platform_account_id: string; display_name: string; metadata: Record<string, unknown>; token_expires_at?: string | null },
): Promise<string> {
  const { data, error } = await db
    .from("social_accounts")
    .upsert(
      { ...row, status: "active", token_expires_at: row.token_expires_at ?? null, last_checked_at: new Date().toISOString(), metadata: row.metadata as never },
      { onConflict: "user_id,platform,platform_account_id" },
    )
    .select("id")
    .single();
  if (error || !data) throw adminError("save social account", error);
  return data.id;
}

/**
 * Upsert selected Pages and Instagram accounts (connect or reconnect) with their encrypted tokens.
 * An Instagram account (Instagram API with Facebook Login) uses its parent Page's access token as its own secret.
 * Re-connecting a Page also refreshes the token copy of its already-connected Instagram accounts.
 * Returns the number of Pages and Instagram accounts connected.
 */
export async function connectFacebookPages(userId: string, payload: ConnectPayload, pageIds: string[], instagramIds: string[] = []): Promise<{ pages: number; instagram: number }> {
  const db = createAdminClient();
  let pages = 0;
  for (const page of payload.pages.filter((p) => pageIds.includes(p.id))) {
    const id = await upsertAccount(db, {
      user_id: userId,
      platform: "facebook",
      platform_account_id: page.id,
      display_name: page.name,
      metadata: {
        tasks: page.tasks ?? [],
        instagram_business_account_id: page.instagram_business_account_id ?? null,
        // true/false when /me/permissions was readable at connect, null = unknown. false => "reconnect needed for video".
        can_publish_video: payload.granted_permissions ? payload.granted_permissions.includes(VIDEO_PERMISSION) : null,
      },
    });
    await saveSecret(db, userId, id, page.access_token);
    pages++;
    // refresh the token copy of IG accounts already linked to this Page
    const { data: linked } = await db.from("social_accounts").select("id").eq("user_id", userId).eq("platform", "instagram").eq("status", "active").contains("metadata", { parent_page_id: page.id });
    for (const l of linked ?? []) await saveSecret(db, userId, l.id, page.access_token);
  }
  let instagram = 0;
  for (const page of payload.pages) {
    const igId = page.instagram_business_account_id ?? null;
    if (!igId || !instagramIds.includes(igId)) continue;
    const id = await upsertAccount(db, {
      user_id: userId,
      platform: "instagram",
      platform_account_id: igId,
      display_name: page.instagram_username ? `@${page.instagram_username}` : `Instagram ${igId}`,
      metadata: { parent_page_id: page.id, parent_page_name: page.name, username: page.instagram_username ?? null, profile_picture_url: page.instagram_picture_url ?? null },
    });
    await saveSecret(db, userId, id, page.access_token);
    instagram++;
  }
  return { pages, instagram };
}

/**
 * Disconnect: status -> disconnected and drop the stored token. Never hard-deletes the account.
 * Disconnecting a Facebook Page also disconnects the Instagram accounts connected through it (they share its token).
 * The n8n credential and the workflow branch are removed by the reconcile the caller runs afterwards.
 */
export async function disconnectAccount(userId: string, accountId: string): Promise<{ alsoDisconnected: number }> {
  const db = createAdminClient();
  const { data: acc } = await db.from("social_accounts").select("id, platform, platform_account_id").eq("id", accountId).eq("user_id", userId).maybeSingle();
  if (!acc) throw new Error("Account not found");
  const ids = [acc.id];
  if (acc.platform === "facebook") {
    const { data: linked } = await db.from("social_accounts").select("id").eq("user_id", userId).eq("platform", "instagram").neq("status", "disconnected").contains("metadata", { parent_page_id: acc.platform_account_id });
    ids.push(...(linked ?? []).map((l) => l.id));
  }
  const { error: sErr } = await db.from("social_account_secrets").delete().in("social_account_id", ids);
  if (sErr) throw adminError("delete account secret", sErr);
  const { error } = await db.from("social_accounts").update({ status: "disconnected" }).in("id", ids);
  if (error) throw adminError("disconnect account", error);
  return { alsoDisconnected: ids.length - 1 };
}

/** Connect or reconnect a Threads account: upsert the account (token expiry set) + encrypted long-lived token. */
export async function connectThreadsAccount(
  userId: string,
  a: { threadsUserId: string; username: string | null; pictureUrl: string | null; token: string; expiresInSeconds: number },
): Promise<string> {
  const db = createAdminClient();
  const now = Date.now();
  const id = await upsertAccount(db, {
    user_id: userId,
    platform: "threads",
    platform_account_id: a.threadsUserId,
    display_name: a.username ? `@${a.username}` : `Threads ${a.threadsUserId}`,
    metadata: { username: a.username, profile_picture_url: a.pictureUrl, token_issued_at: new Date(now).toISOString() },
    token_expires_at: new Date(now + a.expiresInSeconds * 1000).toISOString(),
  });
  await saveSecret(db, userId, id, a.token);
  return id;
}

/**
 * Threads uninstall / data-deletion callbacks: disconnect every account (any user) with this Threads user id and drop
 * the token. `wipe` (deletion request) also clears the stored profile data. Returns the affected user ids (to reconcile).
 */
export async function disconnectThreadsByPlatformId(threadsUserId: string, wipe: boolean): Promise<string[]> {
  const db = createAdminClient();
  const { data: rows, error } = await db.from("social_accounts").select("id, user_id").eq("platform", "threads").eq("platform_account_id", threadsUserId);
  if (error) throw adminError("find threads accounts", error);
  if (!rows?.length) return [];
  const ids = rows.map((r) => r.id);
  const { error: sErr } = await db.from("social_account_secrets").delete().in("social_account_id", ids);
  if (sErr) throw adminError("delete threads secrets", sErr);
  const patch = wipe ? { status: "disconnected", display_name: "Threads account (deleted)", metadata: { deleted: true } as never, token_expires_at: null } : { status: "disconnected", token_expires_at: null };
  const { error: uErr } = await db.from("social_accounts").update(patch).in("id", ids);
  if (uErr) throw adminError("disconnect threads accounts", uErr);
  return [...new Set(rows.map((r) => r.user_id))];
}
