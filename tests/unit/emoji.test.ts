import { describe, expect, it } from "vitest";
import { insertAtCaret, parseRecent, pushRecent } from "@/lib/emoji";
import { threadsLength } from "@/lib/validation/caption";

describe("insertAtCaret", () => {
  it("inserts at a collapsed caret and moves the caret after the emoji", () => {
    expect(insertAtCaret("hello world", 5, 5, "😀")).toEqual({ value: "hello😀 world", caret: 7 });
  });
  it("replaces a selection", () => {
    expect(insertAtCaret("hello world", 6, 11, "🌍")).toEqual({ value: "hello 🌍", caret: 8 });
  });
  it("handles start, end, empty and reversed or out-of-range offsets", () => {
    expect(insertAtCaret("", 0, 0, "👍🏽")).toEqual({ value: "👍🏽", caret: 4 });
    expect(insertAtCaret("ab", 0, 0, "x")?.value).toBe("xab");
    expect(insertAtCaret("ab", 99, 99, "x")).toEqual({ value: "abx", caret: 3 });
    expect(insertAtCaret("abcd", 3, 1, "x")?.value).toBe("axd");
  });
  it("refuses to exceed maxLength", () => {
    expect(insertAtCaret("abcd", 4, 4, "😀", 5)).toBeNull();
    expect(insertAtCaret("abcd", 4, 4, "😀", 6)?.value).toBe("abcd😀");
  });
  it("the Threads counter sees the inserted emoji's byte size", () => {
    const r = insertAtCaret("hi", 2, 2, "😀")!;
    expect(threadsLength(r.value)).toBe(2 + 4);
  });
});

describe("recent emoji", () => {
  it("moves a repeat to the front and caps the list", () => {
    expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(pushRecent(["a", "b"], "c", 2)).toEqual(["c", "a"]);
  });
  it("parses defensively", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("nope")).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('["😀",1,"",null]')).toEqual(["😀"]);
  });
});
