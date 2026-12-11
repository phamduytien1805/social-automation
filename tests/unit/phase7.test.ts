import { describe, expect, it, vi } from "vitest";
import { redact, redactString, REDACTED, safeErrorMessage } from "@/lib/redact";
import { checkContainer, decideRetry } from "@/services/publishing/container-check";
import { normalizeError } from "@/services/publishing/error";
import { amrMethods, hasPasswordAmr } from "@/lib/auth/amr";
import { isCronAuthorized } from "@/services/publishing/cron-auth";

const META = "EAAGm0PX4ZCpsBAKZB8xyzABCDEF1234567890abcdefGHIJKLmnop";
const TH = "THAAXyz" + "a1B2c3D4e5F6g7H8i9J0".repeat(3);
const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSJ9.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

describe("redact", () => {
  it.each([
    ["query access_token", `GET https://graph.facebook.com/v25.0/me?fields=id&access_token=${META}&x=1`, META],
    ["Bearer header", `request failed, Authorization: Bearer ${META}`, META],
    ["bare Meta token", `(#190) Error validating access token ${META} has expired`, META],
    ["Threads token", `refresh failed for ${TH}`, TH],
    ["client_secret", "client_secret=0123456789abcdef0123456789abcdef&code=abc", "0123456789abcdef0123456789abcdef"],
    ["appsecret_proof", "appsecret_proof=ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12", "ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12"],
    ["signed_request", "signed_request=abcDEF123.eyJhbGdvcml0aG0iOiJITUFDLVNIQTI1NiJ9", "eyJhbGdvcml0aG0iOiJITUFDLVNIQTI1NiJ9"],
    ["JWT (service key / n8n api key)", `X-N8N-API-KEY: ${JWT}`, JWT],
    ["JSON body", `{"access_token":"abc123secret456","token_type":"bearer"}`, "abc123secret456"],
    ["json password", `{"email":"a@b.c","password":"hunter2hunter2"}`, "hunter2hunter2"],
    ["sb_secret key", `key ${"sb_" + "secret_"}FakeTestKey0123456789abcdefXYZ leaked`, "FakeTestKey0123456789"],
    ["quoted key=value", `authorization='Basic dXNlcjpwYXNzd29yZA=='`, "dXNlcjpwYXNzd29yZA"],
  ])("%s", (_n, input, secret) => {
    const out = redactString(input);
    expect(out).not.toContain(secret);
    expect(out).toContain(REDACTED);
  });

  it("keeps ordinary text and ids readable", () => {
    const s = "Instagram rejected the image (code 100/2207009) for account 17841400008460056 container 18012345678901234";
    expect(redactString(s)).toBe(s);
  });

  it("redacts nested objects by key and by value, handles Errors and cycles-depth", () => {
    const o = redact({ a: 1, token: "xyz", nested: { Authorization: "Bearer abcdefghij", note: `see ${META}`, list: [{ client_secret: "s" }, "plain"] }, err: new Error(`boom access_token=${META}`) });
    const json = JSON.stringify(o);
    expect(json).not.toContain(META);
    expect(json).not.toContain("abcdefghij");
    expect(json).not.toContain('"xyz"');
    expect(o.a).toBe(1);
    expect(o.nested.list[1]).toBe("plain");
    expect(safeErrorMessage(new Error(`x Bearer ${META}`))).not.toContain(META);
    expect(safeErrorMessage(undefined)).toBe("unknown error");
  });

  it("redacts n8n-reported Graph errors before they are stored (results path)", () => {
    const e = normalizeError({ message: `Invalid OAuth access token - Cannot parse access token. access_token=${META}`, code: 190, type: "OAuthException" }, "instagram")!;
    expect(e.message).not.toContain(META);
    expect(e.invalidToken).toBe(true);
    const s = normalizeError(`HTTP 400 {"error":{"message":"bad","access_token":"${META}"}} Bearer ${TH}`)!;
    expect(s.message).not.toContain(META);
    expect(s.message).not.toContain(TH);
  });
});

describe("container check (injected fetch)", () => {
  const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const run = (platform: "instagram" | "threads", f: typeof fetch) => checkContainer({ platform, containerId: "c1", token: "tok-secret-12345678", graphVersion: "v25.0", fetch: f });

  it("builds the documented requests and keeps the token out of the URL", async () => {
    const f = vi.fn(async () => res({ status_code: "PUBLISHED", id: "c1" }));
    expect(await run("instagram", f as unknown as typeof fetch)).toEqual({ state: "published", detail: undefined });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v25.0/c1?fields=status_code");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-secret-12345678");
    const g = vi.fn(async () => res({ status: "ERROR", error_message: "INVALID_ASPEC_RATIO", id: "c1" }));
    expect(await run("threads", g as unknown as typeof fetch)).toEqual({ state: "error", detail: "INVALID_ASPEC_RATIO" });
    expect((g.mock.calls[0] as unknown as [string])[0]).toBe("https://graph.threads.com/v1.0/c1?fields=status,error_message");
  });

  it.each([
    ["FINISHED", "finished"],
    ["IN_PROGRESS", "in_progress"],
    ["EXPIRED", "expired"],
    ["ERROR", "error"],
    ["PUBLISHED", "published"],
  ])("maps %s", async (raw, state) => {
    expect((await run("instagram", (async () => res({ status_code: raw })) as unknown as typeof fetch)).state).toBe(state);
    expect((await run("threads", (async () => res({ status: raw })) as unknown as typeof fetch)).state).toBe(state);
  });

  it("not found vs check failed", async () => {
    expect((await run("instagram", (async () => res({ error: { code: 100, message: "Unsupported get request" } }, 400)) as unknown as typeof fetch)).state).toBe("not_found");
    expect((await run("threads", (async () => res({}, 404)) as unknown as typeof fetch)).state).toBe("not_found");
    expect((await run("instagram", (async () => res({ error: { code: 190 } }, 401)) as unknown as typeof fetch)).state).toBe("check_failed");
    expect((await run("instagram", (async () => res({}, 500)) as unknown as typeof fetch)).state).toBe("check_failed");
    expect((await run("instagram", (async () => res({ status_code: "WEIRD" })) as unknown as typeof fetch)).state).toBe("check_failed");
    expect((await run("threads", (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch)).state).toBe("check_failed");
  });
});

