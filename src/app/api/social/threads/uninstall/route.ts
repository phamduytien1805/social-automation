import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env.server";
import { tryReconcile } from "@/services/n8n/reconcile";
import { disconnectThreadsByPlatformId } from "@/services/social/accounts";
import { verifySignedRequest } from "@/services/threads/signed-request";

export const dynamic = "force-dynamic";

/** Threads "Uninstall callback URL": Meta POSTs form field `signed_request` when a user removes the app. */
export async function POST(request: Request) {
  const secret = getServerEnv().THREADS_APP_SECRET;
  const form = await request.formData().catch(() => null);
  const verified = secret ? verifySignedRequest(String(form?.get("signed_request") ?? ""), secret) : null;
  if (!verified) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  try {
    const users = await disconnectThreadsByPlatformId(verified.user_id, false);
    for (const u of users) await tryReconcile(u);
  } catch {
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
