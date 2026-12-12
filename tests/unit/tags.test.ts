import { describe, expect, it } from "vitest";
import { countTags, extractHashtags, extractMentions, filterSuggestions, foldForMatch, highlightSegments, planSnippetInsert, tokenAtCaret } from "@/lib/tags";

describe("extractHashtags / extractMentions", () => {
  it("finds Vietnamese hashtags with diacritics, digits and underscores", () => {
    expect(extractHashtags("Đi #càphê và #hànội_2026 nhé #Việt.")).toEqual(["càphê", "hànội_2026", "Việt"]);
  });
  it("treats decomposed (NFD) input the same as precomposed", () => {
    const nfd = "x #ca\u0300phe\u0302 y";
    expect(extractHashtags(nfd)).toEqual(["càphê"]);
  });
  it("ignores # glued to a word or HTML entities", () => {
    expect(extractHashtags("a#b &#39; ##x #ok")).toEqual(["ok"]);
  });
  it("finds mentions but not e-mail addresses, and strips trailing dots", () => {
    expect(extractMentions("hi @brew.things_1, mail me@x.com and @last.")).toEqual(["brew.things_1", "last"]);
  });
});

describe("countTags", () => {
  it("merges case variants, sorts by count and keeps the most common spelling", () => {
    const r = countTags(["#Cafe #cafe #cafe", "#càphê #Cafe", "#hànội"], "hashtag", 10);
    expect(r[0]).toEqual({ tag: "cafe", count: 4 });
    expect(r.map((x) => x.tag)).toEqual(["cafe", "càphê", "hànội"]);
  });
  it("respects the limit", () => {
    expect(countTags(["#a #b #c"], "hashtag", 2)).toHaveLength(2);
  });
});

describe("diacritic-insensitive filtering", () => {
  const list = [{ tag: "càphê", count: 5 }, { tag: "cafe", count: 3 }, { tag: "đàlạt", count: 2 }, { tag: "hànội", count: 1 }];
  it("folds marks and the d-bar for matching only", () => {
    expect(foldForMatch("Đà Lạt Việt")).toBe("da lat viet");
    expect(filterSuggestions(list, "ca").map((x) => x.tag)).toEqual(["càphê", "cafe"]);
    expect(filterSuggestions(list, "dal").map((x) => x.tag)).toEqual(["đàlạt"]);
    expect(filterSuggestions(list, "HÀ").map((x) => x.tag)).toEqual(["hànội"]);
  });
  it("returns the original form, honours limit and exclusions", () => {
    expect(filterSuggestions(list, "", 2)).toHaveLength(2);
    expect(filterSuggestions(list, "ca", 6, new Set(["cafe"])).map((x) => x.tag)).toEqual(["càphê"]);
    expect(filterSuggestions(list, "zzz")).toEqual([]);
  });
});

describe("tokenAtCaret", () => {
  it("detects a hashtag being typed", () => {
    expect(tokenAtCaret("Hello #cà", 9)).toEqual({ kind: "#", query: "cà", start: 6, end: 9 });
    expect(tokenAtCaret("#", 1)).toEqual({ kind: "#", query: "", start: 0, end: 1 });
  });
  it("extends the token end past the caret but keeps the query to the caret", () => {
    expect(tokenAtCaret("a #phê b", 5)).toEqual({ kind: "#", query: "ph", start: 2, end: 6 });
  });
  it("detects mentions", () => {
    expect(tokenAtCaret("cc @brew.th", 11)).toEqual({ kind: "@", query: "brew.th", start: 3, end: 11 });
  });
  it("works after a newline and for Vietnamese letters", () => {
    expect(tokenAtCaret("dòng\n#hànộ", 10)?.query).toBe("hànộ");
  });
  it("returns null outside tokens", () => {
    expect(tokenAtCaret("hello world", 5)).toBeNull();
    expect(tokenAtCaret("a#b", 3)).toBeNull();
    expect(tokenAtCaret("me@x.com", 8)).toBeNull();
    expect(tokenAtCaret("#tag ", 5)).toBeNull();
    expect(tokenAtCaret("x", 9)).toBeNull();
  });
});

describe("highlightSegments", () => {
  it("round-trips the text and marks tags and mentions", () => {
    const text = "Chào #càphê @brew.things!\nDòng 2 #x";
    const segs = highlightSegments(text);
    expect(segs.map((s) => s.text).join("")).toBe(text);
    expect(segs.filter((s) => s.kind !== "plain").map((s) => [s.kind, s.text])).toEqual([["hashtag", "#càphê"], ["mention", "@brew.things"], ["hashtag", "#x"]]);
  });
});

describe("planSnippetInsert", () => {
  it("inserts plain snippets as written", () => {
    expect(planSnippetInsert("abc", 1, 1, "snippet", "X\n\nY")).toEqual({ text: "X\n\nY", skipped: 0 });
  });
  it("drops hashtags already present (case-insensitive) and reports them", () => {
    const r = planSnippetInsert("Hello #Cafe", 11, 11, "hashtags", "#cafe #hànội #new");
    expect(r).toEqual({ text: "\n\n#hànội #new", skipped: 1 });
  });
  it("no separator at the start or after whitespace, a space next to text", () => {
    expect(planSnippetInsert("", 0, 0, "hashtags", "#a #b")?.text).toBe("#a #b");
    expect(planSnippetInsert("hi\n", 3, 3, "hashtags", "#a")?.text).toBe("#a");
    expect(planSnippetInsert("hi there", 2, 2, "hashtags", "#a")?.text).toBe(" #a");
    expect(planSnippetInsert("hithere", 2, 2, "hashtags", "#a")?.text).toBe(" #a ");
  });
  it("returns null when nothing new would be added", () => {
    expect(planSnippetInsert("#a #b", 5, 5, "hashtags", "#a #B")).toBeNull();
  });
});
