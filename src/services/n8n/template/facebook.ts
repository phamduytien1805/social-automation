/** Facebook Page fragment: one "Post to <name>" node per connected Page. */
import { credRef, type N8nNode } from "./base";
import { stableId } from "./ids";

export interface FacebookAccount {
  socialAccountId: string;
  platform: "facebook";
  platformAccountId: string;
  name: string;
  credentialId: string;
}

export const postNodeName = (a: FacebookAccount) => `Post to ${a.name} (${a.platformAccountId})`;
export const photoNodeName = (a: FacebookAccount) => `Photo to ${a.platformAccountId}`;
export const hasImageNodeName = (a: FacebookAccount) => `Has image ${a.platformAccountId}`;

/** IF node: true output = items whose target carries at least one image. */
export function hasImageNode(name: string, seed: string, position: [number, number]): N8nNode {
  return {
    id: stableId(`node:${seed}`),
    name,
    type: "n8n-nodes-base.if",
    typeVersion: 2.2,
    position,
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [
          {
            id: stableId(`cond:${seed}`),
            leftValue: "={{ ($json.media || []).length > 0 }}",
            rightValue: "",
            operator: { type: "boolean", operation: "true", singleValue: true },
          },
        ],
        combinator: "and",
      },
      options: {},
    },
  };
}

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
      url: `https://graph.facebook.com/${graphVersion}/${a.platformAccountId}/photos`,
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
      url: `https://graph.facebook.com/${graphVersion}/${a.platformAccountId}/feed`,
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
