"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { tryReconcile } from "@/services/n8n/reconcile";
import { disconnectAccount, connectFacebookPages } from "@/services/social/accounts";
import { deleteConnectSession, loadConnectSession } from "@/services/social/connect-sessions";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return user;
}

const enc = encodeURIComponent;

export async function disconnectAccountAction(formData: FormData) {
  const user = await requireUser();
  const id = z.uuid().safeParse(formData.get("account_id"));
  if (!id.success) redirect("/dashboard/social-accounts?error=" + enc("Invalid account"));
  try {
    await disconnectAccount(user.id, id.data);
  } catch {
    redirect("/dashboard/social-accounts?error=" + enc("Could not disconnect account"));
  }
  // The disconnect is saved either way; reconcile removes the branch + credential (failure is retried automatically).
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  redirect("/dashboard/social-accounts?notice=" + enc("Account disconnected" + (setup.ok ? "" : ". Publishing setup failed, retrying automatically.")));
}

const connectSchema = z.object({ session: z.uuid(), pageIds: z.array(z.string().min(1).max(64)).min(1).max(100) });

export async function connectPagesAction(formData: FormData) {
  const user = await requireUser();
  const parsed = connectSchema.safeParse({ session: formData.get("session"), pageIds: formData.getAll("page_id") });
  if (!parsed.success) redirect("/dashboard/social-accounts?error=" + enc("Select at least one Page"));
  const payload = await loadConnectSession(user.id, parsed.data.session);
  if (!payload) redirect("/dashboard/social-accounts?error=" + enc("Connection session expired. Please connect again."));
  let n = 0;
  try {
    n = await connectFacebookPages(user.id, payload, parsed.data.pageIds);
    await deleteConnectSession(user.id, parsed.data.session);
  } catch {
    redirect("/dashboard/social-accounts?error=" + enc("Could not save the selected Pages"));
  }
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  const connected = `Connected ${n} Page${n === 1 ? "" : "s"}`;
  redirect("/dashboard/social-accounts?notice=" + enc(connected + (setup.ok ? ". Publishing is ready." : ". Publishing setup failed, retrying automatically.")));
}

/** "Retry setup" button: runs reconcile on demand. */
export async function retrySetupAction() {
  const user = await requireUser();
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  if (setup.ok) redirect("/dashboard/social-accounts?notice=" + enc("Publishing is ready."));
  redirect("/dashboard/social-accounts?error=" + enc("Publishing setup failed. See the details below, then retry."));
}
