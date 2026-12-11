"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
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
  let notice = "Account disconnected";
  try {
    const { n8nWarning } = await disconnectAccount(user.id, id.data);
    if (n8nWarning) notice += ` (warning: ${n8nWarning})`;
  } catch {
    redirect("/dashboard/social-accounts?error=" + enc("Could not disconnect account"));
  }
  revalidatePath("/dashboard/social-accounts");
  redirect("/dashboard/social-accounts?notice=" + enc(notice));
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
  revalidatePath("/dashboard/social-accounts");
  redirect("/dashboard/social-accounts?notice=" + enc(`Connected ${n} Page${n === 1 ? "" : "s"}`));
}
