import { describe, expect, it } from "vitest";
import { magicLinkSchema, profileSchema, safeNextPath } from "@/lib/validation/auth";

describe("auth validation", () => {
  it("normalises and validates email", () => {
    expect(magicLinkSchema.parse({ email: "  A@B.com " }).email).toBe("a@b.com");
    expect(magicLinkSchema.safeParse({ email: "nope" }).success).toBe(false);
  });
  it("limits profile name length", () => {
    expect(profileSchema.safeParse({ full_name: "x".repeat(121) }).success).toBe(false);
  });
  it("blocks open redirects", () => {
    expect(safeNextPath("/dashboard/posts")).toBe("/dashboard/posts");
    expect(safeNextPath("//evil.com")).toBe("/dashboard");
    expect(safeNextPath("https://evil.com")).toBe("/dashboard");
    expect(safeNextPath(null)).toBe("/dashboard");
  });
});
