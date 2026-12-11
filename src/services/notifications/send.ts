/**
 * Notification sender. Dependency-injected (db, transport, recipient lookup) so it is testable with a mocked transport;
 * `process.server.ts` wires env. Rules: at most one digest e-mail per user per 15 minutes (enforced inside the
 * claim_notification_batches RPC), failures back off exponentially (RPC finish_notifications), tokens never included.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { log } from "@/lib/log";
import { redactString } from "@/lib/redact";
import type { Database } from "@/types/database";
import { buildDigest, type OutboxEvent } from "./digest";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

export interface SendDeps {
  db: SupabaseClient<Database>;
  /** null = SMTP not configured: nothing is claimed or sent. */
  transport: MailTransport | null;
  appBaseUrl: string;
  /** The user's auth email, or null when unknown. */
  recipientOf: (userId: string) => Promise<string | null>;
  maxUsers?: number;
}

export interface SendSummary {
  users: number;
  sent: number;
  failed: number;
  skipped: boolean;
}

let warnedNoSmtp = false;
/** Test hook. */
export function resetNoSmtpWarning() {
  warnedNoSmtp = false;
}

export async function sendPendingNotifications(deps: SendDeps): Promise<SendSummary> {
  const summary: SendSummary = { users: 0, sent: 0, failed: 0, skipped: false };
  if (!deps.transport) {
    summary.skipped = true;
    if (!warnedNoSmtp) {
      warnedNoSmtp = true;
      log.info("[notifications] SMTP is not configured (SMTP_HOST/PORT/USER/PASS/FROM): e-mail alerts are disabled, the in-app banner still works");
    }
    return summary;
  }
  const { data, error } = await deps.db.rpc("claim_notification_batches", { p_max_users: deps.maxUsers ?? 50 });
  if (error) throw new Error(`claim notifications failed (${error.code})`);

  const byUser = new Map<string, OutboxEvent[]>();
  for (const r of data ?? []) {
    const list = byUser.get(r.user_id) ?? [];
    list.push({ id: r.id, kind: r.kind, payload: (r.payload ?? {}) as Record<string, unknown>, created_at: r.created_at });
    byUser.set(r.user_id, list);
  }
  summary.users = byUser.size;

  for (const [userId, events] of byUser) {
    const ids = events.map((e) => e.id);
    try {
      const to = await deps.recipientOf(userId);
      if (!to) throw new Error("no recipient email");
      const digest = buildDigest(events, deps.appBaseUrl);
      await deps.transport.send({ to, ...digest });
      await deps.db.rpc("finish_notifications", { p_ids: ids, p_ok: true });
      summary.sent++;
    } catch (e) {
      summary.failed++;
      const msg = redactString(e instanceof Error ? e.message : "send failed");
      log.error("[notifications] digest failed:", msg);
      await deps.db.rpc("finish_notifications", { p_ids: ids, p_ok: false, p_error: msg });
    }
  }
  return summary;
}
