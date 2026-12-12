import { describe, expect, it } from "vitest";
import { searchSnippets, snippetInputSchema, sortSnippets, type Snippet } from "@/lib/snippets";

const s = (name: string, over: Partial<Snippet> = {}): Snippet => ({ id: name, kind: "snippet", name, body: "body", useCount: 0, lastUsedAt: null, createdAt: "2026-12-01T00:00:00Z", ...over });

describe("snippet helpers", () => {
  it("orders by last used, then use count, then name", () => {
    const list = [s("b"), s("a"), s("old", { lastUsedAt: "2026-12-02T00:00:00Z", useCount: 9 }), s("new", { lastUsedAt: "2026-12-05T00:00:00Z", useCount: 1 })];
    expect(sortSnippets(list).map((x) => x.name)).toEqual(["new", "old", "a", "b"]);
  });
  it("searches name and body without caring about diacritics", () => {
    const list = [s("Cà phê sáng", { body: "#càphê" }), s("Other", { body: "hànội" })];
    expect(searchSnippets(list, "ca phe").map((x) => x.name)).toEqual(["Cà phê sáng"]);
    expect(searchSnippets(list, "HA NOI").map((x) => x.name)).toEqual(["Other"]);
    expect(searchSnippets(list, "  ")).toHaveLength(2);
  });
  it("validates input like the table constraints", () => {
    expect(snippetInputSchema.safeParse({ kind: "hashtags", name: "  Tags ", body: "#a" }).data?.name).toBe("Tags");
    expect(snippetInputSchema.safeParse({ kind: "x", name: "n", body: "b" }).success).toBe(false);
    expect(snippetInputSchema.safeParse({ kind: "snippet", name: "", body: "b" }).success).toBe(false);
    expect(snippetInputSchema.safeParse({ kind: "snippet", name: "n", body: "   " }).success).toBe(false);
    expect(snippetInputSchema.safeParse({ kind: "snippet", name: "n".repeat(61), body: "b" }).success).toBe(false);
    expect(snippetInputSchema.safeParse({ kind: "snippet", name: "n", body: "b".repeat(2201) }).success).toBe(false);
  });
});
