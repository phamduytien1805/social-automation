import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getN8nClient } from "@/services/n8n/get-client";
import { deleteAccountWith, type DeleteAccountResult } from "./delete-account";

export async function deleteAccount(userId: string): Promise<DeleteAccountResult> {
  let n8n = null;
  try {
    n8n = getN8nClient();
  } catch {
    n8n = null; // not configured: only an error if this user actually has n8n resources (checked inside)
  }
  return deleteAccountWith({ db: createAdminClient(), n8n }, userId);
}
