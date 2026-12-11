/** CSRF state cookie for the Threads connect flow (same scheme as Facebook; separate cookie name and path). */
import { CONNECT_STATE_TTL_SECONDS } from "@/services/meta/oauth-state";

export { encodeStateCookie, newState, verifyState } from "@/services/meta/oauth-state";
export const THREADS_STATE_COOKIE = "threads_connect_state";
export const THREADS_COOKIE_PATH = "/api/social/threads";
export const threadsStateCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: THREADS_COOKIE_PATH,
  maxAge: CONNECT_STATE_TTL_SECONDS,
};
