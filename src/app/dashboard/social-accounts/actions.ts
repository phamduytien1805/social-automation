"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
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
const msgs = () => getTranslations("msg");

export async function disconnectAccountAction(formData: FormData) {
  const user = await requireUser();
  const t = await msgs();
  const id = z.uuid().safeParse(formData.get("account_id"));
  if (!id.success) redirect("/dashboard/social-accounts?error=" + enc(t("accountInvalid")));
  let also = 0;
  try {
    also = (await disconnectAccount(user.id, id.data)).alsoDisconnected;
  } catch {
    redirect("/dashboard/social-accounts?error=" + enc(t("accountDisconnectFailed")));
  }
  // The disconnect is saved either way; reconcile removes the branch + credential (failure is retried automatically).
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  redirect("/dashboard/social-accounts?notice=" + enc(t("accountDisconnected") + (also ? ` ${t("accountDisconnectedLinked", { n: also })}` : "") + (setup.ok ? "" : `. ${t("setupFailedRetrying")}`)));
}

const connectSchema = z.object({ session: z.uuid(), pageIds: z.array(z.string().min(1).max(64)).max(100), igIds: z.array(z.string().min(1).max(64)).max(100) });

export async function connectPagesAction(formData: FormData) {
  const user = await requireUser();
  const t = await msgs();
  const parsed = connectSchema.safeParse({ session: formData.get("session"), pageIds: formData.getAll("page_id"), igIds: formData.getAll("ig_id") });
  if (!parsed.success || parsed.data.pageIds.length + parsed.data.igIds.length === 0) redirect("/dashboard/social-accounts?error=" + enc(t("selectOnePage")));
  const payload = await loadConnectSession(user.id, parsed.data.session);
  if (!payload) redirect("/dashboard/social-accounts?error=" + enc(t("connectSessionExpired")));
  let n = { pages: 0, instagram: 0 };
  try {
    n = await connectFacebookPages(user.id, payload, parsed.data.pageIds, parsed.data.igIds);
    await deleteConnectSession(user.id, parsed.data.session);
  } catch {
    redirect("/dashboard/social-accounts?error=" + enc(t("couldNotSavePages")));
  }
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  const connected = [n.pages ? t("connectedPages", { n: n.pages }) : "", n.instagram ? t("connectedInstagram", { n: n.instagram }) : ""].filter(Boolean).join(t("connectedAnd"));
  const connectedMsg = t("connected", { parts: connected });
  redirect("/dashboard/social-accounts?notice=" + enc(`${connectedMsg}. ${setup.ok ? t("publishingReady") : t("setupFailedRetrying")}`));
}

/** "Retry setup" button: runs reconcile on demand. */
export async function retrySetupAction() {
  const user = await requireUser();
  const t = await msgs();
  const setup = await tryReconcile(user.id);
  revalidatePath("/dashboard/social-accounts");
  if (setup.ok) redirect("/dashboard/social-accounts?notice=" + enc(t("publishingReady")));
  redirect("/dashboard/social-accounts?error=" + enc(t("setupFailedSeeBelow")));
}
