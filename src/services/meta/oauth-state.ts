/** CSRF state for the Page-connect OAuth flow: random value in an httpOnly cookie bound to the user id. */
import { randomBytes, timingSafeEqual } from "node:crypto";

export const CONNECT_STATE_COOKIE = "fb_connect_state";
export const CONNECT_STATE_TTL_SECONDS = 600;

export function newState(): string {
  return randomBytes(24).toString("base64url");
}

/** Cookie value = `<userId>.<state>`; the same `state` goes to Facebook. */
export function encodeStateCookie(userId: string, state: string): string {
  return `${userId}.${state}`;
}

export function verifyState(cookieValue: string | undefined, userId: string, returnedState: string | null | undefined): boolean {
  if (!cookieValue || !returnedState) return false;
  const expected = Buffer.from(encodeStateCookie(userId, returnedState));
  const actual = Buffer.from(cookieValue);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export const stateCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/api/social/facebook",
  maxAge: CONNECT_STATE_TTL_SECONDS,
};
