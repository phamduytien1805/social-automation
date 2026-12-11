/** Pure helpers for the composer media manager (no DOM, no server imports). */
import { MEDIA_LIMITS, type MediaSetIssue, type MediaSetItem } from "@/lib/validation/media-set";
import type { MediaExt, MediaKind } from "@/lib/validation/media";

/** Moves the item at `from` by `delta` positions (clamped). Returns the same array when nothing changes. */
export function moveItem<T>(list: readonly T[], from: number, delta: number): T[] {
  const to = Math.max(0, Math.min(list.length - 1, from + delta));
  if (from < 0 || from >= list.length || to === from) return list as T[];
  const next = [...list];
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
}

/** Moves the item at `from` to index `to` (drag-and-drop reorder). */
export function moveItemTo<T>(list: readonly T[], from: number, to: number): T[] {
  return moveItem(list, from, to - from);
}

export interface FileLike {
  name: string;
  type: string;
}

const VIDEO_EXT: Record<string, MediaExt> = { mp4: "mp4", mov: "mov", m4v: "mp4" };

/** Video extension for a file (MIME first, then file name). null = not an accepted video. */
export function videoExtFor(file: FileLike): MediaExt | null {
  if (file.type === "video/mp4") return "mp4";
  if (file.type === "video/quicktime") return "mov";
  if (file.type && file.type.startsWith("video/")) return null;
  const m = /\.([a-z0-9]+)$/i.exec(file.name);
  return (m && VIDEO_EXT[m[1].toLowerCase()]) || null;
}

/** "image" for anything the browser may decode as an image, "video" for MP4/MOV, null for everything else. */
export function detectKind(file: FileLike): MediaKind | "unsupported-video" | null {
  if (file.type.startsWith("image/")) return "image";
  if (videoExtFor(file)) return "video";
  if (file.type.startsWith("video/")) return "unsupported-video";
  return null;
}

/** How many of `incoming` files fit; the rest are dropped. */
export function remainingSlots(current: number, incoming: number, max: number = MEDIA_LIMITS.maxItems): { accepted: number; dropped: number } {
  const accepted = Math.max(0, Math.min(incoming, max - current));
  return { accepted, dropped: incoming - accepted };
}

/** "0:07", "1:05", "1:02:03". Unknown -> "". */
export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms < 0) return "";
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Row shape persisted for display (edit page / detail page). */
export function toSetItem(m: { media_type?: string | null; type?: string; width?: number | null; height?: number | null; duration_ms?: number | null; durationMs?: number | null }): MediaSetItem {
  return { type: (m.type ?? m.media_type) === "video" ? "video" : "image", width: m.width ?? null, height: m.height ?? null, durationMs: m.durationMs ?? m.duration_ms ?? null };
}

/** Facebook multi-photo grid: up to 4 tiles, the 4th shows "+N" for the rest. */
export function facebookGrid(count: number): { tiles: number; extra: number } {
  const tiles = Math.min(count, 4);
  return { tiles, extra: Math.max(0, count - 4) };
}

const GROUP_LABEL = { all: "All platforms", facebook: "Facebook", instagram: "Instagram", threads: "Threads" } as const;

/** Groups validateMediaSet issues by platform (stable order: all, Facebook, Instagram, Threads), deduplicated. */
export function groupIssues(issues: MediaSetIssue[]): { label: string; messages: string[] }[] {
  return (["all", "facebook", "instagram", "threads"] as const)
    .map((p) => ({ label: GROUP_LABEL[p], messages: [...new Set(issues.filter((i) => i.platform === p).map((i) => i.message))] }))
    .filter((g) => g.messages.length > 0);
}
