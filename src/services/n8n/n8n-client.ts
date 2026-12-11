/**
 * Typed client for the pinned n8n public API (1.123.x). Pure (no env, no server-only) so scripts and
 * tests can use it; `get-client.ts` wires it to env. Everything except /webhook/* sits behind Caddy basic
 * auth, so every API call sends BOTH `Authorization: Basic` and `X-N8N-API-KEY`.
 * Secrets (api key, basic auth, credential values) are never logged or put into error messages.
 * Scope: httpHeaderAuth credentials (create/delete; the public API has no credential update) and workflows
 * (create/get/update/activate/deactivate/delete).
 */
import { z } from "zod";

export interface N8nClientConfig {
  baseUrl: string;
  apiKey: string;
  basicAuth?: { user: string; password: string };
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class N8nApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "N8nApiError";
  }
}

const credentialSchema = z.object({ id: z.coerce.string(), name: z.string(), type: z.string() }).loose();
const workflowSchema = z
  .object({
    id: z.coerce.string(),
    name: z.string(),
    active: z.boolean().optional(),
    nodes: z.array(z.record(z.string(), z.unknown())).optional(),
    connections: z.record(z.string(), z.unknown()).optional(),
  })
  .loose();
const errorBodySchema = z.object({ message: z.string() }).loose();

/** Body accepted by POST/PUT /workflows (the API rejects unknown top-level properties). */
export interface N8nWorkflowBody {
  name: string;
  nodes: unknown[];
  connections: Record<string, unknown>;
  settings: Record<string, unknown>;
}
export type N8nCredential = z.infer<typeof credentialSchema>;
export type N8nWorkflow = z.infer<typeof workflowSchema>;

export function createN8nClient(cfg: N8nClientConfig) {
  const doFetch = cfg.fetch ?? fetch;
  const base = cfg.baseUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = { "X-N8N-API-KEY": cfg.apiKey, Accept: "application/json" };
  if (cfg.basicAuth) {
    headers.Authorization = `Basic ${Buffer.from(`${cfg.basicAuth.user}:${cfg.basicAuth.password}`).toString("base64")}`;
  }

  async function request<T>(method: string, path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${base}/api/v1${path}`, {
        method,
        headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 15_000),
      });
    } catch (e) {
      throw new N8nApiError(`n8n request failed: ${method} ${path} (${e instanceof Error ? e.name : "error"})`);
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const detail = errorBodySchema.safeParse(json);
      throw new N8nApiError(
        `n8n ${method} ${path} -> ${res.status}${detail.success ? `: ${detail.data.message}` : ""}`,
        res.status,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new N8nApiError(`n8n ${method} ${path}: unexpected response shape`, res.status);
    return parsed.data;
  }

  return {
    /** Creates an httpHeaderAuth credential (header name + value). Returns id/name/type only. */
    createHeaderAuthCredential(name: string, headerName: string, headerValue: string): Promise<N8nCredential> {
      return request("POST", "/credentials", credentialSchema, {
        name,
        type: "httpHeaderAuth",
        data: { name: headerName, value: headerValue },
      });
    },
    /** Deletes a credential. A 404 is treated as already deleted. */
    async deleteCredential(id: string): Promise<void> {
      try {
        await request("DELETE", `/credentials/${encodeURIComponent(id)}`, z.unknown());
      } catch (e) {
        if (e instanceof N8nApiError && e.status === 404) return;
        throw e;
      }
    },
    getWorkflow(id: string): Promise<N8nWorkflow> {
      return request("GET", `/workflows/${encodeURIComponent(id)}`, workflowSchema);
    },
    /** Create (inactive) from `{ name, nodes, connections, settings }`. */
    createWorkflow(body: N8nWorkflowBody): Promise<N8nWorkflow> {
      return request("POST", "/workflows", workflowSchema, body);
    },
    /** Full replace (PUT). n8n re-registers the webhooks itself when the workflow is active. */
    updateWorkflow(id: string, body: N8nWorkflowBody): Promise<N8nWorkflow> {
      return request("PUT", `/workflows/${encodeURIComponent(id)}`, workflowSchema, body);
    },
    activateWorkflow(id: string): Promise<N8nWorkflow> {
      return request("POST", `/workflows/${encodeURIComponent(id)}/activate`, workflowSchema);
    },
    deactivateWorkflow(id: string): Promise<N8nWorkflow> {
      return request("POST", `/workflows/${encodeURIComponent(id)}/deactivate`, workflowSchema);
    },
    /** Deletes a workflow. A 404 is treated as already deleted. */
    async deleteWorkflow(id: string): Promise<void> {
      try {
        await request("DELETE", `/workflows/${encodeURIComponent(id)}`, z.unknown());
      } catch (e) {
        if (e instanceof N8nApiError && e.status === 404) return;
        throw e;
      }
    },
  };
}
export type N8nClient = ReturnType<typeof createN8nClient>;
