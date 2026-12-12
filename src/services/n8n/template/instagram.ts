/**
 * Instagram fragment (Instagram API with Facebook Login, Page token as Bearer). Shapes by `media` of the target:
 *   none            -> fail ("needs at least one image or video"; the app also refuses to dispatch it)
 *   1 image         -> POST /{ig}/media (image_url, caption)
 *   1 video         -> POST /{ig}/media (media_type=REELS, video_url, caption, share_to_feed)
 *   2+ items        -> per item POST /{ig}/media (is_carousel_item=true, image_url | media_type=VIDEO + video_url),
 *                      poll every child's status_code until all FINISHED, then POST /{ig}/media
 *                      (media_type=CAROUSEL, children=id1,id2,..., caption)
 * Then (all shapes) the PARENT container id is polled: Wait 10 s -> GET /{container}?fields=status_code while IN_PROGRESS,
 * for at most ~290 s since the container was created (Meta: once a minute for at most 5 minutes; 10 s is faster for images).
 * The budget is time based (a "started" stamp per target), not $runIndex, because targets of different shapes reach the
 * loop in different runs and would otherwise share one counter.
 * FINISHED -> POST /{ig}/media_publish (creation_id) -> GET /{media}?fields=permalink -> report.
 * Any failure goes to "IG report failed", which also reports the parent container id (C5) so it is kept on the target.
 * `location_id=<location page id>` is added to the image, REELS and CAROUSEL-parent containers (never the carousel children)
 * only when the target has a location (see kit.ts `locationSuffix`). Template v6.
 * Node names use only the numeric IG user id (never a display name) because they are referenced in expressions.
 */
import { type N8nNode } from "./base";
import { carouselChildren, lnk, makeKit, safe, TARGET, x, type Conn, type LocationParam } from "./kit";

export interface InstagramAccount {
  socialAccountId: string;
  platform: "instagram";
  platformAccountId: string;
  name: string;
  credentialId: string;
}

/** Seconds between status checks; carousel children: number of checks; parent container: total time budget. */
export const WAIT_SECONDS = 10;
export const MAX_STATUS_CHECKS = 30;
export const POLL_BUDGET_MS = 290_000;

