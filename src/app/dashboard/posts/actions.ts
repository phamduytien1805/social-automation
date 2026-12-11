"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { createClient } from "@/lib/supabase/server";
import { dispatchToN8n } from "@/services/publishing/dispatch";

export type QuickPostState = { error?: string; message?: string };

const schema = z.object({
  caption: z.string().trim().min(1, "Write something to post").max(5000, "Caption is too long"),
  accountIds: z.array(z.uuid()).min(1, "Select at least one Page").max(20),
});

export async function createQuickPost(_prev: QuickPostState, formData: FormData): Promise<QuickPostState> {
  const parsed = schema.safeParse({ caption: formData.get("caption") ?? "", accountIds: formData.getAll("account_id") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const db = createAdminClient();
  const { data: accounts } = await db
    .from("social_accounts")
    .select("id, platform")
    .eq("user_id", user.id)
    .eq("status", "active")
    .eq("platform", "facebook")
    .in("id", parsed.data.accountIds);
  if (!accounts || accounts.length !== new Set(parsed.data.accountIds).size) return { error: "Some selected Pages are not active" };

  const { data: post, error: pErr } = await db.from("posts").insert({ user_id: user.id, caption: parsed.data.caption }).select("id").single();
  if (pErr || !post) {
    adminError("create post", pErr);
    return { error: "Could not create the post" };
  }

  const dispatchId = randomUUID();
  const now = new Date().toISOString();
  const { error: tErr } = await db.from("post_targets").insert(
    accounts.map((a) => ({
      post_id: post.id,
      user_id: user.id,
      social_account_id: a.id,
      platform: a.platform,
      status: "queued",
      due_at: now,
      dispatch_id: dispatchId,
    })),
  );
  if (tErr) {
    adminError("queue post targets", tErr);
    return { error: "Could not queue the post" };
  }
  await db.rpc("recompute_post_status", { p_post_id: post.id });

  const result = await dispatchToN8n(user.id, dispatchId);
  revalidatePath("/dashboard/posts");
  return result.ok ? { message: "Post sent to n8n. Refresh in a few seconds to see the result." } : { error: result.error };
}
