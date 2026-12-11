/**
 * Threads fragment (Bearer = the account's long-lived Threads token; host graph.threads.com, /v1.0). Shapes by `media`:
 *   none     -> POST /{id}/threads (media_type=TEXT, text)
 *   1 image  -> media_type=IMAGE, image_url, text
 *   1 video  -> media_type=VIDEO, video_url, text
 *   2+ items -> per item POST /{id}/threads (is_carousel_item=true, media_type=IMAGE|VIDEO, image_url|video_url), poll each
 *               child (status) until FINISHED, then media_type=CAROUSEL, children=id1,id2,..., text
 * Then (all shapes) on the PARENT container: Wait 30 s (Meta's recommendation) -> GET /{container}?fields=status,error_message
 *   FINISHED -> POST /{id}/threads_publish (creation_id) -> GET /{media}?fields=permalink -> report
 *   IN_PROGRESS -> more 10 s waits until ~290 s after the container was created (video processing; time based via a
 *                  "started" stamp, because targets of different shapes reach the loop in different runs)
 *   ERROR / EXPIRED / still in progress after that -> "TH report failed"
 * Every failure path reports the parent container id when the container exists (C5). Node names use only the numeric id.
 */
import { type N8nNode } from "./base";
import { carouselChildren, lnk, makeKit, safe, TARGET, x, type Conn } from "./kit";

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
/** Parent container: total time budget since creation (Meta: poll once a minute for at most 5 minutes). */
export const POLL_BUDGET_MS = 290_000;
/** Carousel children: seconds between checks and number of checks. */
export const CHILD_WAIT_SECONDS = 10;
export const CHILD_MAX_CHECKS = 30;

export const thNames = (a: ThreadsAccount) => {
  const k = makeKit("TH", a, "", "");
  return {
    entry: k.name("is text"),
    isText: k.name("is text"),
    isSingle: k.name("is single"),
    isVideo: k.name("is video"),
    containerText: k.name("container text"),
    containerImage: k.name("container image"),
    containerVideo: k.name("container video"),
    containerCarousel: k.name("container carousel"),
    containerOk: k.name("container ok"),
    started: k.name("started"),
    wait: k.name("wait"),
    waitMore: k.name("wait more"),
    status: k.name("status"),
    finished: k.name("finished"),
    processing: k.name("processing"),
    publish: k.name("publish"),
    published: k.name("published"),
    permalink: k.name("permalink"),
    reportOk: k.name("report ok"),
    reportFail: k.name("report failed"),
  };
};

