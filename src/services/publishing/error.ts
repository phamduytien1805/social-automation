import { redactString } from "@/lib/redact";
import { isInvalidTokenError } from "@/services/meta/graph";
import type { ResultItem } from "@/lib/validation/internal";

export interface NormalizedError {
  message: string;
  code?: number;
  subcode?: number;
  invalidToken: boolean;
}

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);

/**
 * Friendly text for known Graph / Instagram errors (codes from Meta's error reference; the 2207xxx media subcodes
 * are from prior knowledge of the Instagram Content Publishing errors, not re-verified against the docs).
 */
export function friendlyGraphMessage(code: number | undefined, subcode: number | undefined, message: string): string {
  if (subcode === 2207042 || (code === 9 && subcode === undefined)) {
    return "Instagram daily publishing limit reached (about 100 API posts per 24 hours per account). Try again later.";
  }
  if (code === 4 || code === 17 || code === 32 || code === 613) return "Meta rate limit reached. Try again in a while.";
  if (subcode === 2207009 || subcode === 2207023) return "Instagram does not accept this image's aspect ratio (allowed: 4:5 to 1.91:1).";
  if (subcode === 2207004) return "Instagram rejected the image: file too large.";
  if (subcode === 2207005) return "Instagram rejected the image: unsupported format (JPEG only).";
  if (subcode === 2207003 || subcode === 2207052) return "Instagram could not download the image (the link may have expired). Try again.";
  if (subcode !== undefined && subcode >= 2207001 && subcode <= 2207099) return `Instagram rejected the image: ${message}`;
  return message;
}

/**
 * Invalid location / place errors. Instagram: `INSTAGRAM_PLATFORM_API__INVALID_LOCATION_ID` (Meta docs, checked 2026-12-12).
 * Facebook's exact text for a bad `place` is not documented, so this also matches the common wordings.
 */
const LOCATION_ERROR = /INVALID_LOCATION|location[_ ]?id|invalid[^.]{0,30}\b(location|place)\b|\b(location|place)\b[^.]{0,40}(invalid|not valid|does not exist|not found)/i;

export function isLocationError(text: string): boolean {
  return LOCATION_ERROR.test(text);
}

export function locationErrorMessage(platform?: string): string {
  const who = platform === "instagram" ? "Instagram" : platform === "facebook" ? "Facebook" : "The platform";
  return `${who} rejected the location. Pick another place or remove it.`;
}

/** Normalize the error n8n reports (string or Graph error object) into a short message + invalid-token flag. */
export function normalizeError(error: ResultItem["error"], platform?: string): NormalizedError | null {
  if (error === null || error === undefined) return null;
  // Redact BEFORE anything is stored or shown: n8n forwards raw Graph error bodies (C8).
  if (typeof error === "string") {
    if (platform !== "threads" && isLocationError(error)) return { message: locationErrorMessage(platform), invalidToken: false };
    return { message: redactString(error).slice(0, 1000), invalidToken: isInvalidTokenError(undefined, error) };
  }
  const code = num(error.code);
  const subcode = num(error.error_subcode);
  const raw = redactString(error.message ?? "Publish failed").slice(0, 1000);
  if (platform !== "threads" && isLocationError([raw, typeof error.error_user_msg === "string" ? error.error_user_msg : "", typeof error.error_user_title === "string" ? error.error_user_title : ""].join(" "))) {
    return { message: `${locationErrorMessage(platform)}${code !== undefined ? ` (code ${code}${subcode !== undefined ? `/${subcode}` : ""})` : ""}`, code, subcode, invalidToken: false };
  }
  let friendly = friendlyGraphMessage(code, subcode, raw);
  if (platform === "threads" && (code === 4 || code === 17 || code === 32 || code === 613 || /publishing limit|rate limit|too many/i.test(raw))) {
    friendly = "Threads publishing limit reached (250 posts per 24 hours). Try again later.";
  }
  // Threads/Graph report expired or revoked tokens as OAuthException (usually code 190).
  const oauthToken = error.type === "OAuthException" && /token|session/i.test(raw);
  const tag = code !== undefined ? ` (code ${code}${subcode !== undefined ? `/${subcode}` : ""})` : "";
  return { message: `${friendly}${tag}`, code, subcode, invalidToken: oauthToken || isInvalidTokenError(code, error.message) };
}
