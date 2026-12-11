import { log } from "@/lib/log";
import { redactString } from "@/lib/redact";
/**
 * Threads long-lived tokens last 60 days and can be refreshed once they are >= 24 h old and not yet expired.
 * Dependency-injected (pure of server-only) so it is testable; `refresh.server.ts` wires env.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SecretBox } from "@/lib/security/secret-box";
import type { Database } from "@/types/database";
import { createThreadsClient, ThreadsError } from "./threads";

export const REFRESH_WINDOW_MS = 7 * 24 * 3600 * 1000;
export const MIN_TOKEN_AGE_MS = 24 * 3600 * 1000;

export interface RefreshDeps {
  db: SupabaseClient<Database>;
  box: Pick<SecretBox, "encrypt" | "decrypt" | "keyVersionOf">;
  client: Pick<ReturnType<typeof createThreadsClient>, "refreshToken">;
  reconcile: (userId: string) => Promise<unknown>;
  now?: () => number;
}

export interface RefreshSummary {
  checked: number;
  refreshed: number;
  needsReconnect: number;
  skipped: number;
  reconciledUsers: number;
}

/** Eligible = active, expires within 7 days (or is already expired -> reconnect), issued at least 24 h ago. */
export async function refreshThreadsTokensWith(deps: RefreshDeps): Promise<RefreshSummary> {
  const { db, box } = deps;
  const now = (deps.now ?? Date.now)();
  const sum: RefreshSummary = { checked: 0, refreshed: 0, needsReconnect: 0, skipped: 0, reconciledUsers: 0 };
  const { data: rows, error } = await db
    .from("social_accounts")
    .select("id, user_id, token_expires_at, metadata, created_at")
    .eq("platform", "threads")
    .eq("status", "active")
    .not("token_expires_at", "is", null)
    .lte("token_expires_at", new Date(now + REFRESH_WINDOW_MS).toISOString());
  if (error) throw new Error(`load threads accounts failed (${error.code}): ${error.message}`);
  const changedUsers = new Set<string>();

  const markReconnect = async (id: string, userId: string, meta: Record<string, unknown>, message: string) => {
    await db.from("social_accounts").update({ status: "needs_reconnect", metadata: { ...meta, status_message: redactString(message) } as never }).eq("id", id);
    await db.from("social_account_secrets").delete().eq("social_account_id", id);
    changedUsers.add(userId);
    sum.needsReconnect++;
  };

  for (const a of rows ?? []) {
    sum.checked++;
    const meta = (a.metadata ?? {}) as Record<string, unknown>;
    const issued = typeof meta.token_issued_at === "string" ? Date.parse(meta.token_issued_at) : Date.parse(a.created_at);
    const expires = Date.parse(a.token_expires_at!);
    if (expires <= now) {
      await markReconnect(a.id, a.user_id, meta, "Your Threads connection expired. Reconnect to keep publishing.");
      continue;
    }
    if (now - issued < MIN_TOKEN_AGE_MS) {
      sum.skipped++; // too fresh; the next daily run picks it up
      continue;
    }
    const { data: sec } = await db.from("social_account_secrets").select("access_token_enc").eq("social_account_id", a.id).maybeSingle();
    if (!sec) {
      await markReconnect(a.id, a.user_id, meta, "Threads token is missing. Reconnect this account.");
      continue;
    }
    try {
      const old = box.decrypt(sec.access_token_enc, `social-account:${a.id}`);
      const fresh = await deps.client.refreshToken(old);
      const enc = box.encrypt(fresh.token, `social-account:${a.id}`);
      const { error: sErr } = await db.from("social_account_secrets").update({ access_token_enc: enc, key_version: box.keyVersionOf(enc) }).eq("social_account_id", a.id);
      if (sErr) throw new Error(`save token failed (${sErr.code})`);
      const { status_message: _drop, ...rest } = meta;
      void _drop;
      await db
        .from("social_accounts")
        .update({ token_expires_at: new Date(now + fresh.expiresIn * 1000).toISOString(), last_checked_at: new Date(now).toISOString(), metadata: { ...rest, token_issued_at: new Date(now).toISOString() } as never })
        .eq("id", a.id);
      changedUsers.add(a.user_id);
      sum.refreshed++;
    } catch (e) {
      // A network blip must not disconnect the account while the token is still valid; only a Threads rejection does.
      if (e instanceof ThreadsError && e.status !== undefined) {
        await markReconnect(a.id, a.user_id, meta, `Threads refused to refresh the token (${e.message}). Reconnect this account.`);
      } else {
        sum.skipped++;
      }
    }
  }

  for (const u of changedUsers) {
    try {
      await deps.reconcile(u);
      sum.reconciledUsers++;
    } catch (e) {
      log.error("[threads-refresh] reconcile failed:", e instanceof Error ? e.message : "unknown");
    }
  }
  return sum;
}
