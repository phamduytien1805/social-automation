import { describe, expect, it } from "vitest";
import { daysQueryRange, parseDay, parseView, shiftDay, weekDays, weekStart } from "@/lib/calendar";
import { accountsNeedingVideoReconnect, canPublishVideoOf } from "@/lib/accounts";
import { dateRangeToUtc, dayStartUtc, escapeLike, ilikeOrFilter, parseDateKey, parseSearchText, parseTimeZone, queryString } from "@/lib/search";
import { formatRate, platformStats, successRate } from "@/lib/stats";

describe("calendar week/day helpers", () => {
  it("parses view and day", () => {
    expect(parseView("week")).toBe("week");
    expect(parseView("day")).toBe("day");
    expect(parseView("x")).toBe("month");
    expect(parseDay("2026-12-11", "f")).toBe("2026-12-11");
    expect(parseDay("2026-02-30", "f")).toBe("f");
    expect(parseDay(undefined, "f")).toBe("f");
  });
  it("shifts days across month/year and finds the Monday", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(weekStart("2026-12-13")).toBe("2026-12-07"); // Sunday -> Monday before
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(weekDays("2026-12-30")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  });
  it("widens the query window", () => {
    const r = daysQueryRange("2026-12-07", "2026-12-13");
    expect(r.from).toBe("2026-12-06T00:00:00.000Z");
    expect(r.to).toBe("2026-12-15T00:00:00.000Z");
  });
});

describe("search helpers", () => {
  it("escapes like wildcards and quotes the or-filter", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
    expect(ilikeOrFilter(["title", "caption"], "")).toBeNull();
    const f = ilikeOrFilter(["title", "caption"], 'a,b)"c')!;
    expect(f).toBe('title.ilike."%a,b)\\"c%",caption.ilike."%a,b)\\"c%"');
  });
  it("normalises text, dates and zones", () => {
    expect(parseSearchText("  a   b ")).toBe("a b");
    expect(parseSearchText("x".repeat(500))).toHaveLength(100);
    expect(parseDateKey("2026-02-29")).toBe("");
    expect(parseDateKey("2026-12-11")).toBe("2026-12-11");
    expect(parseTimeZone("Asia/Ho_Chi_Minh")).toBe("Asia/Ho_Chi_Minh");
    expect(parseTimeZone("Nope/Zone")).toBe("UTC");
  });
  it("converts a local date range to UTC (half-open)", () => {
    expect(dayStartUtc("2026-12-11", "Asia/Ho_Chi_Minh").toISOString()).toBe("2026-12-10T17:00:00.000Z");
    expect(dayStartUtc("2026-12-11", "America/New_York").toISOString()).toBe("2026-12-11T05:00:00.000Z");
    expect(dateRangeToUtc("2026-12-10", "2026-12-11", "Asia/Ho_Chi_Minh")).toEqual({ fromIso: "2026-12-09T17:00:00.000Z", toIso: "2026-12-11T17:00:00.000Z" });
    expect(dateRangeToUtc("2026-12-11", "2026-12-10", "UTC")).toEqual({ fromIso: "2026-12-10T00:00:00.000Z", toIso: "2026-12-12T00:00:00.000Z" });
    expect(dateRangeToUtc("", "", "UTC")).toEqual({ fromIso: null, toIso: null });
    // DST: US spring forward 2026-03-08
    expect(dayStartUtc("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(dayStartUtc("2026-03-09", "America/New_York").toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });
  it("builds short query strings", () => {
    expect(queryString({ status: "all", q: "hi", page: 0 }, { status: "all" })).toBe("?q=hi");
    expect(queryString({})).toBe("");
  });
});

describe("platform stats", () => {
  it("aggregates and is honest about zero data", () => {
    const s = platformStats([
      { platform: "facebook", outcome: "success" }, { platform: "facebook", outcome: "failed" }, { platform: "facebook", outcome: "success" },
      { platform: "threads", outcome: "unknown" }, { platform: "instagram", outcome: null },
    ]);
    expect(s.perPlatform.find((p) => p.platform === "facebook")).toMatchObject({ published: 2, failed: 1 });
    expect(s.perPlatform.find((p) => p.platform === "instagram")?.rate).toBeNull();
    expect(s.perPlatform.find((p) => p.platform === "threads")).toMatchObject({ unknown: 1, rate: null });
    expect(s.overall).toMatchObject({ published: 2, failed: 1, unknown: 1 });
    expect(formatRate(s.overall.rate)).toBe("67%");
    expect(formatRate(successRate(0, 0))).toBe("No data");
  });
});

describe("facebook video reconnect hint", () => {
  it("flags Pages without a confirmed video permission only when a video is present", () => {
    expect(canPublishVideoOf({ can_publish_video: true })).toBe(true);
    expect(canPublishVideoOf({})).toBeNull();
    const accts = [{ platform: "facebook", canPublishVideo: false }, { platform: "facebook", canPublishVideo: null }, { platform: "facebook", canPublishVideo: true }, { platform: "instagram", canPublishVideo: false }];
    expect(accountsNeedingVideoReconnect(accts, true)).toHaveLength(2);
    expect(accountsNeedingVideoReconnect(accts, false)).toHaveLength(0);
  });
});
