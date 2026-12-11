import { describe, expect, it } from "vitest";
import { mergeEvents } from "@/lib/activity";
import { bucketByDay, buildMonthGrid, dayKeyInZone, monthParam, monthQueryRange, parseMonth, shiftMonth } from "@/lib/calendar";
import { charStat, hashtagStat } from "@/lib/preview";

describe("calendar grid", () => {
  it("starts on Monday and pads to whole weeks (Dec 2026 starts on Tuesday)", () => {
    const weeks = buildMonthGrid({ year: 2026, month: 12 });
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0][0].key).toBe("2026-11-30");
    expect(weeks[0][0].inMonth).toBe(false);
    expect(weeks[0][1].key).toBe("2026-12-01");
    expect(weeks.at(-1)!.at(-1)!.key).toBe("2027-01-03");
    expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(31);
  });
  it("handles a month starting on Monday (Feb 2027) with exactly 4 weeks", () => {
    const weeks = buildMonthGrid({ year: 2027, month: 2 });
    expect(weeks).toHaveLength(4);
    expect(weeks[0][0].key).toBe("2027-02-01");
  });
  it("handles a month starting on Sunday (Mar 2026 -> 6 weeks)", () => {
    const weeks = buildMonthGrid({ year: 2026, month: 3 });
    expect(weeks).toHaveLength(6);
    expect(weeks[0][6].key).toBe("2026-03-01");
  });
  it("parses and shifts months", () => {
    const fb = { year: 2026, month: 12 };
    expect(parseMonth("2027-03", fb)).toEqual({ year: 2027, month: 3 });
    expect(parseMonth("2027-13", fb)).toEqual(fb);
    expect(parseMonth(undefined, fb)).toEqual(fb);
    expect(shiftMonth(fb, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(monthParam({ year: 2026, month: 3 })).toBe("2026-03");
  });
  it("query range is widened by a day each side", () => {
    expect(monthQueryRange({ year: 2026, month: 12 })).toEqual({ from: "2026-11-30T00:00:00.000Z", to: "2027-01-02T00:00:00.000Z" });
  });
});

describe("time-zone day bucketing", () => {
  it("moves an instant across midnight depending on the zone", () => {
    const iso = "2026-12-15T20:30:00.000Z";
    expect(dayKeyInZone(iso, "UTC")).toBe("2026-12-15");
    expect(dayKeyInZone(iso, "Asia/Ho_Chi_Minh")).toBe("2026-12-16");
    expect(dayKeyInZone(iso, "America/Los_Angeles")).toBe("2026-12-15");
    expect(dayKeyInZone(iso, "Not/AZone")).toBe("2026-12-15");
  });
  it("buckets and sorts chronologically per local day", () => {
    const m = bucketByDay([{ at: "2026-12-15T18:00:00.000Z" }, { at: "2026-12-15T01:00:00.000Z" }, { at: "2026-12-16T01:00:00.000Z" }], "UTC");
    expect(m.get("2026-12-15")!.map((e) => e.at)).toEqual(["2026-12-15T01:00:00.000Z", "2026-12-15T18:00:00.000Z"]);
    expect(m.get("2026-12-16")).toHaveLength(1);
  });
});

describe("preview counters", () => {
  it("counts per platform against limits", () => {
    expect(charStat("threads", "a".repeat(500)).over).toBe(false);
    expect(charStat("threads", "a".repeat(501))).toMatchObject({ count: 501, limit: 500, over: true });
    expect(charStat("threads", "😀")).toMatchObject({ count: 4 }); // emoji = UTF-8 bytes
    expect(charStat("instagram", "a".repeat(2201)).over).toBe(true);
    expect(charStat("facebook", "a".repeat(5000)).over).toBe(false);
    expect(charStat("facebook", "a".repeat(5001)).over).toBe(true);
  });
  it("counts hashtags", () => {
    expect(hashtagStat("hi #a #b#c #d_1").count).toBe(3);
    expect(hashtagStat(Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ")).over).toBe(true);
  });
});

describe("activity merge", () => {
  it("sorts newest first and limits", () => {
    const ev = (k: string, at: string) => ({ key: k, at, kind: "x", text: k });
    const out = mergeEvents([[ev("a", "2026-01-01T00:00:00Z"), ev("c", "2026-03-01T00:00:00Z")], [ev("b", "2026-02-01T00:00:00Z")]], 2);
    expect(out.map((e) => e.key)).toEqual(["c", "b"]);
  });
});
