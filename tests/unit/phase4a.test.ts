import { describe, expect, it } from "vitest";
import { countHashtags, validateCaption } from "@/lib/validation/caption";
import { checkInstagramAspect, finalizeBodySchema, fitWithin, padToInstagramRatio, storedObjectSchema } from "@/lib/validation/media";
import { normalizeError } from "@/services/publishing/error";
import { createGraphClient } from "@/services/meta/graph";
import { hashWorkflow, renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "@/services/n8n/template";
/** URL of a Graph node without the optional location suffix expression (template v6). */
const stripLocation = (u: unknown) => String(u).replace(/^=/, "").replace(/\{\{[\s\S]*\}\}$/, "");

const U = "11111111-1111-4111-8111-111111111111";
const F = "22222222-2222-4222-8222-222222222222";

describe("media validation", () => {
  it("accepts Instagram feed ratios 4:5 .. 1.91:1 and rejects others", () => {
    expect(checkInstagramAspect(1080, 1350)).toBeNull(); // 4:5
    expect(checkInstagramAspect(1080, 1080)).toBeNull();
    expect(checkInstagramAspect(1910, 1000)).toBeNull(); // 1.91
    expect(checkInstagramAspect(1000, 1500)).toMatch(/too tall/);
    expect(checkInstagramAspect(3000, 1000)).toMatch(/too wide/);
    expect(checkInstagramAspect(0, 10)).toMatch(/size/);
  });
  it("fits within 1440 px without upscaling and pads to a valid ratio", () => {
    expect(fitWithin(4000, 2000)).toEqual({ width: 1440, height: 720 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    const tall = padToInstagramRatio(1000, 2000);
    expect(checkInstagramAspect(tall.width, tall.height)).toBeNull();
    const wide = padToInstagramRatio(4000, 1000);
    expect(checkInstagramAspect(wide.width, wide.height)).toBeNull();
    expect(padToInstagramRatio(1000, 1000)).toEqual({ width: 1000, height: 1000 });
  });
  it("finalize body requires {uid}/{uuid}.jpg paths; stored object must be JPEG <= 8 MB", () => {
    expect(finalizeBodySchema.safeParse({ path: `${U}/${F}.jpg`, width: 10, height: 10 }).success).toBe(true);
    expect(finalizeBodySchema.safeParse({ path: `${U}/../x.jpg`, width: 10, height: 10 }).success).toBe(false);
    expect(finalizeBodySchema.safeParse({ path: `${U}/${F}.png`, width: 10, height: 10 }).success).toBe(false);
    expect(storedObjectSchema.safeParse({ mimetype: "image/jpeg", size: 1000 }).success).toBe(true);
    expect(storedObjectSchema.safeParse({ mimetype: "image/png", size: 1000 }).success).toBe(false);
    expect(storedObjectSchema.safeParse({ mimetype: "image/jpeg", size: 8 * 1024 * 1024 + 1 }).success).toBe(false);
    expect(storedObjectSchema.safeParse({ mimetype: "image/jpeg", size: 0 }).success).toBe(false);
  });
});

describe("caption rules", () => {
  it("counts hashtags", () => {
    expect(countHashtags("hi #a #b_c nope#x #ñ")).toBe(3);
  });
  it("Instagram needs an image, <= 2200 chars and <= 30 hashtags", () => {
    expect(validateCaption({ caption: "hi", hasImage: false, platforms: ["instagram"] })).toContain("Instagram needs at least one image or video.");
    expect(validateCaption({ caption: "hi", hasImage: false, platforms: ["facebook"] })).toEqual([]);
    expect(validateCaption({ caption: "x".repeat(2201), hasImage: true, platforms: ["instagram"] })[0]).toMatch(/2200/);
    expect(validateCaption({ caption: "x".repeat(2201), hasImage: true, platforms: ["facebook"] })).toEqual([]);
    expect(validateCaption({ caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" "), hasImage: true, platforms: ["instagram"] })[0]).toMatch(/30 hashtags/);
    expect(validateCaption({ caption: "", hasImage: false, platforms: ["facebook"] })[0]).toMatch(/caption or add an image/);
    expect(validateCaption({ caption: "", hasImage: true, platforms: ["instagram"] })).toEqual([]);
  });
});

describe("Graph error mapping", () => {
  it("maps publishing limit, media errors and invalid token", () => {
    expect(normalizeError({ message: "limit", code: 9, error_subcode: 2207042 })?.message).toMatch(/daily publishing limit/);
    expect(normalizeError({ message: "limit", code: 4 })?.message).toMatch(/rate limit/);
    expect(normalizeError({ message: "bad", code: 36003, error_subcode: 2207009 })?.message).toMatch(/aspect ratio/);
    expect(normalizeError({ message: "weird", code: 100, error_subcode: 2207099 })?.message).toMatch(/^Instagram rejected the image: weird/);
    expect(normalizeError({ message: "x", code: 100, error_subcode: "2207042" })?.message).toMatch(/daily publishing limit/);
    const t = normalizeError({ message: "Error validating access token", code: 190 });
    expect(t?.invalidToken).toBe(true);
    expect(normalizeError({ message: "plain", code: 100 })).toMatchObject({ invalidToken: false, message: "plain (code 100)" });
  });
});

describe("Instagram profile fetch", () => {
  it("reads username/picture with the page token and never throws", async () => {
    let url = "";
    const ok = createGraphClient({ appId: "a", appSecret: "s", version: "v25.0", fetch: (async (u: string) => ((url = u), new Response(JSON.stringify({ id: "9", username: "bob", profile_picture_url: "https://x/p.jpg" })))) as unknown as typeof fetch });
    expect(await ok.getInstagramProfile("9", "PAGE-TOKEN")).toEqual({ username: "bob", pictureUrl: "https://x/p.jpg" });
    expect(url).toContain("/v25.0/9?");
    expect(url).toContain("fields=username%2Cprofile_picture_url");
    const bad = createGraphClient({ appId: "a", appSecret: "s", version: "v25.0", fetch: (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch });
    expect(await bad.getInstagramProfile("9", "t")).toEqual({ username: null, pictureUrl: null });
  });
});

const fb = (n: number): RenderAccount => ({ socialAccountId: `00000000-0000-4000-8000-00000000000${n}`, platform: "facebook", platformAccountId: `10${n}`, name: `Page ${n}`, credentialId: `cred-${n}` });
const ig = (n: number): RenderAccount => ({ socialAccountId: `00000000-0000-4000-8000-0000000000a${n}`, platform: "instagram", platformAccountId: `1784${n}`, name: `@user${n}`, credentialId: `igcred-${n}` });
const input = (accounts: RenderAccount[]) => ({ templateVersion: TEMPLATE_VERSION, appBaseUrl: "https://app.example.com", graphVersion: "v25.0", webhookPath: "abc", webhookCredId: "wh", callbackCredId: "cb", accounts });
type N = { name: string; type: string; parameters: Record<string, unknown> & { url?: string; jsonBody?: string; bodyParameters?: { parameters: { name: string; value: string }[] } }; credentials?: { httpHeaderAuth: { id: string } }; typeVersion: number };

describe("renderWorkflow with Instagram + photos (template v2)", () => {
  const w = renderWorkflow(input([fb(1), ig(1)]));
  const byName = (n: string) => w.nodes.find((x) => x.name === n) as unknown as N;
  const conn = (n: string) => w.connections[n]?.main.map((o) => o.map((l) => l.node));

  it("is deterministic regardless of account order, and differs when an IG account is added", () => {
    const a = renderWorkflow(input([fb(1), ig(1)]));
    const b = renderWorkflow(input([ig(1), fb(1)]));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(hashWorkflow(a)).toBe(hashWorkflow(b));
    expect(hashWorkflow(a)).not.toBe(hashWorkflow(renderWorkflow(input([fb(1)]))));
    expect(TEMPLATE_VERSION).toBeGreaterThanOrEqual(2);
  });

  it("Facebook: single photo -> photos (url, caption); no media -> feed (message)", () => {
    expect(conn("FB has media 101")).toEqual([["FB is single 101"], ["Post to Page 1 (101)"]]);
    expect(conn("FB is video 101")).toEqual([["FB video 101"], ["Photo to 101"]]);
    expect(stripLocation(byName("Post to Page 1 (101)").parameters.url)).toBe("https://graph.facebook.com/v25.0/101/feed");
    expect(byName("Post to Page 1 (101)").parameters.bodyParameters!.parameters.map((p) => p.name)).toEqual(["message"]);
    const photo = byName("Photo to 101");
    expect(stripLocation(photo.parameters.url)).toBe("https://graph.facebook.com/v25.0/101/photos");
    expect(photo.parameters.bodyParameters!.parameters).toEqual([
      { name: "url", value: "={{ $json.media[0].url }}" },
      { name: "caption", value: "={{ $json.caption }}" },
    ]);
    expect(photo.credentials!.httpHeaderAuth.id).toBe("cred-1");
    expect(conn("Photo to 101")).toEqual([["Report result"]]);
  });

  it("Instagram: single image container -> wait -> status loop -> publish -> permalink -> report, failures to report failed", () => {
    expect(stripLocation(byName("IG container image 17841").parameters.url)).toBe("https://graph.facebook.com/v25.0/17841/media");
    expect(byName("IG container image 17841").parameters.bodyParameters!.parameters.map((p) => p.name)).toEqual(["image_url", "caption"]);
    expect(byName("IG wait 17841").type).toBe("n8n-nodes-base.wait");
    expect(byName("IG wait 17841").parameters).toMatchObject({ amount: 10, unit: "seconds" });
    expect(byName("IG status 17841").parameters.url).toContain("?fields=status_code");
    expect(byName("IG publish 17841").parameters.url).toBe("https://graph.facebook.com/v25.0/17841/media_publish");
    expect(byName("IG publish 17841").parameters.bodyParameters!.parameters[0].name).toBe("creation_id");
    expect(byName("IG permalink 17841").parameters.url).toContain("?fields=permalink");
    expect(JSON.stringify(byName("IG processing 17841"))).toContain("< 290000"); // time budget, not $runIndex
    expect(conn("Route by account")![1]).toEqual(["IG has media 17841"]); // sorted: fb(…01) before ig(…a1)
    expect(conn("IG has media 17841")).toEqual([["IG is single 17841"], ["IG report failed 17841"]]);
    expect(conn("IG container ok 17841")).toEqual([["IG started 17841"], ["IG report failed 17841"]]);
    expect(conn("IG started 17841")).toEqual([["IG wait 17841"]]);
    expect(conn("IG finished 17841")).toEqual([["IG publish 17841"], ["IG processing 17841"]]);
    expect(conn("IG processing 17841")).toEqual([["IG wait 17841"], ["IG report failed 17841"]]); // loop
    expect(conn("IG published 17841")).toEqual([["IG permalink 17841"], ["IG report failed 17841"]]);
    expect(conn("IG permalink 17841")).toEqual([["IG report ok 17841"]]);
    const ok = byName("IG report ok 17841").parameters.jsonBody!;
    expect(ok).toContain("platform_container_id");
    expect(ok).toContain("permalink");
    expect(byName("IG report failed 17841").parameters.jsonBody).toContain("platform_container_id");
    expect(byName("IG container image 17841").credentials!.httpHeaderAuth.id).toBe("igcred-1");
    expect(byName("IG report ok 17841").credentials!.httpHeaderAuth.id).toBe("cb");
  });

  it("every connection target exists, names are unique, node names carry no quotes (they are used in expressions)", () => {
    const names = w.nodes.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of Object.values(w.connections)) for (const o of c.main) for (const l of o) expect(names).toContain(l.node);
    for (const k of Object.keys(w.connections)) expect(names).toContain(k);
    expect(names.filter((n) => n.startsWith("IG ")).every((n) => !/['"]/.test(n))).toBe(true);
  });
});
