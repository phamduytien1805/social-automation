import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { createN8nClient, type N8nClient } from "./n8n-client";

/** n8n client from env. Throws a clear error when n8n is not configured. */
export function getN8nClient(): N8nClient {
  const env = getServerEnv();
  if (!env.N8N_BASE_URL || !env.N8N_API_KEY) throw new Error("n8n is not configured: set N8N_BASE_URL and N8N_API_KEY");
  const basicAuth =
    env.N8N_BASIC_AUTH_USER && env.N8N_BASIC_AUTH_PASSWORD
      ? { user: env.N8N_BASIC_AUTH_USER, password: env.N8N_BASIC_AUTH_PASSWORD }
      : undefined;
  return createN8nClient({ baseUrl: env.N8N_BASE_URL, apiKey: env.N8N_API_KEY, basicAuth });
}
