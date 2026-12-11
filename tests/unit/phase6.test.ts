import { describe, expect, it } from "vitest";
import { formatLocal, formatUtc } from "@/lib/posts/format";
import { canModifyScheduled, isEditablePost, isScheduled, parseStatusFilter, STATUS_FILTERS, statusesForFilter } from "@/lib/posts/logic";
import { cleanTimezone, localInputToIso, MAX_LEAD_DAYS, parseScheduledAt, scheduleBounds, toLocalInput, validateScheduleTime } from "@/lib/validation/schedule";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const plus = (ms: number) => new Date(NOW.getTime() + ms);
const MIN = 60_000;
const DAY = 86_400_000;

describe("schedule time validation", () => {
  it("requires at least 2 minutes ahead in the UI (strict) and 90 s on the server", () => {
    expect(validateScheduleTime(plus(119 * 1000), NOW)).toMatch(/at least 2 minutes/);
    expect(validateScheduleTime(plus(2 * MIN), NOW)).toBeNull();
    expect(validateScheduleTime(plus(-5 * MIN), NOW)).toMatch(/at least 2 minutes/);
    expect(validateScheduleTime(plus(95 * 1000), NOW, false)).toBeNull();
    expect(validateScheduleTime(plus(80 * 1000), NOW, false)).toMatch(/at least 2 minutes/);
  });
  it("allows at most 60 days ahead", () => {
    expect(validateScheduleTime(plus(MAX_LEAD_DAYS * DAY), NOW)).toBeNull();
    expect(validateScheduleTime(plus(MAX_LEAD_DAYS * DAY + MIN), NOW)).toMatch(/60 days/);
  });
  it("rejects invalid dates", () => {
    expect(validateScheduleTime(new Date("nope"), NOW)).toMatch(/valid/);
  });
  it("parses only UTC ISO strings from the composer, with the same bounds", () => {
    expect(parseScheduledAt("2026-12-15T12:00:00.000Z", NOW)).toEqual({ date: new Date("2026-12-15T12:00:00.000Z") });
    expect(parseScheduledAt("2026-12-15T19:00:00+07:00", NOW)).toHaveProperty("error"); // offsets are not accepted: convert in the browser
    expect(parseScheduledAt("2026-12-15 12:00", NOW)).toHaveProperty("error");
    expect(parseScheduledAt("2026-12-15T10:00:30.000Z", NOW)).toHaveProperty("error"); // too soon
    expect(parseScheduledAt("2027-06-15T12:00:00.000Z", NOW)).toHaveProperty("error"); // too far
  });
  it("sanitises the IANA zone name", () => {
    expect(cleanTimezone("Asia/Ho_Chi_Minh")).toBe("Asia/Ho_Chi_Minh");
    expect(cleanTimezone("Etc/GMT+7")).toBe("Etc/GMT+7");
    expect(cleanTimezone("x'; drop table")).toBeNull();
    expect(cleanTimezone("")).toBeNull();
    expect(cleanTimezone(undefined)).toBeNull();
  });
});

describe("local <-> UTC conversion (runtime zone)", () => {
  it("round-trips a local datetime-local value through UTC", () => {
    const iso = localInputToIso("2026-12-15T14:30");
    expect(iso).not.toBeNull();
    expect(new Date(iso!).getTime()).toBe(new Date(2026, 11, 15, 14, 30).getTime()); // local-time constructor
    expect(toLocalInput(new Date(iso!))).toBe("2026-12-15T14:30");
  });
  it("rejects malformed and overflowed local values", () => {
    expect(localInputToIso("")).toBeNull();
    expect(localInputToIso("2026-12-15")).toBeNull();
    expect(localInputToIso("2026-02-31T10:00")).toBeNull();
    expect(localInputToIso("2026-12-15T25:00")).toBeNull();
  });
  it("bounds are 2 minutes and 60 days from now in local format", () => {
    const b = scheduleBounds(NOW);
    expect(b.min).toBe(toLocalInput(plus(2 * MIN)));
    expect(b.max).toBe(toLocalInput(plus(60 * DAY)));
  });
});

describe("time formatting", () => {
  it("formats the UTC fallback and a given zone (Vietnam is UTC+7)", () => {
    expect(formatUtc("2026-12-15T07:30:00Z")).toBe("15 Dec 2026, 07:30 UTC");
    expect(formatLocal("2026-12-15T07:30:00Z", "Asia/Ho_Chi_Minh")).toMatch(/^15 Dec 2026, 14:30 GMT\+7$/);
    expect(formatLocal(null)).toBe("");
    expect(formatUtc(undefined)).toBe("");
  });
});

describe("scheduled-post guards and filters", () => {
  it("a scheduled post can be modified only while every target is pending (or removed)", () => {
    expect(canModifyScheduled("scheduled", ["pending", "pending"])).toBe(true);
    expect(canModifyScheduled("scheduled", ["pending", "cancelled"])).toBe(true);
    expect(canModifyScheduled("scheduled", ["pending", "queued"])).toBe(false);
    expect(canModifyScheduled("scheduled", ["pending", "failed"])).toBe(false);
    expect(canModifyScheduled("processing", ["pending"])).toBe(false);
    expect(canModifyScheduled("draft", ["pending"])).toBe(false);
  });
  it("drafts and scheduled posts are editable, nothing else", () => {
    expect(isEditablePost("draft")).toBe(true);
    expect(isEditablePost("scheduled")).toBe(true);
    expect(isEditablePost("processing")).toBe(false);
    expect(isEditablePost("published")).toBe(false);
    expect(isScheduled("scheduled")).toBe(true);
  });
  it("has a Scheduled filter that matches only scheduled posts", () => {
    expect(STATUS_FILTERS).toContain("scheduled");
    expect(parseStatusFilter("scheduled")).toBe("scheduled");
    expect(statusesForFilter("scheduled")).toEqual(["scheduled"]);
  });
});
