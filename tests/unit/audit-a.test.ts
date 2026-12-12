import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildDialogUrl, createGraphClient, PAGE_SCOPES, VIDEO_PERMISSION } from "@/services/meta/graph";
import { keyringFromEnv } from "@/lib/security/keyring";
import { reencryptPayload } from "@/lib/security/reencrypt";
import { createSecretBox } from "@/lib/security/secret-box";
import { checkMagicBytes, checkStorageQuota, USER_STORAGE_QUOTA_BYTES } from "@/lib/validation/media";
import { evaluateSchedulerHealth, SCHEDULER_STALE_AFTER_MS } from "@/services/publishing/scheduler-health-core";
import { formatRetired, parseRetired } from "@/services/n8n/reconcile-core";
import { renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "@/services/n8n/template";

describe("item 1: Facebook scopes", () => {
  it("requests publish_video and keeps business_management (Business-Manager-owned Pages)", () => {
    expect(PAGE_SCOPES).toContain("publish_video");
    expect(PAGE_SCOPES).toContain("business_management");
    const u = new URL(buildDialogUrl({ appId: "1", appSecret: "s", version: "v25.0" }, { redirectUri: "https://x.test/cb", state: "st" }));
    expect(u.searchParams.get("scope")!.split(",")).toContain("publish_video");
  });
  it("listGrantedPermissions returns granted permissions only, and null on failure", async () => {
    const ok = createGraphClient({ appId: "1", appSecret: "s", version: "v25.0", fetch: (async () => new Response(JSON.stringify({ data: [{ permission: "publish_video", status: "granted" }, { permission: "pages_manage_posts", status: "declined" }] }))) as unknown as typeof fetch });
    const granted = await ok.listGrantedPermissions("T");
    expect(granted).toEqual([VIDEO_PERMISSION]);
    const bad = createGraphClient({ appId: "1", appSecret: "s", version: "v25.0", fetch: (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch });
    expect(await bad.listGrantedPermissions("T")).toBeNull();
  });
});

describe("item 2: report nodes retry (template v5)", () => {
  const acc = (platform: "facebook" | "instagram" | "threads", n: number): RenderAccount => ({ socialAccountId: `00000000-0000-4000-8000-0000000000${n}${n}`, platform, platformAccountId: `${n}000${n}`, name: `A${n}`, credentialId: `c${n}` });
  const w = renderWorkflow({ templateVersion: TEMPLATE_VERSION, appBaseUrl: "https://app.example.com", graphVersion: "v25.0", webhookPath: "p", webhookCredId: "wh", callbackCredId: "cb", accounts: [acc("facebook", 1), acc("instagram", 2), acc("threads", 3)] });
  it("is version 6", () => expect(TEMPLATE_VERSION).toBe(6));
  it("every node posting to /api/internal/results retries 5 times, 5 s apart", () => {
    const reports = w.nodes.filter((n) => String((n.parameters as { url?: string }).url ?? "").endsWith("/api/internal/results"));
    expect(reports.length).toBe(2 + 2 * 2); // shared report + no-credential, ok + failed per IG and per Threads account
    for (const n of reports) expect(n, n.name).toMatchObject({ retryOnFail: true, maxTries: 5, waitBetweenTries: 5000 });
  });
  it("Graph call nodes are not given retries (a retried publish call could post twice)", () => {
    const graph = w.nodes.filter((n) => String((n.parameters as { url?: string }).url ?? "").includes("graph."));
    expect(graph.length).toBeGreaterThan(0);
    for (const n of graph) expect((n as { retryOnFail?: boolean }).retryOnFail).toBeUndefined();
  });
});

describe("item 5: key rotation keyring", () => {
  const k1 = randomBytes(32).toString("base64");
  const k2 = randomBytes(32).toString("base64");
  it("current key only (backwards compatible)", () => {
    const r = keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k1 });
    expect(r.currentVersion).toBe(1);
    expect(Object.keys(r.keys)).toEqual(["1"]);
  });
  it("decrypts rows of previous versions, encrypts with the current one", () => {
    const old = createSecretBox(keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k1, TOKEN_ENCRYPTION_KEY_VERSION: "1" }));
    const legacy = old.encrypt("tok", "aad");
    const ring = keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k2, TOKEN_ENCRYPTION_KEY_VERSION: "2", TOKEN_ENCRYPTION_KEY_V1: k1 });
    expect(ring.currentVersion).toBe(2);
    const box = createSecretBox(ring);
    expect(box.decrypt(legacy, "aad")).toBe("tok");
    const fresh = box.encrypt("tok2", "aad");
    expect(box.keyVersionOf(fresh)).toBe(2);
    expect(box.decrypt(fresh, "aad")).toBe("tok2");
    // without the old key, old rows are unreadable (clear error)
    expect(() => createSecretBox(keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k2, TOKEN_ENCRYPTION_KEY_VERSION: "2" })).decrypt(legacy, "aad")).toThrow(/No encryption key available for version 1/);
  });
  it("rejects malformed or conflicting keys", () => {
    expect(() => keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k1, TOKEN_ENCRYPTION_KEY_V1: "short" })).toThrow(/TOKEN_ENCRYPTION_KEY_V1/);
    expect(() => keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k1, TOKEN_ENCRYPTION_KEY_VERSION: "2", TOKEN_ENCRYPTION_KEY_V2: k2 })).toThrow(/conflicts/);
    expect(() => keyringFromEnv({ TOKEN_ENCRYPTION_KEY: "nope" })).toThrow(/TOKEN_ENCRYPTION_KEY/);
    expect(keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k1, TOKEN_ENCRYPTION_KEY_V1: "" }).keys[1]).toBeDefined(); // empty previous var ignored
  });
  it("reencryptPayload migrates old payloads only, keeping the aad binding", () => {
    const ring = keyringFromEnv({ TOKEN_ENCRYPTION_KEY: k2, TOKEN_ENCRYPTION_KEY_VERSION: "2", TOKEN_ENCRYPTION_KEY_V1: k1 });
    const box = createSecretBox(ring);
    const legacy = createSecretBox({ currentVersion: 1, keys: { 1: Buffer.from(k1, "base64") } }).encrypt("secret", "social-account:x");
    const next = reencryptPayload(box, 2, legacy, "social-account:x");
    expect(next).not.toBeNull();
    expect(box.keyVersionOf(next!)).toBe(2);
    expect(box.decrypt(next!, "social-account:x")).toBe("secret");
    expect(reencryptPayload(box, 2, next!, "social-account:x")).toBeNull();
    expect(() => reencryptPayload(box, 2, legacy, "wrong-aad")).toThrow();
  });
});