describe("decideRetry", () => {
  const d = (status: "failed" | "unknown", state: Parameters<typeof decideRetry>[0]["check"], mins = 60, hasContainer = true) => decideRetry({ status, hasContainer, check: state, minutesSinceUpdate: mins }).action;
  it("no container -> requeue", () => expect(d("failed", null, 5, false)).toBe("requeue"));
  it("PUBLISHED -> mark published (failed and unknown)", () => {
    expect(d("failed", { state: "published" })).toBe("mark_published");
    expect(d("unknown", { state: "published" })).toBe("mark_published");
  });
  it("ERROR/EXPIRED/not found -> requeue", () => {
    for (const s of ["error", "expired", "not_found"] as const) {
      expect(d("failed", { state: s })).toBe("requeue");
      expect(d("unknown", { state: s })).toBe("requeue");
    }
  });
  it("FINISHED/IN_PROGRESS: failed requeues; unknown is held while a publish may be in flight, then requeues", () => {
    for (const s of ["finished", "in_progress"] as const) {
      expect(d("failed", { state: s }, 1)).toBe("requeue");
      expect(d("unknown", { state: s }, 5)).toBe("hold");
      expect(d("unknown", { state: s }, 31)).toBe("requeue");
    }
  });
  it("check failure never blocks, but carries a notice", () => {
    expect(decideRetry({ status: "failed", hasContainer: true, check: { state: "check_failed" }, minutesSinceUpdate: 1 })).toMatchObject({ action: "requeue_unchecked", notice: expect.stringContaining("duplicate") });
    expect(d("unknown", { state: "check_failed" })).toBe("requeue_unchecked");
  });
});

describe("amr helpers", () => {
  const tok = (amr: unknown) => `h.${Buffer.from(JSON.stringify({ amr })).toString("base64url")}.s`;
  it("detects password in object and string forms", () => {
    expect(hasPasswordAmr(tok([{ method: "password", timestamp: 1 }]))).toBe(true);
    expect(hasPasswordAmr(tok(["otp", "password"]))).toBe(true);
    expect(hasPasswordAmr(tok([{ method: "otp" }, { method: "oauth" }]))).toBe(false);
    expect(amrMethods(tok([{ method: "otp" }]))).toEqual(["otp"]);
  });
  it("is safe on garbage", () => {
    expect(hasPasswordAmr(undefined)).toBe(false);
    expect(hasPasswordAmr("not-a-jwt")).toBe(false);
    expect(hasPasswordAmr("a.@@@.c")).toBe(false);
  });
});

describe("cleanup route auth", () => {
  it("uses the shared timing-safe bearer check", () => {
    const req = (h?: string) => new Request("http://x/api/internal/cron/cleanup-media", { headers: h ? { authorization: h } : {} });
    expect(isCronAuthorized(req("Bearer cron-secret-123456789"), ["cron-secret-123456789"])).toBe(true);
    expect(isCronAuthorized(req("Bearer wrong-secret-123456789"), ["cron-secret-123456789"])).toBe(false);
    expect(isCronAuthorized(req(), ["cron-secret-123456789"])).toBe(false);
  });
});

describe("Sentry (optional)", () => {
  it("env: all Sentry vars are optional and empty means unset", async () => {
    const { parseServerEnv, parsePublicEnv } = await import("@/lib/env");
    const base = { SUPABASE_SERVICE_ROLE_KEY: "k", TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"), APP_BASE_URL: "http://localhost:3001" };
    const env = parseServerEnv({ ...base, SENTRY_DSN: "", SENTRY_AUTH_TOKEN: "" });
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.SENTRY_AUTH_TOKEN).toBeUndefined();
    expect(parseServerEnv({ ...base, SENTRY_DSN: "https://k@o1.ingest.sentry.io/1" }).SENTRY_DSN).toContain("sentry.io");
    expect(parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_ANON_KEY: "a" }).NEXT_PUBLIC_SENTRY_DSN).toBeUndefined();
  });

  it("beforeSend redacts events, no PII, low traces sample rate", async () => {
    const { sentryOptions } = await import("@/lib/sentry-options");
    const o = sentryOptions("https://k@o1.ingest.sentry.io/1");
    expect(o.sendDefaultPii).toBe(false);
    expect(o.tracesSampleRate).toBeLessThanOrEqual(0.1);
    const ev = { message: `failed access_token=${META}`, request: { headers: { authorization: `Bearer ${META}` }, cookies: { sb: "x" } }, exception: { values: [{ value: `Bearer ${TH}`, stacktrace: { frames: [{ vars: { token: "abc" } }] } }] } };
    const out = JSON.stringify(o.beforeSend(ev));
    expect(out).not.toContain(META);
    expect(out).not.toContain(TH);
    expect(out).not.toContain('"abc"');
    expect(out).toContain("stacktrace");
  });
});
