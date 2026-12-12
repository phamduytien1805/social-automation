/**
 * Facebook Page fragment (Page token as Bearer). Shapes by `media` of the target:
 *   none            -> POST /{page}/feed (message)                      node "Post to <name> (<id>)"
 *   1 image         -> POST /{page}/photos (url, caption)               node "Photo to <id>"
 *   1 video         -> POST /{page}/videos (file_url, description)      node "FB video <id>"
 *   2+ images       -> per photo POST /{page}/photos (url, published=false) -> group the ids ->
 *                      POST /{page}/feed (message, attached_media=[{"media_fbid":..},..])
 *   video + others  -> failed with "Facebook posts can have photos or a single video, not both." (the app blocks it earlier)
 * `place=<location page id>` is added to /photos (single), /feed (text) and the final /feed of the multi-photo shape, only
 * when the target has a location (`location_id`, never set for videos; see kit.ts `locationSuffix`). Template v6.
 * All outputs go to the shared "Report result" node (published when the response has an id).
 */
import { credRef, type N8nNode } from "./base";
import { FB_MIX_MESSAGE } from "@/lib/validation/media-set";
import { stableId } from "./ids";
import { lnk, makeKit, withLocation, x, type Conn, type LocationParam } from "./kit";
import { NODE } from "./base";

export interface FacebookAccount {
  socialAccountId: string;
  platform: "facebook";
  platformAccountId: string;
  name: string;
  credentialId: string;
}

export const postNodeName = (a: FacebookAccount) => `Post to ${a.name} (${a.platformAccountId})`;
export const photoNodeName = (a: FacebookAccount) => `Photo to ${a.platformAccountId}`;
const PLACE: LocationParam = { splitName: NODE.split, param: "place" };
export const hasMediaNodeName = (a: FacebookAccount) => `FB has media ${a.platformAccountId}`;

/** Image post: POST /{page-id}/photos with `url` + `caption` (Meta fetches the signed URL). */
export function facebookPhotoNode(a: FacebookAccount, graphVersion: string, position: [number, number]): N8nNode {
  return {
    id: stableId(`node:fb-photo:${a.socialAccountId}`),
    name: photoNodeName(a),
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    parameters: {
      method: "POST",
      url: withLocation(`https://graph.facebook.com/${graphVersion}/${a.platformAccountId}/photos`, PLACE),
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      sendBody: true,
      contentType: "form-urlencoded",
      specifyBody: "keypair",
      bodyParameters: {
        parameters: [
          { name: "url", value: "={{ $json.media[0].url }}" },
          { name: "caption", value: "={{ $json.caption }}" },
        ],
      },
      options: { response: { response: { neverError: true } } },
    },
    credentials: credRef(a.credentialId),
    onError: "continueRegularOutput",
  };
}

export function facebookPostNode(a: FacebookAccount, graphVersion: string, position: [number, number]): N8nNode {
  return {
    id: stableId(`node:fb-post:${a.socialAccountId}`),
    name: postNodeName(a),
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    // The URL embeds the Page id of THIS branch (not the item's), so a branch can only ever post to its own Page.
    parameters: {
      method: "POST",
      url: withLocation(`https://graph.facebook.com/${graphVersion}/${a.platformAccountId}/feed`, PLACE),
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      sendBody: true,
      contentType: "form-urlencoded",
      specifyBody: "keypair",
      bodyParameters: { parameters: [{ name: "message", value: "={{ $json.caption }}" }] },
      // Graph errors come back as a JSON body; pass them to "Report result" instead of failing the node.
      options: { response: { response: { neverError: true } } },
    },
    credentials: credRef(a.credentialId),
    onError: "continueRegularOutput",
  };
}

/** Switch rule: route items of this app account to its branch. */
export function facebookSwitchRule(a: { socialAccountId: string; platformAccountId: string; name: string }) {
  return {
    outputKey: `${a.name} (${a.platformAccountId})`,
    renameOutput: true,
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [
        {
          id: stableId(`cond:${a.socialAccountId}`),
          leftValue: "={{ $json.social_account_id }}",
          rightValue: a.socialAccountId,
          operator: { type: "string", operation: "equals" },
        },
      ],
      combinator: "and",
    },
  };
}