export function threadsBranch(
  a: ThreadsAccount,
  o: { appBaseUrl: string; callbackCredId: string; splitName: string; y: number },
): { nodes: N8nNode[]; connections: Conn } {
  const k = makeKit("TH", a, o.appBaseUrl, o.callbackCredId);
  const n = thNames(a);
  const id = a.platformAccountId;
  const y = o.y;
  const container = `$('${n.containerOk}').item.json.id`;
  const target = TARGET(o.splitName);
  const create = `${THREADS_HOST}/${id}/threads`;
  const children = carouselChildren(k, {
    y: y + 480,
    createUrl: create,
    statusUrlFor: (idExpr) => `${THREADS_HOST}/{{ ${idExpr} }}?fields=status,error_message`,
    statusField: "status",
    childBody: "={{ $json.media.type === 'video' ? { is_carousel_item: true, media_type: 'VIDEO', video_url: $json.media.url } : { is_carousel_item: true, media_type: 'IMAGE', image_url: $json.media.url } }}",
    waitSeconds: CHILD_WAIT_SECONDS,
    maxChecks: CHILD_MAX_CHECKS,
  });

  const failError =
    "$json.error || ($json.appended_child_id && $json.appended_child_id.includes('FAILED') ? ($json.appended_child_error.find(e => e) || 'Threads could not create one of the carousel items.') : null)" +
    " || ($json.appended_child_status ? 'Threads carousel item status: ' + $json.appended_child_status.join(', ') : null)" +
    " || ($json.status ? 'Threads container status: ' + $json.status + ($json.error_message ? ' (' + $json.error_message + ')' : '') : 'The Threads request failed')";

  const nodes: N8nNode[] = [
    k.ifNode("is text", "={{ ($json.media || []).length === 0 }}", "bool", [x(0), y]),
    k.ifNode("is single", "={{ $json.media.length === 1 }}", "bool", [x(1), y + 120]),
    k.ifNode("is video", "={{ $json.media[0].type === 'video' }}", "bool", [x(2), y + 120]),
    k.http("container text", "POST", create, [
      { name: "media_type", value: "TEXT" },
      { name: "text", value: "={{ $json.caption }}" },
    ], [x(3), y]),
    k.http("container image", "POST", create, [
      { name: "media_type", value: "IMAGE" },
      { name: "image_url", value: "={{ $json.media[0].url }}" },
      { name: "text", value: "={{ $json.caption }}" },
    ], [x(3), y + 240]),
    k.http("container video", "POST", create, [
      { name: "media_type", value: "VIDEO" },
      { name: "video_url", value: "={{ $json.media[0].url }}" },
      { name: "text", value: "={{ $json.caption }}" },
    ], [x(3), y + 120]),
    ...children.nodes,
    k.http("container carousel", "POST", create, [
      { name: "media_type", value: "CAROUSEL" },
      { name: "children", value: "={{ $json.appended_child_id.join(',') }}" },
      { name: "text", value: "={{ $json.caption }}" },
    ], [x(13), y + 540]),
    k.ifNode("container ok", "={{ $json.id }}", "exists", [x(4), y]),
    k.set("started", { started_ms: "={{ String(Date.now()) }}" }, [x(4), y + 60], true),
    k.wait("wait", FIRST_WAIT_SECONDS, [x(5), y]),
    k.wait("wait more", RETRY_WAIT_SECONDS, [x(5), y + 160]),
    k.http("status", "GET", `=${THREADS_HOST}/{{ ${container} }}?fields=status,error_message`, [], [x(6), y]),
    k.ifNode("finished", "={{ $json.status }}", "equals", [x(7), y], "FINISHED"),
    k.ifNode("processing", `={{ $json.status === 'IN_PROGRESS' && Date.now() - Number($('${n.started}').item.json.started_ms) < ${POLL_BUDGET_MS} }}`, "bool", [x(7), y + 160]),
    k.http("publish", "POST", `${THREADS_HOST}/${id}/threads_publish`, [{ name: "creation_id", value: `={{ ${container} }}` }], [x(8), y]),
    k.ifNode("published", "={{ $json.id }}", "exists", [x(9), y]),
    k.http("permalink", "GET", `=${THREADS_HOST}/{{ $json.id }}?fields=permalink`, [], [x(10), y]),
    k.report(
      "report ok",
      `={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: ${target},\n    status: 'published',\n    platform_container_id: ${container},\n    platform_post_id: $('${n.publish}').item.json.id,\n    permalink: $json.permalink || null\n  } ]\n} }}`,
      [x(11), y],
    ),
    k.report(
      "report failed",
      `={{ {\n  execution_id: String($execution.id),\n  results: [ {\n    target_id: ${target},\n    status: 'failed',\n    platform_container_id: ${safe(`${container} || null`)},\n    error: ${failError}\n  } ]\n} }}`,
      [x(8), y + 320],
    ),
  ];

  const connections: Conn = {
    ...children.connections,
    [n.isText]: { main: [[lnk(n.containerText)], [lnk(n.isSingle)]] },
    [n.isSingle]: { main: [[lnk(n.isVideo)], [lnk(children.entry)]] },
    [n.isVideo]: { main: [[lnk(n.containerVideo)], [lnk(n.containerImage)]] },
    [n.containerText]: { main: [[lnk(n.containerOk)]] },
    [n.containerImage]: { main: [[lnk(n.containerOk)]] },
    [n.containerVideo]: { main: [[lnk(n.containerOk)]] },
    [n.containerCarousel]: { main: [[lnk(n.containerOk)]] },
    [n.containerOk]: { main: [[lnk(n.started)], [lnk(n.reportFail)]] },
    [n.started]: { main: [[lnk(n.wait)]] },
    [n.wait]: { main: [[lnk(n.status)]] },
    [n.waitMore]: { main: [[lnk(n.status)]] },
    [n.status]: { main: [[lnk(n.finished)]] },
    [n.finished]: { main: [[lnk(n.publish)], [lnk(n.processing)]] },
    [n.processing]: { main: [[lnk(n.waitMore)], [lnk(n.reportFail)]] },
    [n.publish]: { main: [[lnk(n.published)]] },
    [n.published]: { main: [[lnk(n.permalink)], [lnk(n.reportFail)]] },
    [n.permalink]: { main: [[lnk(n.reportOk)]] },
  };
  const [childrenOk, pending] = children.failNodes;
  connections[children.readyNode] = { main: [[lnk(n.containerCarousel)], connections[children.readyNode].main[1]] };
  connections[childrenOk] = { main: [connections[childrenOk].main[0], [lnk(n.reportFail)]] };
  connections[pending] = { main: [connections[pending].main[0], [lnk(n.reportFail)]] };
  return { nodes, connections };
}
