import { describe, expect, it } from "vitest";
import {
  canCancelTarget, canDeletePost, canMarkPublished, canRetry, canRetryAnyway, failedCount, isEditableDraft, isStuck, parsePlatformUrl,
  parseStatusFilter, statusesForFilter, STATUS_FILTERS, type TargetStatus,
} from "@/lib/posts/logic";
import { cleanOverrides, effectiveCaption, validateComposer, validateDraft } from "@/lib/validation/composer";
import { snippet } from "@/lib/posts/format";

describe("target state guards", () => {
  it("only failed targets can be retried; only unknown can be marked or retried anyway", () => {
    const all: TargetStatus[] = ["pending", "queued", "publishing", "published", "failed", "unknown", "cancelled"];
    expect(all.filter(canRetry)).toEqual(["failed"]);
    expect(all.filter(canRetryAnyway)).toEqual(["unknown"]);
    expect(all.filter(canMarkPublished)).toEqual(["unknown"]);
    expect(all.filter(canCancelTarget)).toEqual(["pending"]);
  });
  it("drafts are editable, nothing else", () => {
    expect(isEditableDraft("draft")).toBe(true);
    expect(isEditableDraft("failed")).toBe(false);
    expect(isEditableDraft("processing")).toBe(false);
  });
  it("post deletion is blocked while any target is queued or publishing", () => {
    expect(canDeletePost(["published", "failed", "unknown", "pending", "cancelled"])).toBe(true);
    expect(canDeletePost(["published", "queued"])).toBe(false);
    expect(canDeletePost(["publishing"])).toBe(false);
  });
  it("counts failed targets for bulk retry (unknown is not included)", () => {
    expect(failedCount(["failed", "unknown", "published", "failed"])).toBe(2);
  });
});

describe("stuck detection (15 minutes)", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const ago = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
  it("publishing is stuck by claimed_at, falling back to updated_at", () => {
    expect(isStuck({ status: "publishing", claimed_at: ago(16), updated_at: ago(1) }, now)).toBe(true);
    expect(isStuck({ status: "publishing", claimed_at: ago(14), updated_at: ago(60) }, now)).toBe(false);
    expect(isStuck({ status: "publishing", claimed_at: null, updated_at: ago(20) }, now)).toBe(true);
  });
  it("queued is stuck when neither updated_at nor due_at is recent", () => {
    expect(isStuck({ status: "queued", claimed_at: null, updated_at: ago(30), due_at: ago(30) }, now)).toBe(true);
    expect(isStuck({ status: "queued", claimed_at: null, updated_at: ago(30), due_at: ago(5) }, now)).toBe(false);
  });
  it("other statuses are never stuck", () => {
    for (const s of ["pending", "published", "failed", "unknown", "cancelled"] as const) expect(isStuck({ status: s, claimed_at: ago(999), updated_at: ago(999) }, now)).toBe(false);
  });
});

describe("status filters", () => {
  it("parses unknown values to all", () => {
    expect(parseStatusFilter(undefined)).toBe("all");
    expect(parseStatusFilter("bogus")).toBe("all");
    expect(parseStatusFilter("failed")).toBe("failed");
  });
  it("maps filters to post statuses", () => {
    expect(statusesForFilter("all")).toBeNull();
    expect(statusesForFilter("in_progress")).toEqual(["processing"]);
    expect(statusesForFilter("scheduled")).toEqual(["scheduled"]);
    expect(statusesForFilter("draft")).toEqual(["draft"]);
    expect(statusesForFilter("partially_published")).toEqual(["partially_published"]);
    expect(STATUS_FILTERS).toContain("published");
  });
});

describe("platform url for Mark as published", () => {
  it("accepts blank, http and https; rejects other schemes and junk", () => {
    expect(parsePlatformUrl("  ")).toBeNull();
    expect(parsePlatformUrl("https://facebook.com/x/posts/1")).toBe("https://facebook.com/x/posts/1");
    expect(parsePlatformUrl("javascript:alert(1)")).toBeUndefined();
    expect(parsePlatformUrl("not a url")).toBeUndefined();
    expect(parsePlatformUrl(`https://a.co/${"x".repeat(600)}`)).toBeUndefined();
  });
});

describe("composer validation with per-platform overrides", () => {
  it("uses the override only when non-blank", () => {
    expect(effectiveCaption("base", { threads: "short" }, "threads")).toBe("short");
    expect(effectiveCaption("base", { threads: "   " }, "threads")).toBe("base");
    expect(effectiveCaption("base", { threads: "short" }, "facebook")).toBe("base");
  });
  it("a long base caption is fine for Threads when it has a short override", () => {
    const long = "a".repeat(800);
    expect(validateComposer({ caption: long, overrides: {}, hasImage: false, platforms: ["threads"] })).not.toEqual([]);
    expect(validateComposer({ caption: long, overrides: { threads: "short one" }, hasImage: false, platforms: ["threads", "facebook"] })).toEqual([]);
  });
  it("an over-long override is reported for its platform", () => {
    const errs = validateComposer({ caption: "ok", overrides: { threads: "b".repeat(501) }, hasImage: false, platforms: ["threads"] });
    expect(errs[0]).toMatch(/^Threads override: Threads posts are limited to 500/);
  });
  it("Instagram needs an image and respects its limits; errors are deduplicated", () => {
    const errs = validateComposer({ caption: "", overrides: {}, hasImage: false, platforms: ["facebook", "instagram", "threads"] });
    expect(errs.filter((e) => e === "Write a caption or add an image or video.")).toHaveLength(1);
    expect(validateComposer({ caption: "x", overrides: {}, hasImage: false, platforms: ["instagram"] })).toContain("Instagram needs at least one image or video.");
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(validateComposer({ caption: "x", overrides: { instagram: tags }, hasImage: true, platforms: ["instagram"] }).join()).toMatch(/at most 30 hashtags/);
  });
  it("Threads counts emoji by bytes in the effective caption", () => {
    const errs = validateComposer({ caption: "😀".repeat(126), overrides: {}, hasImage: false, platforms: ["threads"] });
    expect(errs.join()).toMatch(/limited to 500/);
  });
  it("cleanOverrides drops blanks and unselected platforms", () => {
    expect(cleanOverrides({ facebook: " ", threads: "t", instagram: "i" }, ["facebook", "threads"])).toEqual({ threads: "t" });
  });
  it("drafts only need something to hold and an account", () => {
    expect(validateDraft({ caption: "", hasImage: false, accountCount: 1 })).toHaveLength(1);
    expect(validateDraft({ caption: "x", hasImage: false, accountCount: 0 })).toHaveLength(1);
    expect(validateDraft({ caption: "a".repeat(800), hasImage: false, accountCount: 1 })).toEqual([]);
  });
});

describe("snippet", () => {
  it("collapses whitespace and truncates", () => {
    expect(snippet("a\n\n b")).toBe("a b");
    expect(snippet("x".repeat(200), 10)).toHaveLength(10);
    expect(snippet("  ")).toBe("(no caption)");
  });
});
