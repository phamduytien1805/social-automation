/**
 * Threads fragment (Bearer = the account's long-lived Threads token; host graph.threads.com, /v1.0):
 *   POST /{id}/threads (media_type TEXT|IMAGE, text, image_url) -> container id
 *   Wait 30 s -> GET /{container}?fields=status,error_message
 *   FINISHED -> POST /{id}/threads_publish (creation_id) -> GET /{media}?fields=permalink -> report
 *   IN_PROGRESS -> up to 2 more 10 s waits; ERROR / EXPIRED / still in progress -> "TH report failed"
 * Every failure path reports the container id when the container exists (C5). Node names use only the numeric id.
 */
import { credRef, postJson, type N8nNode } from "./base";
import { hasImageNode } from "./facebook";
import { stableId } from "./ids";

export interface ThreadsAccount {
  socialAccountId: string;
  platform: "threads";
  platformAccountId: string;
  name: string;
  credentialId: string;
}

export const THREADS_HOST = "https://graph.threads.com/v1.0";
export const FIRST_WAIT_SECONDS = 30;
export const RETRY_WAIT_SECONDS = 10;
export const MAX_RETRY_WAITS = 2;

export const thNames = (a: ThreadsAccount) => {
  const id = a.platformAccountId;
  return {
    hasImage: `TH has image ${id}`,
    containerText: `TH container text ${id}`,
    containerImage: `TH container image ${id}`,
    containerOk: `TH container ok ${id}`,
    wait: `TH wait ${id}`,
    waitMore: `TH wait more ${id}`,
    status: `TH status ${id}`,
    finished: `TH finished ${id}`,
    processing: `TH processing ${id}`,
    publish: `TH publish ${id}`,
    published: `TH published ${id}`,
    permalink: `TH permalink ${id}`,
    reportOk: `TH report ok ${id}`,
    reportFail: `TH report failed ${id}`,
  };
};

type Conn = Record<string, { main: { node: string; type: "main"; index: number }[][] }>;
const l = (node: string) => ({ node, type: "main" as const, index: 0 });

