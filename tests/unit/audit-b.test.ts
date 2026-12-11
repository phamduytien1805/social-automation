import { beforeEach, describe, expect, it, vi } from "vitest";
import { isInEnvAllowlist, maskEmail, normalizeEmail, parseAllowedEmails } from "@/lib/auth/allowlist";
import { evaluateAlerts, type AlertInput } from "@/lib/alerts";
import { parseServerEnv } from "@/lib/env";
import { buildDigest } from "@/services/notifications/digest";
import { resetNoSmtpWarning, sendPendingNotifications, type MailMessage } from "@/services/notifications/send";

describe("allowlist (pure)", () => {
  it("normalises and parses a comma/space/semicolon list", () => {
    expect(normalizeEmail("  Owner@Example.COM ")).toBe("owner@example.com");
    expect(normalizeEmail("nope")).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
    expect([...parseAllowedEmails(" A@x.io, b@y.io;C@Z.io\n d@e.io ,,")]).toEqual(["a@x.io", "b@y.io", "c@z.io", "d@e.io"]);
    expect(parseAllowedEmails(undefined).size).toBe(0);
  });
  it("matches case-insensitively and fails closed on empty/missing input", () => {
    expect(isInEnvAllowlist("OWNER@example.com", "owner@example.com")).toBe(true);
    expect(isInEnvAllowlist("other@example.com", "owner@example.com")).toBe(false);
    expect(isInEnvAllowlist("owner@example.com", "")).toBe(false);
    expect(isInEnvAllowlist(null, "owner@example.com")).toBe(false);
    expect(isInEnvAllowlist("owner@example.com.evil.io", "owner@example.com")).toBe(false);
  });
  it("masks emails for logs", () => {
    expect(maskEmail("alice@example.com")).toBe("al***@example.com");
    expect(maskEmail(undefined)).toBe("(none)");
  });
});

describe("env: SMTP and allowlist", () => {
  const base = { SUPABASE_SERVICE_ROLE_KEY: "x", TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"), APP_BASE_URL: "http://localhost:3001" };
  it("are optional, empty strings count as unset, port is numeric", () => {
    const e = parseServerEnv({ ...base, SMTP_HOST: "", SMTP_PORT: "", ALLOWED_EMAILS: "" });
    expect(e.SMTP_HOST).toBeUndefined();
    expect(e.SMTP_PORT).toBeUndefined();
    expect(e.ALLOWED_EMAILS).toBeUndefined();
    expect(parseServerEnv({ ...base, SMTP_PORT: "465" }).SMTP_PORT).toBe(465);
  });
});

describe("evaluateAlerts", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const ago = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  const input = (o: Partial<AlertInput> = {}): AlertInput => ({ now, ackAt: null, problemTargets: [], reconnectAccounts: [], threadsTokens: [], scheduler: { stale: false, lastOkAt: ago(0.01) }, ...o });

  it("no alerts when everything is fine", () => {
    expect(evaluateAlerts(input()).items).toEqual([]);
  });
  it("counts failed/unknown targets from the last 7 days only", () => {
    const r = evaluateAlerts(input({ problemTargets: [ago(1), ago(24 * 6), ago(24 * 8)] }));
    expect(r.items[0]).toMatchObject({ key: "failed_targets", count: 2, href: "/dashboard/posts" });
    expect(r.postsBadge).toBe(2);
  });
  it("Dismiss hides what existed before the acknowledgement but not newer problems", () => {
    const r = evaluateAlerts(input({ ackAt: ago(2), problemTargets: [ago(3), ago(1)], reconnectAccounts: [{ id: "a", name: "A", platform: "threads", updatedAt: ago(5) }] }));
    expect(r.postsBadge).toBe(1);
    expect(r.items.find((i) => i.key === "reconnect")).toBeUndefined();
  });
  it("flags reconnect accounts and Threads tokens expiring within 7 days", () => {
    const soon = new Date(now.getTime() + 3 * 86400_000).toISOString();
    const later = new Date(now.getTime() + 20 * 86400_000).toISOString();
    const r = evaluateAlerts(input({ reconnectAccounts: [{ id: "a", name: "A", platform: "facebook", updatedAt: ago(1) }], threadsTokens: [{ id: "t1", name: "T", expiresAt: soon }, { id: "t2", name: "T2", expiresAt: later }] }));
    expect(r.items.map((i) => [i.key, i.count])).toEqual([["reconnect", 1], ["token_expiring", 1]]);
    expect(r.accountsBadge).toBe(2);
    // acknowledged after the token entered its 7 day window: hidden
    expect(evaluateAlerts(input({ ackAt: ago(1), threadsTokens: [{ id: "t1", name: "T", expiresAt: soon }] })).items).toEqual([]);
  });
  it("scheduler stale shows, links to Activity, and is hidden by a later dismissal", () => {
    const stale = { stale: true, lastOkAt: ago(1) };
    expect(evaluateAlerts(input({ scheduler: stale })).items[0]).toMatchObject({ key: "scheduler_stale", href: "/dashboard/activity" });
    expect(evaluateAlerts(input({ scheduler: stale, ackAt: ago(0.5) })).items).toEqual([]);
    expect(evaluateAlerts(input({ scheduler: { stale: true, lastOkAt: null }, ackAt: ago(1) })).items).toEqual([]);
    expect(evaluateAlerts(input({ scheduler: { stale: true, lastOkAt: null }, ackAt: ago(10) })).items).toHaveLength(1);
  });
});