/** Branch nodes + connections. Entry node (target of the Switch output) is `hasMediaNodeName(a)`. */
export function facebookBranch(
  a: FacebookAccount,
  o: { graphVersion: string; appBaseUrl: string; callbackCredId: string; y: number },
): { nodes: N8nNode[]; connections: Conn } {
  const k = makeKit("FB", a, o.appBaseUrl, o.callbackCredId);
  const n = k.name;
  const g = `https://graph.facebook.com/${o.graphVersion}/${a.platformAccountId}`;
  const y = o.y;
  const entry = hasMediaNodeName(a);

  const nodes: N8nNode[] = [
    k.ifNode("has media", "={{ ($json.media || []).length > 0 }}", "bool", [x(0), y]),
    k.ifNode("is single", "={{ $json.media.length === 1 }}", "bool", [x(1), y + 120]),
    k.ifNode("is video", "={{ $json.media[0].type === 'video' }}", "bool", [x(2), y + 120]),
    k.ifNode("all images", "={{ $json.media.every(m => m.type === 'image') }}", "bool", [x(2), y + 360]),
    facebookPostNode(a, o.graphVersion, [x(3), y]),
    facebookPhotoNode(a, o.graphVersion, [x(3), y + 240]),
    k.http("video", "POST", `${g}/videos`, [
      { name: "file_url", value: "={{ $json.media[0].url }}" },
      { name: "description", value: "={{ $json.caption }}" },
    ], [x(3), y + 120]),
    // Keeps the Graph response (id / error object) and adds the watch URL for Report result.
    k.set("video tag", { permalink_override: "={{ $json.id ? 'https://www.facebook.com/watch/?v=' + $json.id : '' }}" }, [x(4), y + 120], true),
    k.set("mixed", { error: FB_MIX_MESSAGE }, [x(3), y + 480]),
    k.splitOut("split media", "media", [x(3), y + 360]),
    k.http("photo unpublished", "POST", `${g}/photos`, [
      { name: "url", value: "={{ $json.media.url }}" },
      { name: "published", value: "false" },
    ], [x(4), y + 360]),
    k.set(
      "photo tag",
      {
        target_id: `={{ $('${n("split media")}').item.json.target_id }}`,
        caption: `={{ $('${n("split media")}').item.json.caption }}`,
        child_id: "={{ $json.id || 'FAILED' }}",
        child_error: "={{ ($json.error && $json.error.message) || '' }}",
      },
      [x(5), y + 360],
    ),
    k.summarize("photo group", ["child_id", "child_error"], [x(6), y + 360]),
    k.ifNode("photos ok", "={{ !$json.appended_child_id.includes('FAILED') }}", "bool", [x(7), y + 360]),
    k.http("feed", "POST", `${g}/feed`, [
      { name: "message", value: "={{ $json.caption }}" },
      { name: "attached_media", value: "={{ JSON.stringify($json.appended_child_id.map(id => ({ media_fbid: id }))) }}" },
    ], [x(8), y + 360], PLACE),
    k.set("photos failed", { error: "={{ $json.appended_child_error.find(e => e) || 'Facebook could not upload one of the photos.' }}" }, [x(8), y + 480]),
  ];

  const report = lnk(NODE.report);
  const connections: Conn = {
    [entry]: { main: [[lnk(n("is single"))], [lnk(postNodeName(a))]] },
    [n("is single")]: { main: [[lnk(n("is video"))], [lnk(n("all images"))]] },
    [n("is video")]: { main: [[lnk(n("video"))], [lnk(photoNodeName(a))]] },
    [n("all images")]: { main: [[lnk(n("split media"))], [lnk(n("mixed"))]] },
    [postNodeName(a)]: { main: [[report]] },
    [photoNodeName(a)]: { main: [[report]] },
    [n("video")]: { main: [[lnk(n("video tag"))]] },
    [n("video tag")]: { main: [[report]] },
    [n("mixed")]: { main: [[report]] },
    [n("split media")]: { main: [[lnk(n("photo unpublished"))]] },
    [n("photo unpublished")]: { main: [[lnk(n("photo tag"))]] },
    [n("photo tag")]: { main: [[lnk(n("photo group"))]] },
    [n("photo group")]: { main: [[lnk(n("photos ok"))]] },
    [n("photos ok")]: { main: [[lnk(n("feed"))], [lnk(n("photos failed"))]] },
    [n("feed")]: { main: [[report]] },
    [n("photos failed")]: { main: [[report]] },
  };
  return { nodes, connections };
}
