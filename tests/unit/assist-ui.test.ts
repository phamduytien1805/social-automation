import { describe, expect, it } from "vitest";
import { announceFor, appendHashtags, isStale, runningRequest, visibleResult, applyResult, assistReducer, buildRequest, chipAvailable, chipDisabledReason, initialAssistState, platformFor, requestLabel, sourceText, type AssistRequestInfo } from "@/lib/ai/assist-ui";
import { assistInputSchema } from "@/lib/ai/assist";

const req: AssistRequestInfo = { target: "base", chip: "improve", action: "rewrite", label: "Improve", source: "Quán cà phê" };
const s = (caption: string, hashtags: string[] = []) => ({ caption, hashtags, note: "" });

describe("appendHashtags", () => {
  it("appends on a new paragraph and skips existing tags case-insensitively", () => {
    expect(appendHashtags("Cà phê ngon #Cafe", ["#cafe", "#dalat"])).toBe("Cà phê ngon #Cafe\n\n#dalat");
    expect(appendHashtags("Hello  \n", ["#a", "#b"])).toBe("Hello\n\n#a #b");
    expect(appendHashtags("", ["#a"])).toBe("#a");
  });
  it("returns the text unchanged when there is nothing new", () => {
    expect(appendHashtags("x #a", ["#A"])).toBe("x #a");
    expect(appendHashtags("x", [])).toBe("x");
  });
  it("recognises Vietnamese hashtags with diacritics", () => {
    expect(appendHashtags("Đi chơi #đàlạt", ["#đàlạt", "#dulich"])).toBe("Đi chơi #đàlạt\n\n#dulich");
  });
});

describe("applyResult", () => {
  it("replaces the caption for text actions", () => {
    expect(applyResult("rewrite", s("New text", ["#a"]), "old")).toEqual({ next: "New text", verb: "Replaced" });
  });
  it("appends hashtags for the hashtags action and for caption-less suggestions", () => {
    expect(applyResult("hashtags", s("", ["#a", "#b"]), "old")).toEqual({ next: "old\n\n#a #b", verb: "Added hashtags" });
    expect(applyResult("rewrite", s("  ", ["#a"]), "old").verb).toBe("Added hashtags");
  });
});

describe("requests", () => {
  const texts = { base: "Quán cà phê mới", instagram: "" };
  it("an empty override works on the base caption and carries its platform", () => {
    expect(sourceText("instagram", texts)).toBe("Quán cà phê mới");
    expect(platformFor("instagram", ["facebook", "instagram"])).toBe("instagram");
    expect(platformFor("base", ["facebook", "instagram"])).toBeUndefined();
    expect(platformFor("base", ["threads"])).toBe("threads");
  });
  it("builds payloads that pass the server schema", () => {
    const base = { target: "base" as const, texts, platforms: ["instagram" as const] };
    for (const chip of ["improve", "shorter", "casual", "professional", "adapt", "hashtags"] as const) {
      const r = buildRequest({ ...base, chip });
      expect(r).not.toBeNull();
      expect(assistInputSchema.safeParse(r).success).toBe(true);
    }
    expect(buildRequest({ ...base, chip: "shorter" })).toMatchObject({ action: "rewrite", tone: "shorter", platform: "instagram" });
    expect(buildRequest({ ...base, chip: "translate", language: "Vietnamese" })).toMatchObject({ action: "translate", language: "Vietnamese" });
    expect(buildRequest({ ...base, chip: "brief", brief: "Khai trương" })).toMatchObject({ action: "generate", brief: "Khai trương" });
  });
  it("refuses chips that cannot run", () => {
    expect(buildRequest({ chip: "improve", target: "base", texts: { base: " " }, platforms: [] })).toBeNull();
    expect(chipDisabledReason({ chip: "improve", target: "base", texts: {}, platforms: [] })).toBe("Write a caption first.");
    expect(chipDisabledReason({ chip: "translate", target: "base", texts, platforms: [] })).toBe("Enter a target language.");
    expect(chipDisabledReason({ chip: "brief", target: "base", texts: {}, platforms: [], brief: "x" })).toBeNull();
    expect(chipAvailable("adapt", "base", ["facebook", "threads"])).toBe(false);
    expect(buildRequest({ chip: "adapt", target: "base", texts, platforms: [] })).toBeNull();
  });
  it("labels", () => {
    expect(requestLabel("translate", "Vietnamese")).toBe("Translate to Tiếng Việt");
    expect(requestLabel("translate", "French")).toBe("Translate to French");
    expect(requestLabel("brief")).toBe("Write from brief");
  });
});

