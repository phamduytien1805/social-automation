/** Pure helper (unit tested): extract the token from `Authorization: Bearer <token>`. */
export function parseBearer(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer ([A-Za-z0-9_\-.~+/=]{16,512})$/.exec(header.trim());
  return m ? m[1] : null;
}
