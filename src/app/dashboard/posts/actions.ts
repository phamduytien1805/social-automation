"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAndPublishPost } from "@/services/publishing/create-post";

export type QuickPostState = { error?: string; message?: string };

export async function createQuickPost(_prev: QuickPostState, formData: FormData): Promise<QuickPostState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const media = formData.get("media_id");
  const result = await createAndPublishPost(user.id, {
    caption: String(formData.get("caption") ?? ""),
    accountIds: formData.getAll("account_id").map(String),
    mediaId: typeof media === "string" && media ? media : null,
  });
  revalidatePath("/dashboard/posts");
  if (!result.ok) return { error: result.error };
  return result.dispatch.ok ? { message: "Post sent to n8n. Refresh in a few seconds to see the result." } : { error: result.dispatch.error };
}
