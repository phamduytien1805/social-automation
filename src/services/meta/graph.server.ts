import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { createGraphClient } from "./graph";

export function getGraphClient() {
  const env = getServerEnv();
  if (!env.META_APP_ID || !env.META_APP_SECRET) throw new Error("Meta app is not configured: set META_APP_ID and META_APP_SECRET");
  const cfg = {
    appId: env.META_APP_ID,
    appSecret: env.META_APP_SECRET,
    version: env.META_GRAPH_VERSION,
    connectConfigId: env.META_CONNECT_CONFIG_ID,
  };
  return { cfg, client: createGraphClient(cfg), redirectUri: `${env.APP_BASE_URL.replace(/\/+$/, "")}/api/social/facebook/callback` };
}
