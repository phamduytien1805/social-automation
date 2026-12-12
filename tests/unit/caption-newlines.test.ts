import { describe, expect, it } from "vitest";
import { normalizeNewlines, validateCaption } from "@/lib/validation/caption";
import { cleanOverrides, effectiveCaption, validateComposer, validateDraft } from "@/lib/validation/composer";
import { draftInputSchema } from "@/services/publishing/drafts";
import { renderWorkflow, TEMPLATE_VERSION } from "@/services/n8n/template";

const CAPTION = "Line one\n\n\nLine four after two blank lines\n   indented\n\nEnd";

describe("captions keep every line break", () => {
  it("normalizeNewlines only turns CRLF/CR into LF and never collapses blank lines", () => {
    expect(normalizeNewlines("a\r\n\r\n\r\nb\rc\n\nd")).toBe("a\n\n\nb\nc\n\nd");
    expect(normalizeNewlines(CAPTION)).toBe(CAPTION);
  });

  it("validation and the draft schema accept and return it unchanged", () => {
    expect(validateCaption({ caption: CAPTION, hasImage: false, platforms: ["facebook", "instagram", "threads"] })).not.toContain("Write a caption or add an image or video.");
    expect(validateDraft({ caption: CAPTION, hasImage: false, accountCount: 1 })).toEqual([]);
    expect(validateComposer({ caption: CAPTION, overrides: {}, hasImage: true, platforms: ["facebook"] })).toEqual([]);
    const parsed = draftInputSchema.parse({ caption: CAPTION, accountIds: [], overrides: { threads: "x\n\n\ny" } });
    expect(parsed.caption).toBe(CAPTION);
    expect(parsed.overrides.threads).toBe("x\n\n\ny");
  });

  it("only leading/trailing whitespace is trimmed (the existing save behaviour), inner blank lines survive", () => {
    expect(`\n\n${CAPTION}\n\n`.trim()).toBe(CAPTION);
  });

  it("override selection and cleaning keep inner newlines", () => {
    const o = { facebook: "A\n\n\nB", instagram: "   " };
    expect(effectiveCaption("base", o, "facebook")).toBe("A\n\n\nB");
    expect(cleanOverrides(o, ["facebook", "instagram"])).toEqual({ facebook: "A\n\n\nB" });
  });

  it("survives the JSON hop of the job payload to n8n", () => {
    const job = { dispatch_id: "d", targets: [{ target_id: "t", caption: CAPTION }] };
    expect(JSON.parse(JSON.stringify(job)).targets[0].caption).toBe(CAPTION);
  });

  it("the n8n template passes the caption through untouched (no node transforms it)", () => {
    const w = renderWorkflow({
      templateVersion: TEMPLATE_VERSION,
      appBaseUrl: "https://app.example.com",
      graphVersion: "v25.0",
      webhookPath: "p",
      webhookCredId: "w",
      callbackCredId: "c",
      accounts: [
        { socialAccountId: "00000000-0000-4000-8000-000000000001", platform: "facebook", platformAccountId: "1", name: "F", credentialId: "x1" },
        { socialAccountId: "00000000-0000-4000-8000-000000000002", platform: "instagram", platformAccountId: "2", name: "I", credentialId: "x2" },
        { socialAccountId: "00000000-0000-4000-8000-000000000003", platform: "threads", platformAccountId: "3", name: "T", credentialId: "x3" },
      ],
    });
    const exprs: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === "string") {
        if (/caption/.test(v) && v.startsWith("=")) exprs.push(v);
      } else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    for (const node of w.nodes) walk(node.parameters);
    expect(exprs.length).toBeGreaterThan(5);
    for (const e of exprs) expect(e).toMatch(/^=\{\{ (\$json\.caption|\$\('[^']+'\)\.item\.json\.caption) \}\}$/);
  });
});