export function threadsBranch(
  a: ThreadsAccount,
  o: { appBaseUrl: string; callbackCredId: string; splitName: string; y: number },
): { nodes: N8nNode[]; connections: Conn } {
  const n = thNames(a);
  const id = a.platformAccountId;
  const y = o.y;
  const x = (i: number) => 880 + i * 220;
  const container = `$('${n.containerOk}').item.json.id`;
  const target = `$('${o.splitName}').item.json.target_id`;
  const seed = (key: string) => `${key}:${a.socialAccountId}`;

  const ifNode = (key: string, name: string, leftValue: string, op: "exists" | "equals" | "bool", pos: [number, number], right = ""): N8nNode => ({
    id: stableId(`node:th-${seed(key)}`),
    name,
    type: "n8n-nodes-base.if",
    typeVersion: 2.2,
    position: pos,
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [
          {
            id: stableId(`cond:th-${seed(key)}`),
            leftValue,
            rightValue: right,
            operator: op === "exists" ? { type: "string", operation: "exists", singleValue: true } : op === "equals" ? { type: "string", operation: "equals" } : { type: "boolean", operation: "true", singleValue: true },
          },
        ],
        combinator: "and",
      },
      options: {},
    },
  });

  const http = (key: string, name: string, method: "GET" | "POST", url: string, params: { name: string; value: string }[], pos: [number, number]): N8nNode => ({
    id: stableId(`node:th-${seed(key)}`),
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position: pos,
    parameters: {
      method,
      url,
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      ...(params.length ? { sendBody: true, contentType: "form-urlencoded", specifyBody: "keypair", bodyParameters: { parameters: params } } : {}),
      options: { response: { response: { neverError: true } } },
    },
    credentials: credRef(a.credentialId),
    onError: "continueRegularOutput",
  });

  const wait = (key: string, name: string, seconds: number, pos: [number, number]): N8nNode => ({
    id: stableId(`node:th-${seed(key)}`),
    name,
    type: "n8n-nodes-base.wait",
    typeVersion: 1.1,
    position: pos,
    webhookId: stableId(`wait:${key}:${a.socialAccountId}`),
    parameters: { resume: "timeInterval", amount: seconds, unit: "seconds" },
  });

  const report = (key: string, name: string, body: string, pos: [number, number]): N8nNode => ({
    id: stableId(`node:th-${seed(key)}`),
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position: pos,
    parameters: { url: `${o.appBaseUrl}/api/internal/results`, ...postJson(body) },
    credentials: credRef(o.callbackCredId),
  });

  const nodes: N8nNode[] = [
    hasImageNode(n.hasImage, `th-has-image:${a.socialAccountId}`, [x(0), y]),
    http("container-image", n.containerImage, "POST", `${THREADS_HOST}/${id}/threads`, [
      { name: "media_type", value: "IMAGE" },
      { name: "image_url", value: "={{ $json.media[0].url }}" },
      { name: "text", value: "={{ $json.caption }}" },
    ], [x(1), y]),
    http("container-text", n.containerText, "POST", `${THREADS_HOST}/${id}/threads`, [
      { name: "media_type", value: "TEXT" },
      { name: "text", value: "={{ $json.caption }}" },
    ], [x(1), y + 120]),
    ifNode("container-ok", n.containerOk, "={{ $json.id }}", "exists", [x(2), y]),
    wait("wait", n.wait, FIRST_WAIT_SECONDS, [x(3), y]),
    wait("wait-more", n.waitMore, RETRY_WAIT_SECONDS, [x(3), y + 160]),
    http("status", n.status, "GET", `=${THREADS_HOST}/{{ ${container} }}?fields=status,error_message`, [], [x(4), y]),
    ifNode("finished", n.finished, "={{ $json.status }}", "equals", [x(5), y], "FINISHED"),
    ifNode("processing", n.processing, `={{ $json.status === 'IN_PROGRESS' && $runIndex < ${MAX_RETRY_WAITS} }}`, "bool", [x(5), y + 160]),
    http("publish", n.publish, "POST", `${THREADS_HOST}/${id}/threads_publish`, [{ name: "creation_id", value: `={{ ${container} }}` }], [x(6), y]),
    ifNode("published", n.published, "={{ $json.id }}", "exists", [x(7), y]),
    http("permalink", n.permalink, "GET", `=${THREADS_HOST}/{{ $json.id }}?fields=permalink`, [], [x(8), y]),
    report(
      "report-ok",
      n.reportOk,
      `={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: ${target},\n    status: 'published',\n    platform_container_id: ${container},\n    platform_post_id: $('${n.publish}').item.json.id,\n    permalink: $json.permalink || null\n  } ]\n} }}`,
      [x(9), y],
    ),
    report(
      "report-fail",
      n.reportFail,
      `={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: ${target},\n    status: 'failed',\n    platform_container_id: $('${n.containerOk}').isExecuted ? (${container} || null) : null,\n    error: $json.error || ($json.status ? 'Threads container status: ' + $json.status + ($json.error_message ? ' (' + $json.error_message + ')' : '') : 'The Threads request failed')\n  } ]\n} }}`,
      [x(6), y + 320],
    ),
  ];

  const connections: Conn = {
    [n.hasImage]: { main: [[l(n.containerImage)], [l(n.containerText)]] },
    [n.containerImage]: { main: [[l(n.containerOk)]] },
    [n.containerText]: { main: [[l(n.containerOk)]] },
    [n.containerOk]: { main: [[l(n.wait)], [l(n.reportFail)]] },
    [n.wait]: { main: [[l(n.status)]] },
    [n.waitMore]: { main: [[l(n.status)]] },
    [n.status]: { main: [[l(n.finished)]] },
    [n.finished]: { main: [[l(n.publish)], [l(n.processing)]] },
    [n.processing]: { main: [[l(n.waitMore)], [l(n.reportFail)]] },
    [n.publish]: { main: [[l(n.published)]] },
    [n.published]: { main: [[l(n.permalink)], [l(n.reportFail)]] },
    [n.permalink]: { main: [[l(n.reportOk)]] },
  };
  return { nodes, connections };
}
