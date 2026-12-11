import { isInvalidTokenError } from "@/services/meta/graph";
import type { ResultItem } from "@/lib/validation/internal";

export interface NormalizedError {
  message: string;
  code?: number;
  invalidToken: boolean;
}

/** Normalize the error n8n reports (string or Graph error object) into a short message + invalid-token flag. */
export function normalizeError(error: ResultItem["error"]): NormalizedError | null {
  if (error === null || error === undefined) return null;
  if (typeof error === "string") {
    return { message: error.slice(0, 1000), invalidToken: isInvalidTokenError(undefined, error) };
  }
  const code = typeof error.code === "number" ? error.code : typeof error.code === "string" && /^\d+$/.test(error.code) ? Number(error.code) : undefined;
  const message = (error.message ?? "Publish failed").slice(0, 1000);
  return { message: code !== undefined ? `${message} (code ${code})` : message, code, invalidToken: isInvalidTokenError(code, error.message) };
}
