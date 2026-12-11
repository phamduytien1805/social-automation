/**
 * Retry-time container check (C5.2). Pure: fetch and tokens are injected; no secrets are logged or returned.
 *
 * Verified against Meta docs (WebFetch 2026-12-11):
 *  - Instagram: `GET /{ig-container-id}?fields=status_code` -> EXPIRED | ERROR | FINISHED | IN_PROGRESS | PUBLISHED.
 *  - Threads:   `GET /{container-id}?fields=status,error_message` -> same five values; error_message only with ERROR.
 *    (Threads host/version `graph.threads.com/v1.0` is taken from the docs' example requests.)
 * Carousel / Reels / video containers use the same two endpoints: the id stored on the target is always the PARENT container
 * (carousel, reel, or Threads video), which is what the n8n template reports as platform_container_id, so this check
 * needs no change for multi-image or video posts.
 * Assumed (not documented): the error shape for a container that no longer exists (we treat HTTP 404, or a Graph error
 * with code 100, as "not found"); that neither API exposes the media id/permalink of a PUBLISHED container (the docs
 * only return the media id from the publish call), so the URL is left empty.
 */
import { THREADS_API_VERSION, THREADS_HOST } from "@/services/threads/threads";

export type ContainerState = "published" | "finished" | "in_progress" | "error" | "expired" | "not_found" | "check_failed";
export interface ContainerCheck {
  state: ContainerState;
  /** Short, non-secret explanation (error_message from Threads, HTTP status, ...). */
  detail?: string;
}

export interface CheckArgs {
  platform: "instagram" | "threads";
  containerId: string;
  token: string;
  graphVersion: string;
  fetch?: typeof fetch;
}

const STATES: Record<string, ContainerState> = {
  PUBLISHED: "published",
  FINISHED: "finished",
  IN_PROGRESS: "in_progress",
  ERROR: "error",
  EXPIRED: "expired",
};

/** Ask the platform for the container status. Never throws; failures become `check_failed` (or `not_found`). */
export async function checkContainer(a: CheckArgs): Promise<ContainerCheck> {
  const doFetch = a.fetch ?? fetch;
  const id = encodeURIComponent(a.containerId);
  const url =
    a.platform === "instagram"
      ? `https://graph.facebook.com/${a.graphVersion}/${id}?fields=status_code`
      : `${THREADS_HOST}/${THREADS_API_VERSION}/${id}?fields=status,error_message`;
  let res: Response;
  try {
    // Token goes in the header, never in the URL (URLs end up in logs).
    res = await doFetch(url, { headers: { Authorization: `Bearer ${a.token}` }, signal: AbortSignal.timeout(10_000) });
  } catch {
    return { state: "check_failed", detail: "network error" };
  }
  const json = (await res.json().catch(() => undefined)) as Record<string, unknown> | undefined;
  if (!res.ok) {
    const err = (json?.error ?? {}) as { code?: unknown; message?: unknown };
    if (res.status === 404 || err.code === 100) return { state: "not_found", detail: `HTTP ${res.status}` };
    return { state: "check_failed", detail: err.code === 190 || res.status === 401 ? "token rejected" : `HTTP ${res.status}` };
  }
  const raw = a.platform === "instagram" ? json?.status_code : json?.status;
  const state = typeof raw === "string" ? STATES[raw] : undefined;
  if (!state) return { state: "check_failed", detail: "unexpected response" };
  const msg = a.platform === "threads" && typeof json?.error_message === "string" ? json.error_message.slice(0, 200) : undefined;
  return { state, detail: msg };
}

export type RetryAction = "mark_published" | "requeue" | "hold" | "requeue_unchecked";
export interface RetryDecision {
  action: RetryAction;
  /** User-facing note (shown in the result notice); absent for the silent happy path. */
  notice?: string;
}

/** How long an `unknown` target is held when its container is FINISHED/IN_PROGRESS (a publish may still be in flight). */
export const HOLD_UNKNOWN_MINUTES = 30;

/**
 * Decide what to do with a failed/unknown target before it is re-queued.
 *  - no container id          -> requeue (nothing to check: no container was created or its id was never reported)
 *  - PUBLISHED                -> mark published, never publish again
 *  - ERROR / EXPIRED / gone   -> requeue (the old container is dead; n8n creates a fresh one)
 *  - FINISHED / IN_PROGRESS   -> `failed` target: requeue (n8n already reported the failure, so no publish is running;
 *                                a container that is merely FINISHED was never published). `unknown` target: a publish
 *                                call may still be in flight (we never got an answer), so HOLD for HOLD_UNKNOWN_MINUTES
 *                                after the last change; after that no publish can still be running -> requeue.
 *  - check failed             -> requeue anyway (a failed retry must not be blocked by a flaky check; an `unknown`
 *                                retry only reaches here because the user confirmed "Retry anyway"), with a notice.
 */
export function decideRetry(i: { status: "failed" | "unknown"; hasContainer: boolean; check: ContainerCheck | null; minutesSinceUpdate: number }): RetryDecision {
  if (!i.hasContainer || !i.check) return { action: "requeue" };
  switch (i.check.state) {
    case "published":
      return { action: "mark_published", notice: "already published (confirmed by the platform), so it was not posted again" };
    case "error":
    case "expired":
    case "not_found":
      return { action: "requeue" };
    case "finished":
    case "in_progress":
      if (i.status === "unknown" && i.minutesSinceUpdate < HOLD_UNKNOWN_MINUTES) {
        return { action: "hold", notice: `not retried: the platform still shows its container as ${i.check.state === "finished" ? "ready" : "processing"}, so a publish may be in flight. Check again in a few minutes, or use Mark as published` };
      }
      return { action: "requeue" };
    case "check_failed":
      return { action: "requeue_unchecked", notice: "could not be checked on the platform before retrying; if the earlier attempt did publish, this may create a duplicate" };
  }
}
