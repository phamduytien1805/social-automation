/**
 * Meta `signed_request` (uninstall / data deletion callbacks): `base64url(signature).base64url(payload)`,
 * signature = HMAC-SHA256(payload part, app secret), payload JSON `{algorithm:"HMAC-SHA256", user_id, issued_at}`.
 * Format from Meta's data deletion callback docs; Threads uses the same envelope (not separately documented).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifySignedRequest(signedRequest: string | null | undefined, appSecret: string): { user_id: string } | null {
  if (!signedRequest || !appSecret) return null;
  const parts = signedRequest.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [sigPart, payloadPart] = parts;
  const expected = createHmac("sha256", appSecret).update(payloadPart).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(sigPart, "base64url");
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as { algorithm?: string; user_id?: string | number };
    if (payload.algorithm && String(payload.algorithm).toUpperCase() !== "HMAC-SHA256") return null;
    if (payload.user_id === undefined || payload.user_id === null || !/^\d{1,40}$/.test(String(payload.user_id))) return null;
    return { user_id: String(payload.user_id) };
  } catch {
    return null;
  }
}

/** Test/helper: build a signed_request. */
export function signRequest(payload: Record<string, unknown>, appSecret: string): string {
  const p = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", issued_at: 1, ...payload })).toString("base64url");
  return `${createHmac("sha256", appSecret).update(p).digest().toString("base64url")}.${p}`;
}
