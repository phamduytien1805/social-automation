/**
 * Node builders shared by the Facebook / Instagram / Threads branches (template v6).
 * Everything is native n8n nodes (IF, HTTP Request, Wait, Split Out, Set, Summarize): no Code nodes.
 *
 * The carousel pattern (verified live on the pinned n8n 1.123.x, see docs/architecture.md):
 *   Split Out `media` (keeps the target fields) -> one HTTP call per item -> Set (tags each response with target_id,
 *   caption, child id, type, error) -> Summarize (append, grouped by target_id + caption) = ONE item per target holding
 *   `appended_child_id[]`, in media order. `$('Split targets').item` keeps resolving through these fan-out/fan-in steps.
 */
import { credRef, postJson, REPORT_RETRY, type N8nNode } from "./base";
import { stableId } from "./ids";

export type Pos = [number, number];
export interface Conn {
  [node: string]: { main: { node: string; type: "main"; index: number }[][] };
}
export const lnk = (node: string) => ({ node, type: "main" as const, index: 0 });
export const x = (i: number) => 880 + i * 220;

/**
 * Optional location parameter appended to a Graph call's URL ONLY when the target has one.
 * Why the URL and not a body parameter: n8n's key/value body always sends a parameter, even with an empty value or an empty
 * name (verified live on n8n 1.123.x: `place=` is sent). An expression in the URL can leave the parameter out entirely.
 * Graph accepts query-string parameters on POST requests. The id is numeric (validated server side) and URL-encoded anyway.
 * It is read from the "Split targets" item (not `$json`) because Summarize/Split Out steps drop the field.
 */
export interface LocationParam {
  splitName: string;
  param: "place" | "location_id";
}
export const locationSuffix = (l: LocationParam) =>
  `{{ $('${l.splitName}').item.json.location_id ? '?${l.param}=' + encodeURIComponent($('${l.splitName}').item.json.location_id) : '' }}`;
export const withLocation = (url: string, l?: LocationParam) => (l ? `=${url}${locationSuffix(l)}` : url);

export interface KitAccount {
  socialAccountId: string;
  platformAccountId: string;
  credentialId: string;
}

export function makeKit(label: "FB" | "IG" | "TH", a: KitAccount, appBaseUrl: string, callbackCredId: string) {
  const prefix = label.toLowerCase();
  const name = (key: string) => `${label} ${key} ${a.platformAccountId}`;
  const seed = (key: string) => `${prefix}-${key}:${a.socialAccountId}`;
  const id = (key: string) => stableId(`node:${seed(key)}`);

  const ifNode = (key: string, leftValue: string, op: "exists" | "equals" | "bool", pos: Pos, right = ""): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.if",
    typeVersion: 2.2,
    position: pos,
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [
          {
            id: stableId(`cond:${seed(key)}`),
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

  const http = (key: string, method: "GET" | "POST", url: string, params: { name: string; value: string }[], pos: Pos, loc?: LocationParam): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position: pos,
    parameters: {
      method,
      url: withLocation(url, loc),
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      ...(params.length ? { sendBody: true, contentType: "form-urlencoded", specifyBody: "keypair", bodyParameters: { parameters: params } } : {}),
      // Graph errors come back as a JSON body; keep them flowing so the branch can report them.
      options: { response: { response: { neverError: true } } },
    },
    credentials: credRef(a.credentialId),
    onError: "continueRegularOutput",
  });

  /** POST with a JSON body (an n8n expression returning an object). Used where the body depends on the item's media type. */
  const httpJson = (key: string, url: string, jsonBody: string, pos: Pos): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position: pos,
    parameters: {
      method: "POST",
      url,
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      sendBody: true,
      specifyBody: "json",
      jsonBody,
      options: { response: { response: { neverError: true } } },
    },
    credentials: credRef(a.credentialId),
    onError: "continueRegularOutput",
  });

  const wait = (key: string, seconds: number, pos: Pos): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.wait",
    typeVersion: 1.1,
    position: pos,
    webhookId: stableId(`wait:${key}:${a.socialAccountId}`),
    parameters: { resume: "timeInterval", amount: seconds, unit: "seconds" },
  });

  const report = (key: string, body: string, pos: Pos): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position: pos,
    parameters: { url: `${appBaseUrl}/api/internal/results`, ...postJson(body) },
    credentials: credRef(callbackCredId),
    ...REPORT_RETRY,
  });

  const splitOut = (key: string, field: string, pos: Pos): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.splitOut",
    typeVersion: 1,
    position: pos,
    parameters: { fieldToSplitOut: field, include: "allOtherFields", options: {} },
  });

  const set = (key: string, fields: Record<string, string>, pos: Pos, includeOthers = false): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.set",
    typeVersion: 3.4,
    position: pos,
    parameters: {
      mode: "manual",
      assignments: { assignments: Object.entries(fields).map(([n, value], i) => ({ id: stableId(`as:${seed(key)}:${i}`), name: n, value, type: "string" })) },
      includeOtherFields: includeOthers,
      options: {},
    },
  });

  /** Group the items of one target into a single item with `appended_<field>` arrays (order preserved). */
  const summarize = (key: string, appendFields: string[], pos: Pos): N8nNode => ({
    id: id(key),
    name: name(key),
    type: "n8n-nodes-base.summarize",
    typeVersion: 1.1,
    position: pos,
    parameters: { fieldsToSummarize: { values: appendFields.map((field) => ({ aggregation: "append", field })) }, fieldsToSplitBy: "target_id,caption", options: {} },
  });

  return { name, id, ifNode, http, httpJson, wait, report, splitOut, set, summarize };
}