describe("assistReducer", () => {
  it("start opens that box's popover and success stores results per box", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 1, request: req });
    expect(st.openTarget).toBe("base");
    expect(runningRequest(st)).toBe(req);
    st = assistReducer(st, { type: "success", runId: 1, target: "base", suggestions: [s("a"), s("b")] });
    expect(runningRequest(st)).toBeNull();
    expect(st.boxes.base).toMatchObject({ phase: "done" });
    expect(announceFor(st.boxes.base ?? null)).toBe("2 suggestions ready.");
    expect(announceFor(null)).toBe("");
  });
  it("ignores stale run ids", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 2, request: req });
    expect(assistReducer(st, { type: "success", runId: 1, target: "base", suggestions: [s("old")] })).toBe(st);
    expect(assistReducer(st, { type: "failure", runId: 1, target: "base", error: "x" })).toBe(st);
    st = assistReducer(st, { type: "failure", runId: 2, target: "base", error: "Busy" });
    expect(st.boxes.base).toMatchObject({ phase: "error", error: "Busy" });
    expect(announceFor(st.boxes.base ?? null)).toBe("AI assistant error: Busy");
  });
  it("results persist per box across close/open; only one popover is open at a time", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 1, request: req });
    st = assistReducer(st, { type: "success", runId: 1, target: "base", suggestions: [s("a")] });
    st = assistReducer(st, { type: "close" });
    expect(st.openTarget).toBeNull();
    st = assistReducer(st, { type: "open", target: "instagram" });
    st = assistReducer(st, { type: "open", target: "base" });
    expect(st.openTarget).toBe("base");
    expect(st.boxes.base?.suggestions).toHaveLength(1);
    expect(assistReducer(initialAssistState, { type: "close" })).toBe(initialAssistState);
  });
  it("apply closes the popover and keeps the previous text for one-step undo", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 1, request: req });
    st = assistReducer(st, { type: "apply", applied: { target: "base", previous: "old", result: "a", verb: "Replaced" } });
    expect(st).toMatchObject({ openTarget: null, applied: { previous: "old" } });
    st = assistReducer(st, { type: "undo" });
    expect(st.applied).toBeNull();
    expect(assistReducer(st, { type: "undo" })).toBe(st);
  });
  it("a new run clears a previous applied bar", () => {
    let st = assistReducer(initialAssistState, { type: "apply", applied: { target: "base", previous: "o", result: "n", verb: "Replaced" } });
    st = assistReducer(st, { type: "start", runId: 1, request: req });
    expect(st.applied).toBeNull();
  });
});

describe("stale results", () => {
  const long = "Quán cà phê mới khai trương ở Đà Lạt, mời cả nhà ghé thử nhé";
  const r = { ...req, source: long };
  it("small edits keep results, big rewrites drop them", () => {
    expect(isStale(r, long)).toBe(false);
    expect(isStale(r, long + "!")).toBe(false);
    expect(isStale(r, "  " + long.replace(" ", "  "))).toBe(false);
    expect(isStale(r, "Hoàn toàn khác: giảm giá 50% cho mọi đơn hàng hôm nay")).toBe(true);
    expect(isStale(r, "")).toBe(true);
  });
  it("a brief result never goes stale", () => {
    expect(isStale({ ...r, chip: "brief", action: "generate" }, "anything at all, entirely different")).toBe(false);
  });
  it("visibleResult hides stale and keeps running/fresh results", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 1, request: r });
    expect(visibleResult(st, "base", "totally unrelated replacement text here")?.phase).toBe("running");
    st = assistReducer(st, { type: "success", runId: 1, target: "base", suggestions: [s("a")] });
    expect(visibleResult(st, "base", long)?.phase).toBe("done");
    expect(visibleResult(st, "base", "totally unrelated replacement text here")).toBeNull();
    expect(visibleResult(st, "instagram", long)).toBeNull();
  });
});
