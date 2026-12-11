import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";

const payloadSchema = z.object({
  pages: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      access_token: z.string(),
      tasks: z.array(z.string()).default([]),
      instagram_business_account_id: z.string().nullable().default(null),
      instagram_username: z.string().nullable().default(null),
      instagram_picture_url: z.string().nullable().default(null),
    }),
  ),
  /** Permissions granted at connect time (`/me/permissions`); null/absent = could not be read. */
  granted_permissions: z.array(z.string()).nullable().default(null),
});
export type ConnectPayload = z.input<typeof payloadSchema>;
type ParsedPayload = z.output<typeof payloadSchema>;

const aad = (id: string) => `connect-session:${id}`;

export async function createConnectSession(userId: string, payload: ConnectPayload): Promise<string> {
  const id = randomUUID();
  const { error } = await createAdminClient()
    .from("social_connect_sessions")
    .insert({ id, user_id: userId, provider: "facebook", payload_encrypted: encryptSecret(JSON.stringify(payload), aad(id)) });
  if (error) throw adminError("store connect session", error);
  return id;
}

/** Returns null when missing, expired, or not owned by `userId`. */
export async function loadConnectSession(userId: string, id: string): Promise<ParsedPayload | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await createAdminClient()
    .from("social_connect_sessions")
    .select("payload_encrypted, expires_at")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) adminError("load connect session", error);
  if (!data || new Date(data.expires_at).getTime() < Date.now()) return null;
  try {
    return payloadSchema.parse(JSON.parse(decryptSecret(data.payload_encrypted, aad(id))));
  } catch {
    return null;
  }
}

export async function deleteConnectSession(userId: string, id: string): Promise<void> {
  const { error } = await createAdminClient().from("social_connect_sessions").delete().eq("id", id).eq("user_id", userId);
  if (error) adminError("delete connect session", error);
}

/** Housekeeping: drop this user's expired sessions. */
export async function purgeExpiredConnectSessions(userId: string): Promise<void> {
  const { error } = await createAdminClient().from("social_connect_sessions").delete().eq("user_id", userId).lt("expires_at", new Date().toISOString());
  if (error) adminError("purge connect sessions", error);
}
