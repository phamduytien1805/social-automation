/**
 * Instagram fragment (Instagram API with Facebook Login, Page token as Bearer):
 *   POST /{ig}/media (image_url, caption) -> container id
 *   Wait 5 s -> GET /{container}?fields=status_code (loop up to 6 checks while IN_PROGRESS)
 *   FINISHED -> POST /{ig}/media_publish (creation_id) -> GET /{media}?fields=permalink -> report
 * Any failure goes to "IG report failed", which also reports the container id (C5) so it is kept on the target.
 * Node names use only the numeric IG user id (never a display name) because they are referenced in expressions.
 */
import { credRef, postJson, type N8nNode } from "./base";
import { hasImageNode } from "./facebook";
import { stableId } from "./ids";

export interface InstagramAccount {
  socialAccountId: string;
  platform: "instagram";
  platformAccountId: string;
  name: string;
  credentialId: string;
}

export const MAX_STATUS_CHECKS = 6;
export const WAIT_SECONDS = 5;

export const igNames = (a: InstagramAccount) => {
  const id = a.platformAccountId;
  return {
    hasImage: `IG has image ${id}`,
    container: `IG container ${id}`,
    containerOk: `IG container ok ${id}`,
    wait: `IG wait ${id}`,
    status: `IG status ${id}`,
    finished: `IG finished ${id}`,
    processing: `IG processing ${id}`,
    publish: `IG publish ${id}`,
    published: `IG published ${id}`,
    permalink: `IG permalink ${id}`,
    reportOk: `IG report ok ${id}`,
    reportFail: `IG report failed ${id}`,
  };
};

function ifNode(a: InstagramAccount, key: string, name: string, leftValue: string, operation: "exists" | "equals" | "boolAnd", position: [number, number], right = ""): N8nNode {
  const operator =
    operation === "exists"
      ? { type: "string", operation: "exists", singleValue: true }
      : operation === "equals"
        ? { type: "string", operation: "equals" }
        : { type: "boolean", operation: "true", singleValue: true };
  return {
    id: stableId(`node:ig-${key}:${a.socialAccountId}`),
    name,
    type: "n8n-nodes-base.if",
    typeVersion: 2.2,
    position,
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [{ id: stableId(`cond:ig-${key}:${a.socialAccountId}`), leftValue, rightValue: right, operator }],
        combinator: "and",
      },
      options: {},
    },
  };
}

function graphHttp(a: InstagramAccount, key: string, name: string, method: "GET" | "POST", url: string, params: { name: string; value: string }[], position: [number, number]): N8nNode {
  return {
    id: stableId(`node:ig-${key}:${a.socialAccountId}`),
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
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
  };
}

type Conn = Record<string, { main: { node: string; type: "main"; index: number }[][] }>;
const l = (node: string) => ({ node, type: "main" as const, index: 0 });

/** Returns the branch nodes + connections. Entry node (target of the Switch output) is `names.hasImage`. */
export function instagramBranch(
  a: InstagramAccount,
  o: { graphVersion: string; appBaseUrl: string; callbackCredId: string; splitName: string; y: number },
): { nodes: N8nNode[]; connections: Conn } {
  const n = igNames(a);
  const g = `https://graph.facebook.com/${o.graphVersion}`;
  const ig = a.platformAccountId;
  const y = o.y;
  const x = (i: number) => 880 + i * 220;
  const container = `$('${n.container}').item.json.id`;
  const target = `$('${o.splitName}').item.json.target_id`;

  const report = (key: string, name: string, body: string, pos: [number, number]): N8nNode => ({
    id: stableId(`node:ig-${key}:${a.socialAccountId}`),
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position: pos,
    parameters: { url: `${o.appBaseUrl}/api/internal/results`, ...postJson(body) },
    credentials: credRef(o.callbackCredId),
  });

  const nodes: N8nNode[] = [
    // Defence in depth: an Instagram target without an image is failed here (the app already refuses to dispatch it).
    hasImageNode(n.hasImage, `ig-has-image:${a.socialAccountId}`, [x(0), y]),
    graphHttp(a, "container", n.container, "POST", `${g}/${ig}/media`, [
      { name: "image_url", value: "={{ $json.media[0].url }}" },
      { name: "caption", value: "={{ $json.caption }}" },
    ], [x(1), y]),
    ifNode(a, "container-ok", n.containerOk, "={{ $json.id }}", "exists", [x(2), y]),
    {
      id: stableId(`node:ig-wait:${a.socialAccountId}`),
      name: n.wait,
      type: "n8n-nodes-base.wait",
      typeVersion: 1.1,
      position: [x(3), y],
      webhookId: stableId(`wait:${a.socialAccountId}`),
      parameters: { resume: "timeInterval", amount: WAIT_SECONDS, unit: "seconds" },
    },
    graphHttp(a, "status", n.status, "GET", `=${g}/{{ ${container} }}?fields=status_code`, [], [x(4), y]),
    ifNode(a, "finished", n.finished, "={{ $json.status_code }}", "equals", [x(5), y], "FINISHED"),
    ifNode(a, "processing", n.processing, `={{ $json.status_code === 'IN_PROGRESS' && $runIndex < ${MAX_STATUS_CHECKS - 1} }}`, "boolAnd", [x(5), y + 160]),
    graphHttp(a, "publish", n.publish, "POST", `${g}/${ig}/media_publish`, [{ name: "creation_id", value: `={{ ${container} }}` }], [x(6), y]),
    ifNode(a, "published", n.published, "={{ $json.id }}", "exists", [x(7), y]),
    graphHttp(a, "permalink", n.permalink, "GET", "=" + `${g}/{{ $json.id }}?fields=permalink`, [], [x(8), y]),
    report(
      "report-ok",
      n.reportOk,
      `={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: ${target},\n    status: 'published',\n    platform_container_id: ${container},\n    platform_post_id: $('${n.publish}').item.json.id,\n    permalink: $json.permalink || null\n  } ]\n} }}`,
      [x(9), y],
    ),
    report(
      "report-fail",
      n.reportFail,
      `={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: ${target},\n    status: 'failed',\n    platform_container_id: $('${n.container}').isExecuted ? (${container} || null) : null,\n    error: $json.error || ($json.status_code ? 'Instagram container status: ' + $json.status_code : 'Image is missing or the Instagram request failed')\n  } ]\n} }}`,
      [x(6), y + 320],
    ),
  ];

  const connections: Conn = {
    [n.hasImage]: { main: [[l(n.container)], [l(n.reportFail)]] },
    [n.container]: { main: [[l(n.containerOk)]] },
    [n.containerOk]: { main: [[l(n.wait)], [l(n.reportFail)]] },
    [n.wait]: { main: [[l(n.status)]] },
    [n.status]: { main: [[l(n.finished)]] },
    [n.finished]: { main: [[l(n.publish)], [l(n.processing)]] },
    [n.processing]: { main: [[l(n.wait)], [l(n.reportFail)]] },
    [n.publish]: { main: [[l(n.published)]] },
    [n.published]: { main: [[l(n.permalink)], [l(n.reportFail)]] },
    [n.permalink]: { main: [[l(n.reportOk)]] },
  };
  return { nodes, connections };
}
