import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import type { Database } from "@/types/database";

// Defaults are the well-known local-stack demo keys (never valid against a hosted project).
export const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
export const ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
export const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

export type Db = SupabaseClient<Database>;
const opts = { auth: { autoRefreshToken: false, persistSession: false } };

export const admin = (): Db => createClient<Database>(URL_, SERVICE_KEY, opts);
export const anon = (): Db => createClient<Database>(URL_, ANON_KEY, opts);

export async function stackIsUp(): Promise<boolean> {
  try {
    const r = await fetch(`${URL_}/auth/v1/health`, { signal: AbortSignal.timeout(2000), headers: { apikey: ANON_KEY } });
    return r.ok;
  } catch {
    return false;
  }
}

export interface TestUser {
  id: string;
  email: string;
  client: Db;
}

export async function createTestUser(label: string, metadata: Record<string, string> = {}): Promise<TestUser> {
  const email = `rls-${label}-${randomUUID()}@example.test`;
  // No password: production blocks password sessions (Phase 7 Auth hook), so tests sign in like the app does,
  // with an email OTP: admin generateLink (no email sent) + verifyOtp.
  const { data, error } = await admin().auth.admin.createUser({ email, email_confirm: true, user_metadata: metadata });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  const client = await signInWithOtp(email);
  return { id: data.user.id, email, client };
}

/** Magic-link style sign-in without sending email: generateLink -> verifyOtp(token_hash). Returns a signed-in anon client. */
export async function signInWithOtp(email: string): Promise<Db> {
  const { data: link, error } = await admin().auth.admin.generateLink({ type: "magiclink", email });
  if (error || !link.properties?.hashed_token) throw error ?? new Error("generateLink failed");
  const client = anon();
  const { error: vErr } = await client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" });
  if (vErr) throw vErr;
  return client;
}

export async function deleteTestUser(id: string) {
  await admin().auth.admin.deleteUser(id);
}