export const igNames = (a: InstagramAccount) => {
  const k = makeKit("IG", a, "", "");
  return {
    entry: k.name("has media"),
    hasMedia: k.name("has media"),
    isSingle: k.name("is single"),
    isVideo: k.name("is video"),
    containerImage: k.name("container image"),
    containerReel: k.name("container reel"),
    containerCarousel: k.name("container carousel"),
    containerOk: k.name("container ok"),
    started: k.name("started"),
    wait: k.name("wait"),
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

export function instagramBranch(
  a: InstagramAccount,
  o: { graphVersion: string; appBaseUrl: string; callbackCredId: string; splitName: string; y: number },
): { nodes: N8nNode[]; connections: Conn } {
  const k = makeKit("IG", a, o.appBaseUrl, o.callbackCredId);
  const n = igNames(a);
  const g = `https://graph.facebook.com/${o.graphVersion}`;
  const ig = a.platformAccountId;
  const y = o.y;
  const container = `$('${n.containerOk}').item.json.id`;
  const target = TARGET(o.splitName);
  const create = `${g}/${ig}/media`;
  const loc: LocationParam = { splitName: o.splitName, param: "location_id" };
  const children = carouselChildren(k, {
    y: y + 360,
    createUrl: create,
    statusUrlFor: (idExpr) => `${g}/{{ ${idExpr} }}?fields=status_code`,
    statusField: "status_code",
    childBody: "={{ $json.media.type === 'video' ? { is_carousel_item: true, media_type: 'VIDEO', video_url: $json.media.url } : { is_carousel_item: true, image_url: $json.media.url } }}",
    waitSeconds: WAIT_SECONDS,
    maxChecks: MAX_STATUS_CHECKS,
  });

  const failError =
    "($json.error) || (Array.isArray($json.media) && $json.media.length === 0 ? 'Instagram needs at least one image or video.' : null)" +
    " || ($json.appended_child_id && $json.appended_child_id.includes('FAILED') ? ($json.appended_child_error.find(e => e) || 'Instagram could not create one of the carousel items.') : null)" +
    " || ($json.appended_child_status ? 'Instagram carousel item status: ' + $json.appended_child_status.join(', ') : null)" +
    " || ($json.status_code ? 'Instagram container status: ' + $json.status_code : 'The Instagram request failed')";

  const nodes: N8nNode[] = [
    k.ifNode("has media", "={{ ($json.media || []).length > 0 }}", "bool", [x(0), y]),
    k.ifNode("is single", "={{ $json.media.length === 1 }}", "bool", [x(1), y]),
    k.ifNode("is video", "={{ $json.media[0].type === 'video' }}", "bool", [x(2), y]),
    k.http("container image", "POST", create, [
      { name: "image_url", value: "={{ $json.media[0].url }}" },
      { name: "caption", value: "={{ $json.caption }}" },
    ], [x(3), y + 120], loc),
    k.http("container reel", "POST", create, [
      { name: "media_type", value: "REELS" },
      { name: "video_url", value: "={{ $json.media[0].url }}" },
      { name: "caption", value: "={{ $json.caption }}" },
      { name: "share_to_feed", value: "true" },
    ], [x(3), y], loc),
    ...children.nodes,
    k.http("container carousel", "POST", create, [
      { name: "media_type", value: "CAROUSEL" },
      { name: "children", value: "={{ $json.appended_child_id.join(',') }}" },
      { name: "caption", value: "={{ $json.caption }}" },
    ], [x(13), y + 420], loc),
    k.ifNode("container ok", "={{ $json.id }}", "exists", [x(4), y]),
    k.set("started", { started_ms: "={{ String(Date.now()) }}" }, [x(4), y + 60], true),
    k.wait("wait", WAIT_SECONDS, [x(5), y]),
    k.http("status", "GET", `=${g}/{{ ${container} }}?fields=status_code`, [], [x(6), y]),
    k.ifNode("finished", "={{ $json.status_code }}", "equals", [x(7), y], "FINISHED"),
    k.ifNode("processing", `={{ $json.status_code === 'IN_PROGRESS' && Date.now() - Number($('${n.started}').item.json.started_ms) < ${POLL_BUDGET_MS} }}`, "bool", [x(7), y + 160]),
    k.http("publish", "POST", `${g}/${ig}/media_publish`, [{ name: "creation_id", value: `={{ ${container} }}` }], [x(8), y]),
    k.ifNode("published", "={{ $json.id }}", "exists", [x(9), y]),
    k.http("permalink", "GET", `=${g}/{{ $json.id }}?fields=permalink`, [], [x(10), y]),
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
    [n.hasMedia]: { main: [[lnk(n.isSingle)], [lnk(n.reportFail)]] },
    [n.isSingle]: { main: [[lnk(n.isVideo)], [lnk(children.entry)]] },
    [n.isVideo]: { main: [[lnk(n.containerReel)], [lnk(n.containerImage)]] },
    [n.containerImage]: { main: [[lnk(n.containerOk)]] },
    [n.containerReel]: { main: [[lnk(n.containerOk)]] },
    [n.containerCarousel]: { main: [[lnk(n.containerOk)]] },
    [n.containerOk]: { main: [[lnk(n.started)], [lnk(n.reportFail)]] },
    [n.started]: { main: [[lnk(n.wait)]] },
    [n.wait]: { main: [[lnk(n.status)]] },
    [n.status]: { main: [[lnk(n.finished)]] },
    [n.finished]: { main: [[lnk(n.publish)], [lnk(n.processing)]] },
    [n.processing]: { main: [[lnk(n.wait)], [lnk(n.reportFail)]] },
    [n.publish]: { main: [[lnk(n.published)]] },
    [n.published]: { main: [[lnk(n.permalink)], [lnk(n.reportFail)]] },
    [n.permalink]: { main: [[lnk(n.reportOk)]] },
  };
  // Carousel children sub-flow: ready -> parent container; its two failure exits -> report failed.
  const [childrenOk, pending] = children.failNodes;
  connections[children.readyNode] = { main: [[lnk(n.containerCarousel)], connections[children.readyNode].main[1]] };
  connections[childrenOk] = { main: [connections[childrenOk].main[0], [lnk(n.reportFail)]] };
  connections[pending] = { main: [connections[pending].main[0], [lnk(n.reportFail)]] };
  return { nodes, connections };
}
