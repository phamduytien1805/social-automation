import { timingSafeEqual } from "node:crypto";
import { parseBearer } from "./auth-header";

/** Accept `Authorization: Bearer <INTERNAL_API_SECRET | CRON_SECRET>` (Vercel Cron sends CRON_SECRET). */
export function isCronAuthorized(request: Request, secrets: (string | undefined)[]): boolean {
  const token = parseBearer(request.headers.get("authorization"));
  if (!token) return false;
  const t = Buffer.from(token);
  return secrets.some((s) => {
    if (!s) return false;
    const b = Buffer.from(s);
    return b.length === t.length && timingSafeEqual(b, t);
  });
}
