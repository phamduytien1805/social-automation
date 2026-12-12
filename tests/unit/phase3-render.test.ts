import { describe, expect, it } from "vitest";
import { hashWorkflow, renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "@/services/n8n/template";
/** URL of a Graph node without the optional location suffix expression (template v6). */
const stripLocation = (u: unknown) => String(u).replace(/^=/, "").replace(/\{\{[\s\S]*\}\}$/, "");

const acc = (n: number): RenderAccount => ({
  socialAccountId: `00000000-0000-4000-8000-00000000000${n}`,
  platform: "facebook",
  platformAccountId: `10${n}`,
  name: `Page ${n}`,
  credentialId: `cred-${n}`,
});
const input = (accounts: RenderAccount[], over: Record<string, unknown> = {}) => ({
  templateVersion: TEMPLATE_VERSION,
  appBaseUrl: "https://app.example.com",
  graphVersion: "v25.0",
  webhookPath: "abc123",
  webhookCredId: "wh-cred",
  callbackCredId: "cb-cred",
  accounts,
  ...over,
});
type Rule = { conditions: { conditions: { rightValue: string }[] } };
type Node = { name: string; type: string; parameters: Record<string, unknown> & { rules: { values: Rule[] }; options: { fallbackOutput: string }; url: string; jsonBody: string }; credentials?: Record<string, { id: string }> };

describe("renderWorkflow", () => {
  it("is deterministic (same input, same JSON and hash; account order does not matter)", () => {
    const a = renderWorkflow(input([acc(1), acc(2)]));
    const b = renderWorkflow(input([acc(2), acc(1)]));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(hashWorkflow(a)).toBe(hashWorkflow(b));
    expect(hashWorkflow(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashWorkflow(renderWorkflow(input([acc(1)])))).not.toBe(hashWorkflow(a));
  });

  it("renders one Switch output and one Post node per account, plus a fallback", () => {
    const w = renderWorkflow(input([acc(1), acc(2), acc(3)]));
    const sw = w.nodes.find((n) => n.type === "n8n-nodes-base.switch")! as unknown as Node;
    expect(sw.parameters.rules.values).toHaveLength(3);
    expect(sw.parameters.options.fallbackOutput).toBe("extra");
    const posts = w.nodes.filter((n) => n.name.startsWith("Post to ")) as unknown as Node[];
    expect(posts).toHaveLength(3);
    expect(posts.map((p) => p.credentials!.httpHeaderAuth.id).sort()).toEqual(["cred-1", "cred-2", "cred-3"]);
    expect(w.connections["Route by account"].main).toHaveLength(4); // 3 accounts + fallback
    expect(w.connections["Route by account"].main[3][0].node).toBe("Report no credential");
    for (const p of posts) expect(w.connections[p.name].main[0][0].node).toBe("Report result");
    // each rule matches its own app account id
    expect(sw.parameters.rules.values.map((r) => r.conditions.conditions[0].rightValue).sort()).toEqual(
      [acc(1), acc(2), acc(3)].map((a) => a.socialAccountId).sort(),
    );
    // node names unique, every connection target exists
    const names = w.nodes.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of Object.values(w.connections)) for (const out of c.main) for (const l of out) expect(names).toContain(l.node);
  });

  it("zero accounts is a valid workflow that only reports failures", () => {
    const w = renderWorkflow(input([]));
    expect(w.nodes.some((n) => n.type === "n8n-nodes-base.switch")).toBe(false);
    expect(w.nodes.some((n) => n.name.startsWith("Post to "))).toBe(false);
    expect(w.connections["Split targets"].main[0][0].node).toBe("Report no credential");
    const names = w.nodes.map((n) => n.name);
    for (const c of Object.values(w.connections)) for (const out of c.main) for (const l of out) expect(names).toContain(l.node);
  });

  it("injects appBaseUrl, graph version, webhook path and credential ids", () => {
    const w = renderWorkflow(input([acc(1)], { appBaseUrl: "https://other.example.org/", graphVersion: "v27.0", webhookPath: "p-xyz" }));
    const byName = (n: string) => w.nodes.find((x) => x.name === n)! as unknown as Node;
    expect(byName("Webhook").parameters).toMatchObject({ path: "p-xyz", httpMethod: "POST", authentication: "headerAuth", responseMode: "onReceived" });
    expect(byName("Webhook").credentials!.httpHeaderAuth.id).toBe("wh-cred");
    expect(byName("Load job").parameters.url).toBe("=https://other.example.org/api/internal/jobs/{{ $json.body.dispatch_id }}");
    expect(byName("Load job").credentials!.httpHeaderAuth.id).toBe("cb-cred");
    expect(byName("Report result").parameters.url).toBe("https://other.example.org/api/internal/results");
    expect(byName("Report result").parameters.jsonBody).toContain("$execution.id");
    expect(byName("Report no credential").credentials!.httpHeaderAuth.id).toBe("cb-cred");
    const post = w.nodes.find((n) => n.name.startsWith("Post to "))! as unknown as Node;
    expect(stripLocation(post.parameters.url)).toBe("https://graph.facebook.com/v27.0/101/feed");
    expect(JSON.stringify(w)).not.toContain("APP_BASE_URL");
  });
});
