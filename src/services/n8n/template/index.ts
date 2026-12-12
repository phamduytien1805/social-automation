/**
 * Renders a user's complete n8n workflow from code (architecture C1). Pure and deterministic: the same input
 * always yields byte-identical JSON, so `renderedHash` can be compared to skip no-op updates.
 *
 * Webhook -> Load job -> Split targets -> Route by account (Switch, one output per connected account)
 *   -> per-platform branch (branches on the target's media shape) -> Report result;   Switch fallback -> Report no credential.
 * With zero accounts the Switch is dropped: Split targets -> Report no credential.
 */
import { loadJobNode, NODE, noCredentialNode, reportResultNode, splitNode, webhookNode, type N8nNode } from "./base";
import { facebookBranch, facebookSwitchRule, hasMediaNodeName, type FacebookAccount } from "./facebook";
import { canonicalJson, sha256, stableId } from "./ids";
import { igNames, instagramBranch, type InstagramAccount } from "./instagram";
import { thNames, threadsBranch, type ThreadsAccount } from "./threads";

/**
 * v6: native location tagging (`place` on Facebook feed/photos, `location_id` on Instagram image/REELS/CAROUSEL containers,
 *     only when the target has a location).
 * v5: retryOnFail (5 tries, 5 s apart) on every report node (results callback).
 * v4: multi-image carousels + video on all three platforms (media-shape branching, status polling for video).
 * v3: Threads branches. v2: Instagram branches, Facebook photo posts.
 */
export const TEMPLATE_VERSION = 6;
export type { FacebookAccount, InstagramAccount, ThreadsAccount };
export type RenderAccount = FacebookAccount | InstagramAccount | ThreadsAccount;

export interface RenderInput {
  templateVersion: number;
  appBaseUrl: string;
  graphVersion: string;
  webhookPath: string;
  webhookCredId: string;
  callbackCredId: string;
  accounts: RenderAccount[];
  /** Display name of the workflow in n8n. */
  workflowName?: string;
}

export interface RenderedWorkflow {
  name: string;
  nodes: N8nNode[];
  connections: Record<string, { main: { node: string; type: "main"; index: number }[][] }>;
  settings: { executionOrder: "v1" };
}

const link = (node: string) => ({ node, type: "main" as const, index: 0 });

export function renderWorkflow(input: RenderInput): RenderedWorkflow {
  const base = input.appBaseUrl.replace(/\/+$/, "");
  // Deterministic order independent of the caller's ordering.
  const accounts = [...input.accounts].sort((a, b) => (a.socialAccountId < b.socialAccountId ? -1 : a.socialAccountId > b.socialAccountId ? 1 : 0));
  const n = accounts.length;
  const colX = 880;
  // Every account gets a horizontal lane; Instagram lanes are taller (loop + failure row).
  const laneH = (a: RenderAccount) => (a.platform === "instagram" || a.platform === "threads" ? 1100 : 640);
  const laneY: number[] = [];
  accounts.reduce((y, a) => (laneY.push(y), y + laneH(a)), 0);
  const rowY = (i: number) => (i < laneY.length ? laneY[i] : (laneY[i - 1] ?? 0) + laneH(accounts[i - 1]));

  const nodes: N8nNode[] = [
    webhookNode(input.webhookPath, input.webhookCredId),
    loadJobNode(base, input.callbackCredId),
    splitNode(),
  ];
  const connections: RenderedWorkflow["connections"] = {
    [NODE.webhook]: { main: [[link(NODE.loadJob)]] },
    [NODE.loadJob]: { main: [[link(NODE.split)]] },
  };

  if (n === 0) {
    nodes.push(noCredentialNode(base, input.callbackCredId, [660, 0]));
    connections[NODE.split] = { main: [[link(NODE.noCredential)]] };
  } else {
    nodes.push({
      id: stableId("node:route"),
      name: NODE.route,
      type: "n8n-nodes-base.switch",
      typeVersion: 3,
      position: [660, 0],
      parameters: { rules: { values: accounts.map(facebookSwitchRule) }, options: { fallbackOutput: "extra" } },
    });
    connections[NODE.split] = { main: [[link(NODE.route)]] };
    const outputs: ReturnType<typeof link>[][] = [];
    accounts.forEach((a, i) => {
      const y = rowY(i);
      if (a.platform === "instagram") {
        const b = instagramBranch(a, { graphVersion: input.graphVersion, appBaseUrl: base, callbackCredId: input.callbackCredId, splitName: NODE.split, y });
        nodes.push(...b.nodes);
        Object.assign(connections, b.connections);
        outputs.push([link(igNames(a).entry)]);
      } else if (a.platform === "threads") {
        const b = threadsBranch(a, { appBaseUrl: base, callbackCredId: input.callbackCredId, splitName: NODE.split, y });
        nodes.push(...b.nodes);
        Object.assign(connections, b.connections);
        outputs.push([link(thNames(a).entry)]);
      } else {
        const b = facebookBranch(a, { graphVersion: input.graphVersion, appBaseUrl: base, callbackCredId: input.callbackCredId, y });
        nodes.push(...b.nodes);
        Object.assign(connections, b.connections);
        outputs.push([link(hasMediaNodeName(a))]);
      }
    });
    outputs.push([link(NODE.noCredential)]); // fallback output is the last one
    connections[NODE.route] = { main: outputs };
    nodes.push(reportResultNode(base, input.callbackCredId, [colX + 460, 0]));
    nodes.push(noCredentialNode(base, input.callbackCredId, [colX, rowY(n)]));
  }

  return {
    name: input.workflowName ?? "Social Publisher (managed)",
    nodes,
    connections,
    settings: { executionOrder: "v1" },
  };
}

/** Hash of the canonical rendered JSON (stored as n8n_workflows.rendered_hash). */
export const hashWorkflow = (w: RenderedWorkflow) => sha256(canonicalJson(w));