describe("item 4: scheduler health", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  it("never recorded => stale", () => expect(evaluateSchedulerHealth(null, now)).toEqual({ lastOkAt: null, stale: true, lastError: null, lastErrorAt: null }));
  it("recent OK => healthy; older than 5 minutes => stale", () => {
    expect(evaluateSchedulerHealth({ last_ok_at: ago(60_000), last_error: null, last_error_at: null }, now).stale).toBe(false);
    expect(evaluateSchedulerHealth({ last_ok_at: ago(SCHEDULER_STALE_AFTER_MS), last_error: null, last_error_at: null }, now).stale).toBe(false);
    expect(evaluateSchedulerHealth({ last_ok_at: ago(SCHEDULER_STALE_AFTER_MS + 1000), last_error: null, last_error_at: null }, now).stale).toBe(true);
  });
  it("shows the last error only when it is newer than the last OK cycle", () => {
    expect(evaluateSchedulerHealth({ last_ok_at: ago(10 * 60_000), last_error: "boom", last_error_at: ago(60_000) }, now)).toMatchObject({ stale: true, lastError: "boom" });
    expect(evaluateSchedulerHealth({ last_ok_at: ago(60_000), last_error: "old", last_error_at: ago(10 * 60_000) }, now)).toMatchObject({ stale: false, lastError: null });
  });
});

describe("item 7: upload hardening (pure checks)", () => {
  const bytes = (...b: number[]) => Uint8Array.from(b);
  it("JPEG needs FF D8 FF", () => {
    expect(checkMagicBytes("jpg", bytes(0xff, 0xd8, 0xff, 0xe0))).toBeNull();
    expect(checkMagicBytes("jpg", bytes(0x89, 0x50, 0x4e, 0x47))).toMatch(/JPEG/); // PNG
    expect(checkMagicBytes("jpg", bytes(0xff, 0xd8))).toMatch(/JPEG/);
    expect(checkMagicBytes("jpg", bytes())).toMatch(/JPEG/);
  });
  it("MP4 and MOV need an ftyp box at offset 4", () => {
    const ftyp = bytes(0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d);
    expect(checkMagicBytes("mp4", ftyp)).toBeNull();
    expect(checkMagicBytes("mov", ftyp)).toBeNull();
    expect(checkMagicBytes("mp4", bytes(0, 0, 0, 0x20, 0x6d, 0x6f, 0x6f, 0x76, 0, 0, 0, 0))).toMatch(/MP4/); // moov first: not accepted
    expect(checkMagicBytes("mov", bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0))).toMatch(/MP4 or MOV/);
    expect(checkMagicBytes("mp4", bytes(0, 0, 0, 0x20, 0x66, 0x74, 0x79))).toMatch(/MP4/); // too short
  });
  it("quota: 2 GiB total per user", () => {
    expect(USER_STORAGE_QUOTA_BYTES).toBe(2 * 1024 ** 3);
    expect(checkStorageQuota(0, 50 * 1024 ** 2)).toBeNull();
    expect(checkStorageQuota(USER_STORAGE_QUOTA_BYTES - 10, 10)).toBeNull(); // exactly at the cap is fine
    expect(checkStorageQuota(USER_STORAGE_QUOTA_BYTES - 10, 11)).toMatch(/Storage limit/);
    expect(checkStorageQuota(USER_STORAGE_QUOTA_BYTES, 0)).toBeNull();
    expect(checkStorageQuota(USER_STORAGE_QUOTA_BYTES + 1, 0)).toMatch(/Storage limit/);
  });
});

describe("item 6: retired credential bookkeeping", () => {
  it("round trips id@timestamp and treats bare legacy ids as long retired", () => {
    expect(parseRetired(formatRetired("abc123", 1700000000000))).toEqual({ id: "abc123", retiredAt: 1700000000000 });
    expect(parseRetired("legacyId")).toEqual({ id: "legacyId", retiredAt: 0 });
    expect(parseRetired("weird@notanumber")).toEqual({ id: "weird@notanumber", retiredAt: 0 });
  });
});

describe("item 9: authenticateCallback throws on a DB error", () => {
  it("rejects (so the route answers 5xx) instead of returning null (401)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: "08006", message: "connection failure" } }) }) }) }) }) }));
    vi.doMock("@/lib/security/crypto", () => ({ sha256Hex: (v: string) => v }));
    const { authenticateCallback } = await import("@/services/publishing/internal-auth");
    await expect(authenticateCallback(new Request("http://x", { headers: { authorization: `Bearer ${randomBytes(8).toString("hex")}` } }))).rejects.toThrow(/look up callback secret failed/);
    // no/invalid bearer is still a plain null without touching the DB
    expect(await authenticateCallback(new Request("http://x"))).toBeNull();
    vi.doUnmock("@/lib/supabase/admin");
    vi.doUnmock("@/lib/security/crypto");
  });
});