describe("buildDigest", () => {
  it("summarises events, escapes HTML, links to posts and never leaks token-looking strings", () => {
    const d = buildDigest(
      [
        { id: "1", kind: "target_failed", created_at: "", payload: { platform: "threads", account: "<b>Shop</b>", caption: "Hello", error: "Bearer abcdef123456789 rejected; access_token=SECRETVALUE", post_id: "11111111-1111-1111-1111-111111111111" } },
        { id: "2", kind: "account_needs_reconnect", created_at: "", payload: { platform: "facebook", account: "Page", message: "Reconnect" } },
      ],
      "https://app.example.test/",
    );
    expect(d.subject).toBe("Social publisher: 2 items need attention");
    expect(d.text).toContain("https://app.example.test/dashboard/posts/11111111-1111-1111-1111-111111111111");
    expect(d.text).toContain("https://app.example.test/dashboard/social-accounts");
    expect(d.html).toContain("&lt;b&gt;Shop&lt;/b&gt;");
    expect(d.html).not.toContain("<b>Shop");
    expect(d.text + d.html).not.toMatch(/abcdef123456789|SECRETVALUE/);
  });
  it("uses the singular subject for one item", () => {
    expect(buildDigest([{ id: "1", kind: "target_unknown", created_at: "", payload: {} }], "https://x.test").subject).toBe("Social publisher: 1 item needs attention");
  });
});

describe("sendPendingNotifications (mocked transport and db)", () => {
  const row = (id: string, user_id: string) => ({ id, user_id, kind: "target_failed", payload: { platform: "facebook", account: "P", error: "boom" }, created_at: "2026-12-11T00:00:00Z", attempts: 0 });
  function fakeDb(rows: ReturnType<typeof row>[]) {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const db = { rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return fn === "claim_notification_batches" ? { data: rows, error: null } : { data: null, error: null }; }) };
    return { db: db as never, calls };
  }
  beforeEach(() => resetNoSmtpWarning());

  it("without a transport nothing is claimed or sent (silent skip)", async () => {
    const { db, calls } = fakeDb([row("1", "u1")]);
    expect(await sendPendingNotifications({ db, transport: null, appBaseUrl: "https://x.test", recipientOf: async () => "a@b.c" })).toMatchObject({ skipped: true, sent: 0 });
    expect(calls).toEqual([]);
  });
  it("sends one digest per user and marks every row sent", async () => {
    const { db, calls } = fakeDb([row("1", "u1"), row("2", "u1"), row("3", "u2")]);
    const sent: MailMessage[] = [];
    const r = await sendPendingNotifications({ db, transport: { send: async (m) => void sent.push(m) }, appBaseUrl: "https://x.test", recipientOf: async (u) => `${u}@example.test` });
    expect(r).toMatchObject({ users: 2, sent: 2, failed: 0 });
    expect(sent.map((m) => m.to).sort()).toEqual(["u1@example.test", "u2@example.test"]);
    expect(sent.find((m) => m.to.startsWith("u1"))!.subject).toContain("2 items");
    const fin = calls.filter((c) => c.fn === "finish_notifications");
    expect(fin.map((c) => [c.args.p_ids, c.args.p_ok])).toEqual([[["1", "2"], true], [["3"], true]]);
  });
  it("a transport failure records the failure (backoff happens in SQL) and does not stop other users", async () => {
    const { db, calls } = fakeDb([row("1", "u1"), row("2", "u2")]);
    let n = 0;
    const r = await sendPendingNotifications({ db, transport: { send: async () => { if (n++ === 0) throw new Error("SMTP down password=hunter2"); } }, appBaseUrl: "https://x.test", recipientOf: async () => "a@b.c" });
    expect(r).toMatchObject({ sent: 1, failed: 1 });
    const failed = calls.find((c) => c.fn === "finish_notifications" && c.args.p_ok === false)!;
    expect(failed.args.p_ids).toEqual(["1"]);
    expect(String(failed.args.p_error)).not.toContain("hunter2");
  });
  it("a user without an email address is a failure, not a crash", async () => {
    const { db } = fakeDb([row("1", "u1")]);
    const r = await sendPendingNotifications({ db, transport: { send: async () => {} }, appBaseUrl: "https://x.test", recipientOf: async () => null });
    expect(r.failed).toBe(1);
  });
});
