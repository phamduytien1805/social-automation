import { describe, expect, it } from "vitest";
import { appendHashtags, applyResult, assistReducer, buildRequest, chipAvailable, chipDisabledReason, initialAssistState, platformFor, requestLabel, sourceText, type AssistRequestInfo } from "@/lib/ai/assist-ui";
import { assistInputSchema } from "@/lib/ai/assist";

const req: AssistRequestInfo = { target: "base", chip: "improve", action: "rewrite", label: "Improve" };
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
  it("start switches to the AI tab and opens the sheet, success stores results", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 1, request: req });
    expect(st).toMatchObject({ phase: "running", view: "ai", sheetOpen: true });
    st = assistReducer(st, { type: "success", runId: 1, suggestions: [s("a"), s("b")] });
    expect(st.phase).toBe("done");
    expect(st.announce).toBe("2 suggestions ready for the main caption.");
  });
  it("ignores stale results", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 2, request: req });
    st = assistReducer(st, { type: "success", runId: 1, suggestions: [s("old")] });
    expect(st.phase).toBe("running");
    st = assistReducer(st, { type: "failure", runId: 1, error: "x" });
    expect(st.phase).toBe("running");
  });
  it("failure shows the error", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 1, request: req });
    st = assistReducer(st, { type: "failure", runId: 1, error: "Busy" });
    expect(st).toMatchObject({ phase: "error", error: "Busy" });
  });
  it("apply returns to preview, keeps the previous text for one-step undo, and undo clears it", () => {
    let st = assistReducer(initialAssistState, { type: "start", runId: 1, request: req });
    st = assistReducer(st, { type: "success", runId: 1, suggestions: [s("a")] });
    st = assistReducer(st, { type: "apply", applied: { target: "base", previous: "old", result: "a", verb: "Replaced" } });
    expect(st).toMatchObject({ view: "preview", sheetOpen: false, applied: { previous: "old" } });
    st = assistReducer(st, { type: "undo" });
    expect(st.applied).toBeNull();
    expect(assistReducer(st, { type: "undo" })).toBe(st);
  });
  it("a new run clears a previous applied bar; closeSheet and setView work", () => {
    let st = assistReducer(initialAssistState, { type: "apply", applied: { target: "base", previous: "o", result: "n", verb: "Replaced" } });
    st = assistReducer(st, { type: "start", runId: 1, request: req });
    expect(st.applied).toBeNull();
    expect(assistReducer(st, { type: "closeSheet" }).sheetOpen).toBe(false);
    expect(assistReducer(st, { type: "setView", view: "preview" }).view).toBe("preview");
  });
});
