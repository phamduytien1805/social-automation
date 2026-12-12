/**
 * Location tagging rules shared by the composer (client) and the server (pure, no imports from server code).
 *
 * A location is a Facebook "location page": a numeric id plus a display name. Meta facts (docs checked 2026-12-12):
 *  - Facebook: `place=<id>` on POST /{page}/feed (text and multi-photo feed) and POST /{page}/photos. NOT sent for
 *    Facebook videos (`/videos`: not verified).
 *  - Instagram: `location_id=<id>` on POST /{ig}/media for a single image, a REELS container and the CAROUSEL parent
 *    container (never on carousel children).
 *  - Threads: not supported in this app (location tagging needs the `threads_location_tagging` permission).
 */
import { z } from "zod";

export type LocationPlatform = "facebook" | "instagram" | "threads";

export const locationSchema = z.object({
  id: z.string().regex(/^\d{1,24}$/, "Invalid location"),
  name: z.string().trim().min(1).max(200),
});
export type Location = z.infer<typeof locationSchema>;

export interface PlaceOption extends Location {
  city: string | null;
  country: string | null;
  street: string | null;
}

/** Form fields -> a location, or null when blank/invalid (a bad id is ignored rather than failing the save). */
export function parseLocationFields(id: unknown, name: unknown): Location | null {
  const r = locationSchema.safeParse({ id: typeof id === "string" ? id.trim() : "", name: typeof name === "string" ? name : "" });
  return r.success ? r.data : null;
}

/** "City, Country" (omitting empty parts and a city that repeats the place name). */
export function placeSubtitle(p: { name: string; city: string | null; country: string | null }): string {
  const city = p.city && p.city.trim().toLowerCase() !== p.name.trim().toLowerCase() ? p.city : null;
  return [city, p.country].filter(Boolean).join(", ");
}

/** Chip text: "Thành phố Hồ Chí Minh · Ho Chi Minh City, Vietnam". */
export function placeLabel(p: { name: string; city: string | null; country: string | null }): string {
  const sub = placeSubtitle(p);
  return sub ? `${p.name} · ${sub}` : p.name;
}

/** The id sent to Meta for one target, or null: Facebook videos, Threads, and posts without a location never get one. */
export function locationIdForTarget(platform: string, media: { type: string }[], locationId: string | null | undefined): string | null {
  if (!locationId) return null;
  if (platform === "instagram") return locationId;
  if (platform === "facebook") return media.length === 1 && media[0].type === "video" ? null : locationId;
  return null;
}

export interface LocationAvailability {
  /** Platforms that will be tagged. */
  tagged: ("facebook" | "instagram")[];
  /** Human-readable lines for the composer. */
  text: string;
  /** Facebook is selected but its video post cannot carry the place. */
  facebookVideoSkipped: boolean;
  threadsSkipped: boolean;
}

/** "Tagged on Facebook and Instagram · not available on Threads" for the current selection and media. */
export function locationAvailability(platforms: LocationPlatform[], media: { type: string }[]): LocationAvailability {
  const fbVideo = platforms.includes("facebook") && media.length === 1 && media[0].type === "video";
  const tagged: ("facebook" | "instagram")[] = [];
  if (platforms.includes("facebook") && !fbVideo) tagged.push("facebook");
  if (platforms.includes("instagram")) tagged.push("instagram");
  const names = tagged.map((p) => (p === "facebook" ? "Facebook" : "Instagram"));
  const parts: string[] = [];
  parts.push(names.length ? `Tagged on ${names.join(" and ")}` : "Not tagged on any selected account");
  if (platforms.includes("threads")) parts.push("not available on Threads");
  if (fbVideo) parts.push("not on Facebook videos");
  return { tagged, text: parts.join(" · "), facebookVideoSkipped: fbVideo, threadsSkipped: platforms.includes("threads") };
}

/** Roving active option for the combobox listbox. -1 = none (focus stays in the input). Wraps around. */
export function moveActive(current: number, key: "ArrowDown" | "ArrowUp" | "Home" | "End", count: number): number {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return current < 0 || current >= count - 1 ? 0 : current + 1;
  return current <= 0 ? count - 1 : current - 1;
}

/** What is stored as `location_name`: the chip label (<= 200 chars). */
export const storedLocationName = (p: { name: string; city: string | null; country: string | null }): string => placeLabel(p).slice(0, 200);

/** The place name alone (before " · "), for "is at <place>" in previews. */
export const shortLocationName = (label: string): string => label.split(" · ")[0] || label;
