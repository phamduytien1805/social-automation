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
  let also = 0;
  try {
    also = (await disconnectAccount(user.id, id.data)).alsoDisconnected;
  } catch {
    redirect("/dashboard/social-accounts?error=" + enc("Could not disconnect account"));
  }
  // The disconnect is saved either way; reconcile removes the branch + credential (failure is retried automatically).
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  redirect("/dashboard/social-accounts?notice=" + enc("Account disconnected" + (also ? ` (and ${also} linked Instagram account${also === 1 ? "" : "s"})` : "") + (setup.ok ? "" : ". Publishing setup failed, retrying automatically.")));
}

const connectSchema = z.object({ session: z.uuid(), pageIds: z.array(z.string().min(1).max(64)).max(100), igIds: z.array(z.string().min(1).max(64)).max(100) });

export async function connectPagesAction(formData: FormData) {
  const user = await requireUser();
  const parsed = connectSchema.safeParse({ session: formData.get("session"), pageIds: formData.getAll("page_id"), igIds: formData.getAll("ig_id") });
  if (!parsed.success || parsed.data.pageIds.length + parsed.data.igIds.length === 0) redirect("/dashboard/social-accounts?error=" + enc("Select at least one Page or Instagram account"));
  const payload = await loadConnectSession(user.id, parsed.data.session);
  if (!payload) redirect("/dashboard/social-accounts?error=" + enc("Connection session expired. Please connect again."));
  let n = { pages: 0, instagram: 0 };
  try {
    n = await connectFacebookPages(user.id, payload, parsed.data.pageIds, parsed.data.igIds);
    await deleteConnectSession(user.id, parsed.data.session);
  } catch {
    redirect("/dashboard/social-accounts?error=" + enc("Could not save the selected Pages"));
  }
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  const connected = [n.pages ? `${n.pages} Page${n.pages === 1 ? "" : "s"}` : "", n.instagram ? `${n.instagram} Instagram account${n.instagram === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  const connectedMsg = `Connected ${connected}`;
  redirect("/dashboard/social-accounts?notice=" + enc(connectedMsg + (setup.ok ? ". Publishing is ready." : ". Publishing setup failed, retrying automatically.")));
}

/** "Retry setup" button: runs reconcile on demand. */
export async function retrySetupAction() {
  const user = await requireUser();
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  if (setup.ok) redirect("/dashboard/social-accounts?notice=" + enc("Publishing is ready."));
  redirect("/dashboard/social-accounts?error=" + enc("Publishing setup failed. See the details below, then retry."));
}
