import { describe, expect, it } from "vitest";
import { checkStoredObject, finalizeBodySchema, MEDIA_PATH_RE, uploadUrlBodySchema } from "@/lib/validation/media";
import { FB_MIX_MESSAGE, facebookMixViolation, MEDIA_LIMITS, mediaIssueMessages, validateMediaSet, type MediaSetItem } from "@/lib/validation/media-set";
import { validateCaption } from "@/lib/validation/caption";
import { hashWorkflow, renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "@/services/n8n/template";
/** URL of a Graph node without the optional location suffix expression (template v6). */
const stripLocation = (u: unknown) => String(u).replace(/^=/, "").replace(/\{\{[\s\S]*\}\}$/, "");

const img = (w = 1000, h = 1000): MediaSetItem => ({ type: "image", width: w, height: h });
const vid = (ms: number | null): MediaSetItem => ({ type: "video", width: 1080, height: 1920, durationMs: ms });
const U = "0123456789abcdef0123456789abcdef0123";
const UU = "fedcba98-7654-4321-8fed-cba987654321";

describe("media paths + upload/finalize schemas", () => {
  it("accepts jpg, mp4 and mov under {user}/{uuid}, rejects other extensions", () => {
    const user = "01234567-89ab-4cde-8f01-23456789abcd";
    for (const ext of ["jpg", "mp4", "mov"]) expect(MEDIA_PATH_RE.exec(`${user}/${UU}.${ext}`)?.[3]).toBe(ext);
    for (const bad of [`${user}/${UU}.png`, `${user}/${UU}.mp4.exe`, `${user}/x/${UU}.mp4`, `${U}.mp4`]) expect(MEDIA_PATH_RE.test(bad)).toBe(false);
  });
  it("upload-url body defaults to a jpg image and pairs kind with a valid extension", () => {
    expect(uploadUrlBodySchema.parse({})).toEqual({ kind: "image", ext: "jpg" });
    expect(uploadUrlBodySchema.parse({ kind: "video" })).toEqual({ kind: "video", ext: "mp4" });
    expect(uploadUrlBodySchema.parse({ kind: "video", ext: "mov" })).toEqual({ kind: "video", ext: "mov" });
    expect(uploadUrlBodySchema.safeParse({ kind: "image", ext: "mp4" }).success).toBe(false);
    expect(uploadUrlBodySchema.safeParse({ kind: "video", ext: "jpg" }).success).toBe(false);
    expect(uploadUrlBodySchema.safeParse({ kind: "audio" }).success).toBe(false);
  });
  it("finalize body: durationMs optional, bounded", () => {
    const path = `01234567-89ab-4cde-8f01-23456789abcd/${UU}.mp4`;
    expect(finalizeBodySchema.safeParse({ path, width: 1080, height: 1920, durationMs: 12000 }).success).toBe(true);
    expect(finalizeBodySchema.safeParse({ path, width: 1080, height: 1920 }).success).toBe(true);
    expect(finalizeBodySchema.safeParse({ path, width: 1080, height: 1920, durationMs: 0 }).success).toBe(false);
  });
  it("stored object facts are checked per extension and size limit", () => {
    expect(checkStoredObject("jpg", { mimetype: "image/jpeg", size: 8 * 1024 * 1024 })).toBeNull();
    expect(checkStoredObject("jpg", { mimetype: "image/jpeg", size: 8 * 1024 * 1024 + 1 })).toMatch(/8 MB/);
    expect(checkStoredObject("jpg", { mimetype: "video/mp4", size: 10 })).toMatch(/JPEG/);
    expect(checkStoredObject("mp4", { mimetype: "video/mp4", size: 50 * 1024 * 1024 })).toBeNull();
    expect(checkStoredObject("mp4", { mimetype: "video/mp4", size: 50 * 1024 * 1024 + 1 })).toMatch(/50 MB/);
    expect(checkStoredObject("mov", { mimetype: "video/quicktime", size: 1000 })).toBeNull();
    expect(checkStoredObject("mov", { mimetype: "video/mp4", size: 1000 })).toMatch(/MP4 and MOV/);
    expect(checkStoredObject("mp4", { mimetype: "video/mp4", size: 0 })).toMatch(/Invalid/);
  });
});

describe("validateMediaSet", () => {
  it("allows up to 10 items and reports more", () => {
    expect(validateMediaSet(Array.from({ length: 10 }, () => img()), ["threads"])).toEqual([]);
    expect(validateMediaSet(Array.from({ length: 11 }, () => img()), ["threads"])[0]).toMatchObject({ platform: "all", message: expect.stringContaining("at most 10") });
    expect(validateMediaSet([], ["instagram", "facebook"])).toEqual([]); // emptiness is a caption/"needs media" rule, not this one
  });
  it("Facebook cannot mix photos and video; one video alone and several photos are fine", () => {
    expect(validateMediaSet([vid(5000)], ["facebook"])).toEqual([]);
    expect(validateMediaSet([img(), img(), img()], ["facebook"])).toEqual([]);
    expect(validateMediaSet([vid(5000), img()], ["facebook"])).toEqual([{ platform: "facebook", message: FB_MIX_MESSAGE }]);
    expect(validateMediaSet([vid(5000), vid(5000)], ["facebook"])[0].message).toBe(FB_MIX_MESSAGE);
    expect(validateMediaSet([vid(5000), img()], ["instagram", "threads"])).toEqual([]); // only matters when Facebook is selected
    expect(facebookMixViolation([{ type: "video" }, { type: "image" }])).toBe(true);
    expect(facebookMixViolation([{ type: "video" }])).toBe(false);
    expect(FB_MIX_MESSAGE).toBe("Facebook posts can have photos or a single video, not both.");
  });
  it("Instagram Reel 3 s - 15 min", () => {
    expect(validateMediaSet([vid(3000)], ["instagram"])).toEqual([]);
    expect(validateMediaSet([vid(15 * 60_000)], ["instagram"])).toEqual([]);
    expect(validateMediaSet([vid(2999)], ["instagram"])[0].message).toMatch(/at least 3 s/);
    expect(validateMediaSet([vid(15 * 60_000 + 1)], ["instagram"])[0].message).toMatch(/too long.*15 min/);
    expect(validateMediaSet([vid(null)], ["instagram"])[0].message).toMatch(/could not read the video length/);
  });
  it("Instagram carousel videos 3 - 60 s, with the offending item index; images keep the aspect rule", () => {
    expect(validateMediaSet([img(), vid(60_000)], ["instagram"])).toEqual([]);
    expect(validateMediaSet([img(), vid(61_000)], ["instagram"])).toEqual([{ platform: "instagram", message: "Item 2: video is too long for Instagram (max 60 s).", itemIndex: 1 }]);
    expect(validateMediaSet([vid(2000), img()], ["instagram"])[0]).toMatchObject({ itemIndex: 0 });
    const wide = validateMediaSet([img(), img(3000, 1000)], ["instagram"]);
    expect(wide).toHaveLength(1);
    expect(wide[0]).toMatchObject({ platform: "instagram", itemIndex: 1 });
    expect(validateMediaSet([img(3000, 1000)], ["facebook", "threads"])).toEqual([]);
    expect(validateMediaSet([img(3000, 1000)], ["instagram"])[0].message).toMatch(/too wide/);
  });
  it("Threads video up to 5 minutes", () => {
    expect(validateMediaSet([vid(5 * 60_000)], ["threads"])).toEqual([]);
    expect(validateMediaSet([vid(5 * 60_000 + 1)], ["threads"])[0]).toMatchObject({ platform: "threads", message: expect.stringContaining("max 5 min") });
    expect(validateMediaSet([vid(5 * 60_000 + 1)], ["facebook", "instagram"]).some((i) => i.platform === "threads")).toBe(false);
    expect(MEDIA_LIMITS.maxItems).toBe(10);
  });
  it("flattens to prefixed, deduplicated messages", () => {
    const m = mediaIssueMessages(validateMediaSet([vid(5000), img(), ...Array.from({ length: 9 }, () => img())], ["facebook", "instagram"]));
    expect(m[0]).toMatch(/at most 10/);
    expect(m).toContain(FB_MIX_MESSAGE);
    expect(new Set(m).size).toBe(m.length);
    expect(mediaIssueMessages([{ platform: "threads", message: "Item 1: x" }])).toEqual(["Threads: Item 1: x"]);
  });
  it("caption rule: Instagram needs at least one image or video", () => {
    expect(validateCaption({ caption: "x", hasImage: false, platforms: ["instagram"] })).toContain("Instagram needs at least one image or video.");
  });
});

const acct = (platform: "facebook" | "instagram" | "threads", id: string, n: number): RenderAccount => ({ socialAccountId: `00000000-0000-4000-8000-00000000000${n}`, platform, platformAccountId: id, name: "n", credentialId: `cred${n}` }) as RenderAccount;
const accounts = [acct("facebook", "101", 1), acct("instagram", "17841", 2), acct("threads", "99001", 3)];
const w = renderWorkflow({ templateVersion: TEMPLATE_VERSION, appBaseUrl: "https://app.example.com", graphVersion: "v25.0", webhookPath: "abc", webhookCredId: "wh", callbackCredId: "cb", accounts });
type P = Record<string, unknown> & { assignments: { assignments: { value: string }[] }; bodyParameters?: { parameters: { name: string; value: string }[] }; jsonBody?: string; fieldsToSplitBy?: string; url?: string; amount?: number };
const node = (n: string) => w.nodes.find((x) => x.name === n) as unknown as { name: string; type: string; parameters: P };
const conn = (n: string) => w.connections[n]?.main.map((o) => o.map((l) => l.node));
const form = (n: string) => Object.fromEntries((node(n).parameters.bodyParameters?.parameters ?? []).map((p: { name: string; value: string }) => [p.name, p.value]));

describe("template v5: structure", () => {
  it("is version 5, deterministic, has unique names, valid links and no Code nodes", () => {
    expect(TEMPLATE_VERSION).toBe(6);
    const again = renderWorkflow({ templateVersion: 4, appBaseUrl: "https://app.example.com", graphVersion: "v25.0", webhookPath: "abc", webhookCredId: "wh", callbackCredId: "cb", accounts: [...accounts].reverse() });
    expect(hashWorkflow(again)).toBe(hashWorkflow(w));
    const names = w.nodes.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    for (const [from, c] of Object.entries(w.connections)) {
      expect(names).toContain(from);
      for (const o of c.main) for (const l of o) expect(names).toContain(l.node);
    }
    expect(w.nodes.some((n) => /\.code$|function$/.test(n.type))).toBe(false);
    expect(names.filter((n) => /^(IG|TH|FB) /.test(n)).every((n) => !/['"]/.test(n))).toBe(true);
  });
  it("every node is reachable from the Webhook", () => {
    const seen = new Set<string>(["Webhook"]);
    const q = ["Webhook"];
    while (q.length) for (const o of w.connections[q.shift()!]?.main ?? []) for (const l of o) if (!seen.has(l.node)) {
      seen.add(l.node);
      q.push(l.node);
    }
    expect(w.nodes.filter((n) => !seen.has(n.name)).map((n) => n.name)).toEqual([]);
  });
});

describe("template v4: Instagram shapes", () => {
  it("routes none -> fail, 1 image -> image container, 1 video -> REELS, 2+ -> carousel", () => {
    expect(conn("IG has media 17841")).toEqual([["IG is single 17841"], ["IG report failed 17841"]]);
    expect(conn("IG is single 17841")).toEqual([["IG is video 17841"], ["IG split media 17841"]]);
    expect(conn("IG is video 17841")).toEqual([["IG container reel 17841"], ["IG container image 17841"]]);
    expect(form("IG container reel 17841")).toMatchObject({ media_type: "REELS", video_url: "={{ $json.media[0].url }}", caption: "={{ $json.caption }}" });
    expect(form("IG container image 17841")).toEqual({ image_url: "={{ $json.media[0].url }}", caption: "={{ $json.caption }}" });
    for (const c of ["image", "reel", "carousel"]) expect(conn(`IG container ${c} 17841`)).toEqual([["IG container ok 17841"]]);
  });
  it("carousel: per-item JSON child (image_url | VIDEO + video_url), grouped by target, children polled, then CAROUSEL parent", () => {
    const child = node("IG child 17841");
    expect(child.parameters).toMatchObject({ method: "POST", url: "https://graph.facebook.com/v25.0/17841/media", specifyBody: "json" });
    expect(child.parameters.jsonBody).toContain("is_carousel_item: true");
    expect(child.parameters.jsonBody).toContain("media_type: 'VIDEO', video_url");
    expect(node("IG split media 17841").parameters).toMatchObject({ fieldToSplitOut: "media", include: "allOtherFields" });
    expect(node("IG child group 17841").parameters.fieldsToSplitBy).toBe("target_id,caption"); // never mixes two posts of one account
    expect(conn("IG split media 17841")).toEqual([["IG child 17841"]]); // ONE node for both types (no merge => no double run)
    expect(conn("IG children ok 17841")).toEqual([["IG children wait 17841"], ["IG report failed 17841"]]);
    expect(node("IG child status 17841").parameters.url).toContain("?fields=status_code");
    expect(conn("IG children ready 17841")).toEqual([["IG container carousel 17841"], ["IG children pending 17841"]]);
    expect(conn("IG children pending 17841")).toEqual([["IG children wait 17841"], ["IG report failed 17841"]]);
    expect(form("IG container carousel 17841")).toEqual({ media_type: "CAROUSEL", children: "={{ $json.appended_child_id.join(',') }}", caption: "={{ $json.caption }}" });
  });
  it("polls the PARENT container (the id kept for retries) every 10 s for ~5 min and reports that id", () => {
    expect(node("IG wait 17841").parameters).toMatchObject({ amount: 10, unit: "seconds" });
    expect(JSON.stringify(node("IG processing 17841").parameters)).toContain("< 290000");
    expect(node("IG report ok 17841").parameters.jsonBody).toContain("platform_container_id: $('IG container ok 17841').item.json.id");
    expect(node("IG report failed 17841").parameters.jsonBody).toContain("platform_container_id");
    expect(node("IG report failed 17841").parameters.jsonBody).toContain("Instagram needs at least one image or video.");
  });
});

describe("template v4: Threads shapes", () => {
  it("TEXT / IMAGE / VIDEO / CAROUSEL", () => {
    expect(conn("TH is text 99001")).toEqual([["TH container text 99001"], ["TH is single 99001"]]);
    expect(conn("TH is single 99001")).toEqual([["TH is video 99001"], ["TH split media 99001"]]);
    expect(form("TH container video 99001")).toMatchObject({ media_type: "VIDEO", video_url: "={{ $json.media[0].url }}" });
    expect(node("TH child 99001").parameters.jsonBody).toContain("media_type: 'IMAGE'");
    expect(node("TH child 99001").parameters.jsonBody).toContain("media_type: 'VIDEO', video_url");
    expect(node("TH child status 99001").parameters.url).toContain("?fields=status,error_message");
    expect(form("TH container carousel 99001")).toEqual({ media_type: "CAROUSEL", children: "={{ $json.appended_child_id.join(',') }}", text: "={{ $json.caption }}" });
    expect(conn("TH children ready 99001")).toEqual([["TH container carousel 99001"], ["TH children pending 99001"]]);
    expect(node("TH wait 99001").parameters.amount).toBe(30);
  });
});

describe("template v4: Facebook shapes", () => {
  it("none -> feed, 1 photo -> photos, 1 video -> videos (file_url + description), 2+ photos -> unpublished photos + feed attached_media", () => {
    expect(conn("FB has media 101")).toEqual([["FB is single 101"], ["Post to n (101)"]]);
    expect(conn("FB is single 101")).toEqual([["FB is video 101"], ["FB all images 101"]]);
    expect(conn("FB is video 101")).toEqual([["FB video 101"], ["Photo to 101"]]);
    expect(node("FB video 101").parameters.url).toBe("https://graph.facebook.com/v25.0/101/videos");
    expect(form("FB video 101")).toEqual({ file_url: "={{ $json.media[0].url }}", description: "={{ $json.caption }}" });
    expect(conn("FB video tag 101")).toEqual([["Report result"]]);
    expect(node("FB video tag 101").parameters.assignments.assignments[0].value).toContain("watch/?v=");
    expect(conn("FB all images 101")).toEqual([["FB split media 101"], ["FB mixed 101"]]);
    expect(node("FB mixed 101").parameters.assignments.assignments[0].value).toBe(FB_MIX_MESSAGE);
    expect(conn("FB mixed 101")).toEqual([["Report result"]]);
    expect(form("FB photo unpublished 101")).toEqual({ url: "={{ $json.media.url }}", published: "false" });
    expect(node("FB photo group 101").parameters.fieldsToSplitBy).toBe("target_id,caption");
    expect(conn("FB photos ok 101")).toEqual([["FB feed 101"], ["FB photos failed 101"]]);
    expect(stripLocation(node("FB feed 101").parameters.url)).toBe("https://graph.facebook.com/v25.0/101/feed");
    expect(form("FB feed 101").attached_media).toBe("={{ JSON.stringify($json.appended_child_id.map(id => ({ media_fbid: id }))) }}");
    expect(conn("FB feed 101")).toEqual([["Report result"]]);
  });
  it("Report result prefers a video permalink override and still reports Graph errors", () => {
    const body = node("Report result").parameters.jsonBody as string;
    expect(body).toContain("$json.permalink_override");
    expect(body).toContain("$json.error");
  });
});
