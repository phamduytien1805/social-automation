import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { createThreadsClient } from "./threads";

export function getThreadsClient() {
  const env = getServerEnv();
  if (!env.THREADS_APP_ID || !env.THREADS_APP_SECRET) throw new Error("Threads app is not configured: set THREADS_APP_ID and THREADS_APP_SECRET");
  const cfg = { appId: env.THREADS_APP_ID, appSecret: env.THREADS_APP_SECRET };
  return { cfg, client: createThreadsClient(cfg), redirectUri: `${env.APP_BASE_URL.replace(/\/+$/, "")}/api/social/threads/callback` };
}
