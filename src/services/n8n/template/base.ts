/** Platform-independent nodes: trigger, job loading, target splitting, result reporting. */
import { stableId } from "./ids";

export interface N8nNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  credentials?: Record<string, { id: string; name: string }>;
  webhookId?: string;
  onError?: string;
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
}

/**
 * Report nodes POST the outcome to /api/internal/results. A lost delivery leaves a published post "publishing" until the
 * sweeper marks it unknown, so they retry transient failures (app redeploy, 5xx, network). The endpoint is idempotent for
 * duplicate deliveries (see applyResults), so retrying is safe. Template v5.
 */
export const REPORT_RETRY = { retryOnFail: true, maxTries: 5, waitBetweenTries: 5000 } as const;

export const NODE = {
  webhook: "Webhook",
  loadJob: "Load job",
  split: "Split targets",
  route: "Route by account",
  noCredential: "Report no credential",
  report: "Report result",
} as const;

/** n8n resolves credentials by id; the name is only a display label. */
export const credRef = (id: string) => ({ httpHeaderAuth: { id, name: `sp-credential-${id}` } });

export function webhookNode(webhookPath: string, credId: string): N8nNode {
  return {
    id: stableId("node:webhook"),
    name: NODE.webhook,
    type: "n8n-nodes-base.webhook",
    typeVersion: 2,
    position: [0, 0],
    webhookId: stableId(`webhook:${webhookPath}`),
    parameters: { httpMethod: "POST", path: webhookPath, authentication: "headerAuth", responseMode: "onReceived", options: {} },
    credentials: credRef(credId),
  };
}

export function loadJobNode(appBaseUrl: string, credId: string): N8nNode {
  return {
    id: stableId("node:load-job"),
    name: NODE.loadJob,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position: [220, 0],
    parameters: {
      method: "GET",
      url: `=${appBaseUrl}/api/internal/jobs/{{ $json.body.dispatch_id }}`,
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      options: {},
    },
    credentials: credRef(credId),
  };
}

export function splitNode(): N8nNode {
  return {
    id: stableId("node:split"),
    name: NODE.split,
    type: "n8n-nodes-base.splitOut",
    typeVersion: 1,
    position: [440, 0],
    parameters: { fieldToSplitOut: "targets", options: {} },
  };
}

export function postJson(jsonBody: string) {
  return { method: "POST", sendBody: true, specifyBody: "json", jsonBody, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth", options: {} };
}

/** Terminal reporter for targets whose Page has no credential in this workflow. */
export function noCredentialNode(appBaseUrl: string, credId: string, position: [number, number]): N8nNode {
  return {
    id: stableId("node:no-credential"),
    name: NODE.noCredential,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    parameters: {
      url: `${appBaseUrl}/api/internal/results`,
      ...postJson(
        "={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: $json.target_id,\n    status: 'failed',\n    error: 'Publishing is not set up for this Page (no credential in the workflow). Try reconnecting it.'\n  } ]\n} }}",
      ),
    },
    credentials: credRef(credId),
    ...REPORT_RETRY,
  };
}

/** Reports the Graph response of a "Post to ..." node back to the app. */
export function reportResultNode(appBaseUrl: string, credId: string, position: [number, number]): N8nNode {
  return {
    id: stableId("node:report"),
    name: NODE.report,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    parameters: {
      url: `${appBaseUrl}/api/internal/results`,
      ...postJson(
        `={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: $('${NODE.split}').item.json.target_id,\n    status: $json.id ? 'published' : 'failed',\n    platform_post_id: $json.post_id || $json.id || null,\n    permalink: $json.permalink_override || (($json.post_id || $json.id) ? 'https://www.facebook.com/' + ($json.post_id || $json.id) : null),\n    error: $json.id ? null : ($json.error || 'Unknown error from Graph API')\n  } ]\n} }}`,
      ),
    },
    credentials: credRef(credId),
    ...REPORT_RETRY,
  };
}
