import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env.server";
import { tryReconcile } from "@/services/n8n/reconcile";
import { disconnectThreadsByPlatformId } from "@/services/social/accounts";
import { verifySignedRequest } from "@/services/threads/signed-request";

export const dynamic = "force-dynamic";

/**
 * Threads "Delete callback URL" (data deletion request): verify signed_request, disconnect + wipe the account's stored
 * data, answer with the JSON Meta expects `{ url, confirmation_code }`.
 */
export async function POST(request: Request) {
  const env = getServerEnv();
  const form = await request.formData().catch(() => null);
  const verified = env.THREADS_APP_SECRET ? verifySignedRequest(String(form?.get("signed_request") ?? ""), env.THREADS_APP_SECRET) : null;
  if (!verified) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });
  try {
    const users = await disconnectThreadsByPlatformId(verified.user_id, true);
    for (const u of users) await tryReconcile(u);
  } catch {
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
  const code = randomUUID();
  return NextResponse.json({ url: `${env.APP_BASE_URL.replace(/\/+$/, "")}/api/social/threads/delete?code=${code}`, confirmation_code: code });
}

/** Status page target of the `url` above: deletion is synchronous, so it is always complete. */
export function GET() {
  return NextResponse.json({ status: "deleted" });
}
