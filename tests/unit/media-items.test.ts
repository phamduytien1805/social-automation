import { describe, expect, it } from "vitest";
import { detectKind, facebookGrid, groupIssues, formatDuration, moveItem, moveItemTo, remainingSlots, toSetItem, videoExtFor } from "@/lib/media/items";

describe("media item helpers", () => {
  it("moves items and clamps at the ends", () => {
    expect(moveItem(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    const l = ["a", "b"];
    expect(moveItem(l, 0, -1)).toBe(l);
    expect(moveItem(l, 1, 5)).toBe(l);
    expect(moveItem(l, 9, 1)).toBe(l);
    expect(moveItemTo(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  });
  it("detects file kinds and video extensions", () => {
    expect(detectKind({ name: "a.png", type: "image/png" })).toBe("image");
    expect(detectKind({ name: "a.mp4", type: "video/mp4" })).toBe("video");
    expect(detectKind({ name: "a.MOV", type: "video/quicktime" })).toBe("video");
    expect(detectKind({ name: "a.mov", type: "" })).toBe("video");
    expect(detectKind({ name: "a.webm", type: "video/webm" })).toBe("unsupported-video");
    expect(detectKind({ name: "a.pdf", type: "application/pdf" })).toBeNull();
    expect(videoExtFor({ name: "x.mov", type: "video/quicktime" })).toBe("mov");
    expect(videoExtFor({ name: "x.mkv", type: "" })).toBeNull();
  });
  it("limits to the free slots", () => {
    expect(remainingSlots(8, 5)).toEqual({ accepted: 2, dropped: 3 });
    expect(remainingSlots(10, 1)).toEqual({ accepted: 0, dropped: 1 });
    expect(remainingSlots(0, 3)).toEqual({ accepted: 3, dropped: 0 });
  });
  it("formats durations", () => {
    expect(formatDuration(7000)).toBe("0:07");
    expect(formatDuration(65000)).toBe("1:05");
    expect(formatDuration(3723000)).toBe("1:02:03");
    expect(formatDuration(null)).toBe("");
  });
  it("groups issues by platform", () => {
    expect(groupIssues([{ platform: "threads", message: "t" }, { platform: "facebook", message: "f" }, { platform: "facebook", message: "f" }, { platform: "all", message: "a" }])).toEqual([
      { label: "All platforms", messages: ["a"] },
      { label: "Facebook", messages: ["f"] },
      { label: "Threads", messages: ["t"] },
    ]);
    expect(groupIssues([])).toEqual([]);
  });
  it("maps rows to set items and grid layout", () => {
    expect(toSetItem({ media_type: "video", width: 1, height: 2, duration_ms: 5000 })).toEqual({ type: "video", width: 1, height: 2, durationMs: 5000 });
    expect(toSetItem({ media_type: "image" }).type).toBe("image");
    expect(facebookGrid(2)).toEqual({ tiles: 2, extra: 0 });
    expect(facebookGrid(7)).toEqual({ tiles: 4, extra: 3 });
  });
});