/** Value of `$('X')....` that never throws when X was not executed for this item (expression string). */
export const safe = (expr: string) => `(() => { try { return ${expr}; } catch (e) { return null; } })()`;

export const TARGET = (splitName: string) => `$('${splitName}').item.json.target_id`;

/**
 * The carousel "create children, wait until FINISHED" sub-flow shared by Instagram and Threads.
 * Entry node: `splitMedia`. Exit: output 0 of `ready` (a single item per target with appended_child_id[] and caption).
 * Failure exits (to the caller's reportFail): output 1 of `childrenOk` and output 1 of `pending`.
 */
export interface ChildrenFlow {
  nodes: N8nNode[];
  connections: Conn;
  entry: string;
  readyNode: string;
  failNodes: string[];
}

export function carouselChildren(
  k: ReturnType<typeof makeKit>,
  o: {
    y: number;
    createUrl: string;
    statusUrlFor: (idExpr: string) => string; // full URL expression for a child's status
    statusField: string; // 'status_code' (IG) | 'status' (TH)
    /** JSON body expression (object) for one carousel child, reading `$json.media` ({url,type}). */
    childBody: string;
    waitSeconds: number;
    maxChecks: number;
  },
): ChildrenFlow {
  const y = o.y;
  const n = k.name;
  const nodes: N8nNode[] = [
    k.splitOut("split media", "media", [x(1), y]),
    // ONE node for both types: two branches merging into the Set below would run it (and the grouping) twice.
    k.httpJson("child", o.createUrl, o.childBody, [x(2), y]),
    k.set(
      "child tag",
      {
        target_id: `={{ $('${n("split media")}').item.json.target_id }}`,
        caption: `={{ $('${n("split media")}').item.json.caption }}`,
        child_id: "={{ $json.id || 'FAILED' }}",
        child_type: `={{ $('${n("split media")}').item.json.media.type }}`,
        child_error: "={{ ($json.error && $json.error.message) || '' }}",
      },
      [x(4), y + 60],
    ),
    k.summarize("child group", ["child_id", "child_type", "child_error"], [x(5), y + 60]),
    k.ifNode("children ok", "={{ !$json.appended_child_id.includes('FAILED') }}", "bool", [x(6), y + 60]),
    k.wait("children wait", o.waitSeconds, [x(7), y + 60]),
    k.splitOut("children split", "appended_child_id", [x(8), y + 60]),
    k.http("child status", "GET", `=${o.statusUrlFor("$json.appended_child_id")}`, [], [x(9), y + 60]),
    k.set(
      "status tag",
      {
        target_id: `={{ $('${n("children split")}').item.json.target_id }}`,
        caption: `={{ $('${n("children split")}').item.json.caption }}`,
        child_id: `={{ $('${n("children split")}').item.json.appended_child_id }}`,
        child_status: `={{ $json.${o.statusField} || 'UNKNOWN' }}`,
      },
      [x(10), y + 60],
    ),
    k.summarize("status group", ["child_id", "child_status"], [x(11), y + 60]),
    k.ifNode("children ready", "={{ $json.appended_child_status.every(s => s === 'FINISHED') }}", "bool", [x(12), y + 60]),
    k.ifNode(
      "children pending",
      `={{ $json.appended_child_status.some(s => s === 'IN_PROGRESS') && !$json.appended_child_status.some(s => s === 'ERROR' || s === 'EXPIRED') && $runIndex < ${o.maxChecks - 1} }}`,
      "bool",
      [x(12), y + 220],
    ),
  ];
  const connections: Conn = {
    [n("split media")]: { main: [[lnk(n("child"))]] },
    [n("child")]: { main: [[lnk(n("child tag"))]] },
    [n("child tag")]: { main: [[lnk(n("child group"))]] },
    [n("child group")]: { main: [[lnk(n("children ok"))]] },
    [n("children wait")]: { main: [[lnk(n("children split"))]] },
    [n("children split")]: { main: [[lnk(n("child status"))]] },
    [n("child status")]: { main: [[lnk(n("status tag"))]] },
    [n("status tag")]: { main: [[lnk(n("status group"))]] },
    [n("status group")]: { main: [[lnk(n("children ready"))]] },
    [n("children pending")]: { main: [[lnk(n("children wait"))]] },
  };
  // children ok: true -> wait, false -> caller's failure; children ready: true -> caller continues, false -> pending;
  // pending: true -> wait (loop), false -> caller's failure. The caller adds the remaining links.
  connections[n("children ok")] = { main: [[lnk(n("children wait"))], []] };
  connections[n("children ready")] = { main: [[], [lnk(n("children pending"))]] };
  connections[n("children pending")] = { main: [[lnk(n("children wait"))], []] };
  return { nodes, connections, entry: n("split media"), readyNode: n("children ready"), failNodes: [n("children ok"), n("children pending")] };
}
