/* eslint-disable @typescript-eslint/no-explicit-any -- n8n execution JSON is untyped */
/**
 * Live smoke test of the rendered workflow's EXPRESSIONS and item pairing on the REAL n8n in N8N_BASE_URL (.env.local).
 * Manual, operator-run:  pnpm exec tsx scripts/n8n-template-smoke.ts
 *
 * It renders the real template (all shapes, 3 accounts), then swaps every Graph / Threads HTTP node for a Set node with a
 * canned response and every "Report" node for a Set node that records the body it WOULD send. Nothing leaves n8n: no
 * credentials are used and nothing is published. The workflow is named `zz-test-...`, is webhook-triggered with a random
 * path, and is deleted in `finally`. It never touches any other n8n object. Secrets are never printed.
 */
import { randomUUID } from "node:crypto";
import { config as loadEnv } from "dotenv";
import { createN8nClient } from "../src/services/n8n/n8n-client";
import { renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "../src/services/n8n/template";

loadEnv({ path: ".env.local", quiet: true });

const ok = (cond: unknown, msg: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) process.exitCode = 1;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Node = { name: string; type: string; parameters: Record<string, any>; [k: string]: unknown };

const FB = "00000000-0000-4000-8000-0000000000f1";
const IG = "00000000-0000-4000-8000-0000000000a1";
const TH = "00000000-0000-4000-8000-0000000000b1";
const accounts: RenderAccount[] = [
  { socialAccountId: FB, platform: "facebook", platformAccountId: "101", name: "Page", credentialId: "c1" },
  { socialAccountId: IG, platform: "instagram", platformAccountId: "17841", name: "ig", credentialId: "c2" },
  { socialAccountId: TH, platform: "threads", platformAccountId: "99001", name: "th", credentialId: "c3" },
];
const img = (n: number) => ({ url: `https://example.test/i${n}.jpg`, type: "image" });
const vid = (n: number) => ({ url: `https://example.test/v${n}.mp4`, type: "video" });
const targetDefs: [string, string, string, { url: string; type: string }[]][] = [
  ["fb-none", FB, "101", []], ["fb-photo", FB, "101", [img(1)]], ["fb-video", FB, "101", [vid(1)]], ["fb-multi", FB, "101", [img(1), img(2), img(3)]], ["fb-mixed", FB, "101", [img(1), vid(1)]],
  ["ig-none", IG, "17841", []], ["ig-image", IG, "17841", [img(1)]], ["ig-reel", IG, "17841", [vid(1)]], ["ig-carousel-a", IG, "17841", [img(1), vid(2), img(3)]], ["ig-carousel-b", IG, "17841", [img(4), img(5)]],
  ["ig-carousel-bad", IG, "17841", [img(1), { url: "https://example.test/bad.jpg", type: "image" }]], ["ig-image-errstat", IG, "17841", [{ url: "https://example.test/errstat.jpg", type: "image" }]], ["th-carousel-bad", TH, "99001", [img(1), { url: "https://example.test/bad.jpg", type: "image" }]],
  ["th-text", TH, "99001", []], ["th-image", TH, "99001", [img(1)]], ["th-video", TH, "99001", [vid(1)]], ["th-carousel-a", TH, "99001", [img(1), vid(2)]], ["th-carousel-b", TH, "99001", [img(3), img(4), img(5)]],
];
// Targets that carry a location (template v6). Videos and Threads are included on purpose: the app never sends a
// location_id for them, but even if one arrived the template must not tag Facebook videos, carousel children or Threads.
const LOC = "108458769184485";
const withLocation = new Set(["fb-none", "fb-photo", "fb-video", "fb-multi", "ig-image", "ig-reel", "ig-carousel-a", "th-image", "th-carousel-a"]);
const targets = targetDefs.map(([id, acct, pid, media]) => ({ target_id: id, post_id: `p-${id}`, platform: "x", social_account_id: acct, platform_account_id: pid, caption: `caption ${id}`, attempt_count: 1, platform_container_id: null, media, location_id: withLocation.has(id) ? LOC : null }));

function canned(name: string): string {
  const poll = "$runIndex === 0 ? 'IN_PROGRESS' : 'FINISHED'";
  if (/(IG|TH) child status \d+$/.test(name)) return `{ status_code: ${poll}, status: ${poll} }`;
  if (/^(IG|TH) status \d+$/.test(name)) {
    const cont = `$('${name.replace(" status ", " container ok ")}').item.json.id`;
    const st = `${cont}.includes('errstat') ? 'ERROR' : (${poll})`;
    return `{ status_code: ${st}, status: ${st} }`;
  }
  if (/(IG|TH) child \d+$/.test(name)) return "{ id: ($json.media?.url ?? '').includes('bad') ? '' : 'c:' + $json.media.url }";
  if (/ permalink \d+$/.test(name)) return "{ permalink: 'https://example.test/p/1' }";
  if (/ publish \d+$/.test(name)) return "{ id: 'media-' + $itemIndex }";
  if (/^Photo to |^Post to /.test(name)) return "{ id: 'pg_' + $itemIndex, post_id: 'pg_' + $itemIndex }";
  if (/FB feed/.test(name)) return "{ id: 'pg_feed' }";
  if (/FB video \d+$/.test(name)) return "{ id: 'vid_1' }";
  return "{ id: 'c:' + ($json.media?.url ?? $json.media?.[0]?.url ?? $json.caption) }";
}

function neuter(nodes: Node[]): Node[] {
  return nodes.map((n) => {
    const base = { id: (n as any).id, name: n.name, position: (n as any).position };
    const set = (fields: [string, string][]): Node => ({
      ...base,
      type: "n8n-nodes-base.set",
      typeVersion: 3.4,
      parameters: { mode: "manual", assignments: { assignments: fields.map(([name, value], i) => ({ id: `${base.id}-${i}`, name, value, type: "string" })) }, includeOtherFields: false, options: {} },
    });
    if (n.name === "Webhook") return { ...n, parameters: { ...n.parameters, authentication: "none" }, credentials: undefined };
    if (n.name === "Load job") return { ...base, type: "n8n-nodes-base.set", typeVersion: 3.4, parameters: { mode: "manual", assignments: { assignments: [{ id: "t", name: "targets", value: "={{ $json.body.targets }}", type: "array" }] }, includeOtherFields: false, options: {} } } as Node;
    if (n.type === "n8n-nodes-base.wait") return { ...n, parameters: { ...n.parameters, amount: 1 } };
    if (n.type === "n8n-nodes-base.httpRequest") {
      const url = String(n.parameters.url);
      if (url.includes("/api/internal/results")) {
        const expr = String(n.parameters.jsonBody).replace(/^=\{\{\s*/, "").replace(/\s*\}\}$/, "");
        return set([["body", `={{ JSON.stringify(${expr}) }}`]]);
      }
      const fields = canned(n.name);
      // Record what would be sent (evaluated parameter expressions) so the test can assert on it.
      const params: { name: string; value: string }[] = n.parameters.bodyParameters?.parameters ?? [];
      const jsonExpr = n.parameters.jsonBody ? String(n.parameters.jsonBody).replace(/^=\{\{\s*/, "").replace(/\s*\}\}$/, "") : null;
      const sent = jsonExpr ?? `{ ${params.map((p) => `${JSON.stringify(p.name)}: ${String(p.value).startsWith("=") ? String(p.value).replace(/^=\{\{\s*/, "").replace(/\s*\}\}$/, "") : JSON.stringify(p.value)}`).join(", ")} }`;
      // Evaluate the canned object into flat fields so downstream expressions read them like a real HTTP response.
      const keys = [...fields.matchAll(/(\w+):/g)].map((m) => m[1]);
      // The (evaluated) request URL too: the optional location parameter lives in the URL (see kit.ts locationSuffix).
      const urlValue = url.startsWith("=") ? url : `=${url.replace(/\{\{/g, "{ {")}`;
      return set([...keys.map((k): [string, string] => [k, `={{ (${fields}).${k} }}`]), ["_sent", `={{ JSON.stringify(${sent}) }}`], ["_url", urlValue]]);
    }
    return n;
  });
}

async function main() {
  const base = process.env.N8N_BASE_URL;
  const apiKey = process.env.N8N_API_KEY;
  if (!base || !apiKey) throw new Error("N8N_BASE_URL / N8N_API_KEY missing");
  const basic = process.env.N8N_BASIC_AUTH_USER && process.env.N8N_BASIC_AUTH_PASSWORD ? { user: process.env.N8N_BASIC_AUTH_USER, password: process.env.N8N_BASIC_AUTH_PASSWORD } : undefined;
  const hdr: Record<string, string> = { "X-N8N-API-KEY": apiKey, ...(basic ? { Authorization: `Basic ${Buffer.from(`${basic.user}:${basic.password}`).toString("base64")}` } : {}) };
  const client = createN8nClient({ baseUrl: base, apiKey, basicAuth: basic });

  // Stage 1: the real, un-neutered render is accepted by the n8n API and can be activated (throwaway zz-test credentials).
  const credIds: string[] = [];
  let realId = "";
  try {
    const mk = async (n: string) => (credIds.push((await client.createHeaderAuthCredential(`zz-test-${n}-${randomUUID().slice(0, 6)}`, "Authorization", "Bearer zz-not-a-secret")).id), credIds[credIds.length - 1]);
    const [wh, cb, c1, c2, c3] = [await mk("wh"), await mk("cb"), await mk("c1"), await mk("c2"), await mk("c3")];
    const rp = `zz-test-${randomUUID().slice(0, 8)}`;
    const real = renderWorkflow({ templateVersion: TEMPLATE_VERSION, appBaseUrl: "https://app.example.test", graphVersion: "v25.0", webhookPath: rp, webhookCredId: wh, callbackCredId: cb, accounts: accounts.map((a, i) => ({ ...a, credentialId: [c1, c2, c3][i] })), workflowName: rp });
    const w0 = await client.createWorkflow({ name: rp, nodes: real.nodes, connections: real.connections, settings: real.settings });
    realId = w0.id;
    await client.activateWorkflow(realId);
    ok(true, `real render accepted + activated by the n8n API (${real.nodes.length} nodes)`);
  } catch (e) {
    ok(false, `real render rejected: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    if (realId) await client.deleteWorkflow(realId);
    for (const c of credIds) await client.deleteCredential(c);
  }

  const path = `zz-test-${randomUUID().slice(0, 8)}`;
  const w = renderWorkflow({ templateVersion: TEMPLATE_VERSION, appBaseUrl: "https://app.example.test", graphVersion: "v25.0", webhookPath: path, webhookCredId: "x", callbackCredId: "x", accounts, workflowName: path });
  let id = "";
  try {
    const created = await client.createWorkflow({ name: path, nodes: neuter(w.nodes as unknown as Node[]), connections: w.connections, settings: w.settings });
    id = created.id;
    await client.activateWorkflow(id);
    const r = await fetch(`${base}/webhook/${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...hdr }, body: JSON.stringify({ targets }) });
    ok(r.ok, `webhook accepted (${r.status})`);
    let ex: any;
    for (let i = 0; i < 60; i++) {
      await sleep(2000);
      const list = (await (await fetch(`${base}/api/v1/executions?workflowId=${id}&includeData=true`, { headers: hdr })).json()) as any;
      ex = list.data?.[0];
      if (ex && ex.status !== "running" && ex.status !== "new" && ex.status !== "waiting") break;
    }
    ok(ex?.status === "success", `execution finished with status ${ex?.status}`);
    const run = ex?.data?.resultData?.runData ?? {};
    if (ex?.data?.resultData?.error) console.log("execution error:", JSON.stringify(ex.data.resultData.error).slice(0, 500));
    const bodies: Record<string, any> = {};
    for (const [name, runs] of Object.entries<any>(run)) {
      if (!/report/i.test(name)) continue;
      for (const rr of runs) for (const it of rr.data?.main?.[0] ?? []) {
        if (!it.json?.body) continue;
        const res = JSON.parse(it.json.body).results[0];
        bodies[res.target_id] = { node: name, ...res };
      }
    }
    // What the parent-container / feed calls were sent (per run item): children must be this target's own, in media order.
    const sentBy = (re: RegExp) => Object.entries<any>(run).filter(([n]) => re.test(n)).flatMap(([, runs]) => runs.flatMap((rr: any) => (rr.data?.main?.[0] ?? []).map((it: any) => JSON.parse(it.json._sent ?? "{}"))));
    const urlsBy = (re: RegExp) => Object.entries<any>(run).filter(([n]) => re.test(n)).flatMap(([, runs]) => runs.flatMap((rr: any) => (rr.data?.main?.[0] ?? []).map((it: any) => ({ sent: JSON.parse(it.json._sent ?? "{}"), url: String(it.json._url ?? "") }))));
    const urlOf = (re: RegExp, caption: string) => urlsBy(re).find((x) => x.sent.caption === caption || x.sent.message === caption)?.url;
    const fbBase = "https://graph.facebook.com/v25.0/101";
    const igBase = "https://graph.facebook.com/v25.0/17841/media";
    ok(urlOf(/^Post to /, "caption fb-none") === `${fbBase}/feed?place=${LOC}`, "FB text post: ?place=<id> on /feed");
    ok(urlOf(/^Photo to /, "caption fb-photo") === `${fbBase}/photos?place=${LOC}`, "FB single photo: ?place=<id> on /photos");
    ok(urlsBy(/FB feed/)[0]?.url === `${fbBase}/feed?place=${LOC}`, "FB multi-photo feed: ?place=<id> (location survives the Split/Summarize steps)");
    ok(urlsBy(/FB photo unpublished/).every((x) => x.url === `${fbBase}/photos`), "FB multi-photo uploads (published=false): no place");
    ok(urlsBy(/^FB video \d+$/).length === 1 && urlsBy(/^FB video \d+$/).every((x) => x.url === `${fbBase}/videos`), "FB video: never tagged");
    ok(urlOf(/IG container image/, "caption ig-image") === `${igBase}?location_id=${LOC}`, "IG image container: ?location_id=<id>");
    ok(urlOf(/IG container reel/, "caption ig-reel") === `${igBase}?location_id=${LOC}`, "IG REELS container: ?location_id=<id>");
    ok(urlOf(/IG container carousel/, "caption ig-carousel-a") === `${igBase}?location_id=${LOC}`, "IG CAROUSEL parent: ?location_id=<id> (survives the children flow)");
    ok(urlOf(/IG container carousel/, "caption ig-carousel-b") === igBase, "IG carousel without a location: plain URL (no empty parameter)");
    ok(urlsBy(/IG child 17841/).every((x) => x.url === igBase), "IG carousel children: never tagged");
    ok(urlsBy(/^FB feed|^Post to |^Photo to |IG container image/).filter((x) => /caption (fb-none|fb-photo|ig-image)/.test(x.sent.caption ?? x.sent.message ?? "")).length >= 3, "tagged calls were recorded");
    ok(urlsBy(/^TH /).every((x) => !/place|location/.test(x.url)), "Threads nodes: no location parameter at all");
    ok(urlsBy(/IG container image/).filter((x) => x.sent.caption !== "caption ig-image").every((x) => x.url === igBase), "IG container without a location: plain URL");
    const carousels = sentBy(/IG container carousel/);
    ok(carousels.length === 2, `IG: 2 carousel parents created (got ${carousels.length})`);
    const byCaption = (arr: any[], c: string) => arr.find((x) => x.caption === c || x.text === c);
    ok(byCaption(carousels, "caption ig-carousel-a")?.children === "c:https://example.test/i1.jpg,c:https://example.test/v2.mp4,c:https://example.test/i3.jpg", "IG carousel A children = its own 3 items, in order");
    ok(byCaption(carousels, "caption ig-carousel-b")?.children === "c:https://example.test/i4.jpg,c:https://example.test/i5.jpg", "IG carousel B children = its own 2 items");
    ok(byCaption(carousels, "caption ig-carousel-a")?.media_type === "CAROUSEL", "IG carousel parent has media_type=CAROUSEL");
    if (process.env.SMOKE_DEBUG) console.log(JSON.stringify(carousels), JSON.stringify(sentBy(/TH container carousel/)));
    const thc = sentBy(/TH container carousel/);
    ok(byCaption(thc, "caption th-carousel-a")?.children === "c:https://example.test/i1.jpg,c:https://example.test/v2.mp4" && byCaption(thc, "caption th-carousel-b")?.children === "c:https://example.test/i3.jpg,c:https://example.test/i4.jpg,c:https://example.test/i5.jpg", "Threads carousels keep their own children in order");
    const feed = sentBy(/FB feed/);
    ok(feed[0]?.attached_media === JSON.stringify(["c:https://example.test/i1.jpg", "c:https://example.test/i2.jpg", "c:https://example.test/i3.jpg"].map((m) => ({ media_fbid: m }))), "Facebook feed attaches the 3 photo ids in order");
    const reel = sentBy(/IG container reel/);
    ok(reel[0]?.media_type === "REELS" && reel[0]?.video_url === "https://example.test/v1.mp4", "IG reel container params");
    const children = sentBy(/IG child 17841/);
    ok(children.length === 7 && children.filter((c) => c.media_type === "VIDEO").length === 1 && children.every((c) => c.is_carousel_item === true && (c.media_type === "VIDEO" ? c.video_url : c.image_url)), "IG carousel children: JSON bodies (is_carousel_item, image_url | media_type=VIDEO + video_url)");
    ok(/could not create one of the carousel items/.test(bodies["ig-carousel-bad"]?.error ?? ""), "IG carousel with a failed child reports a clear error");
    ok(/could not create one of the carousel items/.test(bodies["th-carousel-bad"]?.error ?? ""), "Threads carousel with a failed child reports a clear error");
    ok(bodies["ig-image-errstat"]?.error === "Instagram container status: ERROR" && bodies["ig-image-errstat"]?.platform_container_id?.includes("errstat"), "IG container ERROR status fails the target and keeps the container id");
    for (const t of targets) {
      const b = bodies[t.target_id];
      const expectFail = ["fb-mixed", "ig-none", "ig-carousel-bad", "ig-image-errstat", "th-carousel-bad"].includes(t.target_id);
      ok(b && b.status === (expectFail ? "failed" : "published"), `${t.target_id}: ${b ? `${b.status} via ${b.node}` : "NO REPORT"}${b?.error ? ` error=${JSON.stringify(b.error)}` : ""}${b?.platform_container_id ? ` container=${b.platform_container_id}` : ""}${b?.permalink ? ` permalink=${b.permalink}` : ""}`);
    }
  } finally {
    if (id) await client.deleteWorkflow(id);
    console.log("cleanup: test workflow deleted");
  }
}
main().catch((e) => {
  console.log("ERROR", e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
