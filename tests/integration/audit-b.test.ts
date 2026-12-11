import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, ANON_KEY, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, type TestUser } from "../rls/helpers";
import { startFakeN8n, type FakeN8n } from "../helpers/fake-n8n";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED: local Supabase is not reachable (start it, then `pnpm test:integration`).\n");

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "http://127.0.0.1:3001",
});

const HOUR = 3_600_000;
const MIN = 60_000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0xff, 0xd9]);

describe.skipIf(!up)("Audit fixes B integration (local Supabase)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let fake: FakeN8n;
  let n8nClientMod: typeof import("@/services/n8n/n8n-client");
  let del: typeof import("@/services/account/delete-account");
  let cycle: typeof import("@/services/publishing/dispatch-due");
  let send: typeof import("@/services/notifications/send");
  const extraUsers: string[] = [];

  async function account(u: TestUser, platform: "facebook" | "instagram" | "threads" = "facebook", status = "active") {
    const r = await svc.from("social_accounts").insert({ user_id: u.id, platform, platform_account_id: `t-${randomUUID()}`, display_name: `${platform} acct`, status }).select("id").single();
    expect(r.error).toBeNull();
    return r.data!.id;
  }
  /** A scheduled post with one pending target whose due_at is `dueAgoMs` in the past. */
  async function dueTarget(u: TestUser, accountId: string, dueAgoMs: number) {
    const p = await svc.from("posts").insert({ user_id: u.id, caption: "scheduled", status: "scheduled", scheduled_at: iso(-dueAgoMs) }).select("id").single();
    expect(p.error).toBeNull();
    const t = await svc.from("post_targets").insert({ post_id: p.data!.id, user_id: u.id, social_account_id: accountId, platform: "facebook", status: "pending", due_at: iso(-dueAgoMs) }).select("id").single();
    expect(t.error).toBeNull();
    return { postId: p.data!.id, targetId: t.data!.id };
  }
  const target = async (id: string) => (await svc.from("post_targets").select("status, last_error, dispatch_id").eq("id", id).single()).data!;
  const outbox = async (userId: string) => (await svc.from("notification_outbox").select("*").eq("user_id", userId).order("created_at")).data ?? [];

  beforeAll(async () => {
    fake = await startFakeN8n();
    n8nClientMod = await import("@/services/n8n/n8n-client");
    del = await import("@/services/account/delete-account");
    cycle = await import("@/services/publishing/dispatch-due");
    send = await import("@/services/notifications/send");
    A = await createTestUser("audb-a");
    B = await createTestUser("audb-b");
  });
  afterAll(async () => {
    for (const id of [A?.id, B?.id, ...extraUsers]) if (id) await deleteTestUser(id);
    await svc.from("allowed_emails").delete().like("email", "audb-%");
    await fake?.close();
  });

  describe("sign-up allowlist", () => {
    it("allowed_emails and notification_outbox are invisible and unwritable for users (RLS, no grants)", async () => {
      await svc.from("allowed_emails").upsert({ email: "audb-rls@example.test" });
      for (const table of ["allowed_emails", "notification_outbox"] as const) {
        const sel = await A.client.from(table).select("*");
        expect(sel.error !== null || (sel.data ?? []).length === 0).toBe(true);
      }
      expect((await A.client.from("allowed_emails").insert({ email: "audb-evil@example.test" })).error).not.toBeNull();
      for (const fn of ["is_email_allowed", "delete_user_data", "claim_notification_batches", "finish_notifications", "allowlist_signup"] as const) {
        const r = await A.client.rpc(fn as never, {} as never);
        expect(r.error).not.toBeNull();
      }
    });
    it("is_email_allowed is case-insensitive and service-role only", async () => {
      await svc.from("allowed_emails").upsert({ email: "audb-yes@example.test", note: "test" });
      expect((await svc.rpc("is_email_allowed", { p_email: "  AUDB-Yes@Example.test " })).data).toBe(true);
      expect((await svc.rpc("is_email_allowed", { p_email: "audb-no@example.test" })).data).toBe(false);
      expect((await svc.rpc("is_email_allowed", { p_email: "" })).data).toBe(false);
      expect((await A.client.rpc("is_email_allowed", { p_email: "audb-yes@example.test" })).error).not.toBeNull();
    });
    it("rows must be stored lower-case", async () => {
      expect((await svc.from("allowed_emails").insert({ email: "audb-UPPER@example.test" })).error?.code).toBe("23514");
    });
    it("the before_user_created Auth hook refuses unknown emails and admits listed ones (needs the local config hook)", async () => {
      const otp = (email: string) => fetch(`${URL_}/auth/v1/otp`, { method: "POST", headers: { apikey: ANON_KEY, "content-type": "application/json" }, body: JSON.stringify({ email, create_user: true }) });
      const denied = await otp(`audb-denied-${randomUUID()}@example.test`);
      expect(denied.status).toBe(403);
      expect(JSON.stringify(await denied.json())).toMatch(/not been invited/);
      const okEmail = `audb-${randomUUID()}@example.test`;
      await svc.from("allowed_emails").insert({ email: okEmail });
      const ok = await otp(okEmail);
      expect(ok.status).toBe(200);
      const users = await svc.auth.admin.listUsers({ perPage: 200 });
      const created = users.data.users.find((u) => u.email === okEmail);
      if (created) extraUsers.push(created.id);
    });
  });

  describe("missed-window cutoff (6 hours)", () => {
    it("5h59 past due is dispatched; 6h01 past due is failed with a clear message, an attempt row, a recomputed post and an outbox event", async () => {
      const acc = await account(A);
      const fresh = await dueTarget(A, acc, 5 * HOUR + 59 * MIN);
      const stale = await dueTarget(A, acc, 6 * HOUR + MIN);
      const r = await svc.rpc("claim_due_targets", { p_max_posts: 50 });
      expect(r.error).toBeNull();
      const mine = (r.data ?? []).filter((x) => x.user_id === A.id);
      expect(mine.find((x) => x.target_id === fresh.targetId)?.outcome).toBe("queued");
      expect(mine.find((x) => x.target_id === stale.targetId)?.outcome).toBe("missed");

      expect((await target(fresh.targetId)).status).toBe("queued");
      const s = await target(stale.targetId);
      expect(s.status).toBe("failed");
      expect(s.last_error).toBe("Missed its scheduled time by more than 6 hours (scheduler was unavailable). Retry to publish now.");
      expect((await svc.from("posts").select("status").eq("id", stale.postId).single()).data!.status).toBe("failed");
      const attempts = (await svc.from("publish_attempts").select("outcome, error").eq("target_id", stale.targetId)).data!;
      expect(attempts).toEqual([{ outcome: "failed", error: expect.stringContaining("Missed its scheduled time") }]);
      const ev = (await outbox(A.id)).filter((o) => o.payload && (o.payload as { target_id?: string }).target_id === stale.targetId);
      expect(ev).toHaveLength(1);
      expect(ev[0].kind).toBe("target_failed");
    });

    it("the dispatcher cycle reports `missed`, never dispatches the missed target, and Retry publishes it immediately", async () => {
      const acc = await account(A);
      const stale = await dueTarget(A, acc, 7 * HOUR);
      const dispatched: string[] = [];
      const summary = await cycle.runDispatchCycle(async (userId) => {
        dispatched.push(userId);
        return { ok: true } as never;
      });
      expect(summary.missed).toBeGreaterThanOrEqual(1);
      expect((await target(stale.targetId)).status).toBe("failed");

      const retry = await svc.rpc("retry_targets", { p_user_id: A.id, p_post_id: stale.postId, p_target_ids: null as never, p_include_unknown: false, p_dispatch_id: randomUUID() });
      expect(retry.error).toBeNull();
      expect(retry.data).toEqual([{ target_id: stale.targetId }]);
      const t = await target(stale.targetId);
      expect(t.status).toBe("queued");
      expect(t.last_error).toBeNull();
    });
  });

  describe("notification outbox", () => {
    it("failing a target or flagging an account records exactly one event each (triggers), no repeat for the same status", async () => {
      const C = await createTestUser("audb-c");
      extraUsers.push(C.id);
      const acc = await account(C, "threads");
      const { targetId } = await dueTarget(C, acc, MIN);
      await svc.from("post_targets").update({ status: "failed", last_error: "Graph said no" }).eq("id", targetId);
      await svc.from("post_targets").update({ last_error: "Graph said no again" }).eq("id", targetId); // status unchanged
      await svc.from("social_accounts").update({ status: "needs_reconnect", metadata: { status_message: "Threads refused to refresh the token" } }).eq("id", acc);
      const rows = await outbox(C.id);
      expect(rows.map((r) => r.kind)).toEqual(["target_failed", "account_needs_reconnect"]);
      expect(JSON.stringify(rows)).not.toMatch(/token_enc|access_token/);
      expect(rows[1].payload).toMatchObject({ platform: "threads", message: "Threads refused to refresh the token" });
    });

    it("sends ONE digest per user per 15 minutes, with a mocked transport; later events wait for the window", async () => {
      const D = await createTestUser("audb-d");
      extraUsers.push(D.id);
      const acc = await account(D);
      const t1 = await dueTarget(D, acc, MIN);
      const t2 = await dueTarget(D, acc, MIN);
      await svc.from("post_targets").update({ status: "failed", last_error: "e1" }).eq("id", t1.targetId);
      await svc.from("post_targets").update({ status: "unknown", last_error: "e2" }).eq("id", t2.targetId);

      const mails: { to: string; subject: string; text: string }[] = [];
      const deps = { db: svc, transport: { send: async (m: { to: string; subject: string; text: string }) => void mails.push(m) }, appBaseUrl: "https://app.example.test", recipientOf: async (id: string) => (id === D.id ? D.email : null) };
      const r1 = await send.sendPendingNotifications(deps as never);
      expect(r1.sent).toBeGreaterThanOrEqual(1);
      const mine = mails.filter((m) => m.to === D.email);
      expect(mine).toHaveLength(1);
      expect(mine[0].subject).toContain("2 items");
      expect((await outbox(D.id)).every((o) => o.status === "sent" && o.sent_at)).toBe(true);

      // A new event right after is held back by the 15 minute window...
      const t3 = await dueTarget(D, acc, MIN);
      await svc.from("post_targets").update({ status: "failed", last_error: "e3" }).eq("id", t3.targetId);
      await send.sendPendingNotifications(deps as never);
      expect(mails.filter((m) => m.to === D.email)).toHaveLength(1);
      expect((await outbox(D.id)).filter((o) => o.status === "pending")).toHaveLength(1);

      // ...and goes out once the last digest is older than 15 minutes.
      await svc.from("notification_outbox").update({ sent_at: iso(-16 * MIN) }).eq("user_id", D.id).eq("status", "sent");
      await send.sendPendingNotifications(deps as never);
      expect(mails.filter((m) => m.to === D.email)).toHaveLength(2);
    });

    it("SMTP failure backs off exponentially, keeps the event pending and a later success marks it sent", async () => {
      const E = await createTestUser("audb-e");
      extraUsers.push(E.id);
      const acc = await account(E);
      const t = await dueTarget(E, acc, MIN);
      await svc.from("post_targets").update({ status: "failed", last_error: "x" }).eq("id", t.targetId);
      const failing = { db: svc, transport: { send: async () => { throw new Error("connect ECONNREFUSED"); } }, appBaseUrl: "https://app.example.test", recipientOf: async () => E.email };
      const r = await send.sendPendingNotifications(failing as never);
      expect(r.failed).toBeGreaterThanOrEqual(1);
      let row = (await outbox(E.id))[0];
      expect(row).toMatchObject({ status: "pending", attempts: 1 });
      expect(row.last_error).toContain("ECONNREFUSED");
      expect(Date.parse(row.next_attempt_at)).toBeGreaterThan(Date.now() + 30_000); // backoff: not retried right away

      const ok: string[] = [];
      const good = { ...failing, transport: { send: async (m: { to: string }) => void ok.push(m.to) } };
      await send.sendPendingNotifications(good as never);
      expect(ok).not.toContain(E.email); // still backing off

      await svc.from("notification_outbox").update({ next_attempt_at: iso(-MIN) }).eq("id", row.id);
      await send.sendPendingNotifications(good as never);
      expect(ok).toContain(E.email);
      row = (await outbox(E.id))[0];
      expect(row.status).toBe("sent");
    });

    it("users who turned email alerts off never get mail (events dropped); stale events are dropped", async () => {
      const F = await createTestUser("audb-f");
      extraUsers.push(F.id);
      // the user toggles it through RLS, like Settings does
      expect((await F.client.from("profiles").update({ email_alerts: false }).eq("id", F.id)).error).toBeNull();
      const acc = await account(F);
      const t = await dueTarget(F, acc, MIN);
      await svc.from("post_targets").update({ status: "failed", last_error: "x" }).eq("id", t.targetId);
      const mails: string[] = [];
      await send.sendPendingNotifications({ db: svc, transport: { send: async (m: { to: string }) => void mails.push(m.to) }, appBaseUrl: "https://x.test", recipientOf: async (id: string) => (id === F.id ? F.email : null) } as never);
      expect(mails).not.toContain(F.email);
      expect((await outbox(F.id))[0]).toMatchObject({ status: "dropped", last_error: "email alerts disabled" });

      await svc.from("notification_outbox").update({ status: "pending", created_at: iso(-25 * HOUR) }).eq("user_id", F.id);
      await F.client.from("profiles").update({ email_alerts: true }).eq("id", F.id);
      await send.sendPendingNotifications({ db: svc, transport: { send: async (m: { to: string }) => void mails.push(m.to) }, appBaseUrl: "https://x.test", recipientOf: async (id: string) => (id === F.id ? F.email : null) } as never);
      expect(mails).not.toContain(F.email);
      expect((await outbox(F.id))[0].status).toBe("dropped");
    });

    it("a user can acknowledge alerts for themself only (column grant + RLS)", async () => {
      const stamp = new Date().toISOString();
      expect((await A.client.from("profiles").update({ alerts_ack_at: stamp }).eq("id", A.id)).error).toBeNull();
      expect((await svc.from("profiles").select("alerts_ack_at").eq("id", A.id).single()).data!.alerts_ack_at).not.toBeNull();
      const other = await A.client.from("profiles").update({ alerts_ack_at: stamp }).eq("id", B.id).select();
      expect(other.data ?? []).toHaveLength(0);
      expect((await A.client.from("profiles").update({ email: "evil@example.test" }).eq("id", A.id)).error).not.toBeNull(); // not a granted column
    });
  });

  describe("delete my account", () => {
    async function provision(u: TestUser) {
      const client = n8nClientMod.createN8nClient({ baseUrl: fake.url, apiKey: "k" });
      const wf = await client.createWorkflow({ name: `wf-${u.id}`, nodes: [], connections: {}, settings: {} });
      const cred = await client.createHeaderAuthCredential(`cred-${u.id}`, "Authorization", "Bearer x");
      const retired = await client.createHeaderAuthCredential(`old-${u.id}`, "Authorization", "Bearer y");
      const acc = await account(u);
      await svc.from("n8n_workflows").insert({ user_id: u.id, n8n_workflow_id: wf.id, webhook_path: `p-${randomUUID()}`, retired_credential_ids: [`${retired.id}@${Date.now()}`] });
      await svc.from("n8n_credentials").insert({ user_id: u.id, kind: "social", social_account_id: acc, n8n_credential_id: cred.id });
      const { postId, targetId } = await dueTarget(u, acc, MIN);
      await svc.from("publish_attempts").insert({ target_id: targetId, user_id: u.id, outcome: "failed", error: "x" });
      await svc.from("post_targets").update({ status: "failed" }).eq("id", targetId); // creates an outbox row too
      const path = `${u.id}/${randomUUID()}.jpg`;
      expect((await svc.storage.from("post-media").upload(path, new Blob([JPEG as BlobPart], { type: "image/jpeg" }), { contentType: "image/jpeg" })).error).toBeNull();
      await svc.from("post_media").insert({ post_id: postId, user_id: u.id, storage_path: path, mime_type: "image/jpeg" });
      return { workflowId: wf.id, credentialIds: [cred.id, retired.id], path, postId, acc };
    }
    const counts = async (userId: string) => {
      const tables = ["posts", "post_targets", "post_media", "social_accounts", "n8n_workflows", "n8n_credentials", "publish_attempts", "notification_outbox", "profiles"] as const;
      const out: Record<string, number> = {};
      for (const t of tables) out[t] = (await svc.from(t).select("*", { count: "exact", head: true }).eq((t === "profiles" ? "id" : "user_id") as never, userId)).count ?? 0;
      return out;
    };

    it("removes only the caller's n8n workflow/credentials, media, rows and login; a second user is untouched; re-running is a no-op success", async () => {
      const U1 = await createTestUser("audb-del1");
      const U2 = await createTestUser("audb-del2");
      extraUsers.push(U2.id);
      const p1 = await provision(U1);
      const p2 = await provision(U2);
      const before2 = await counts(U2.id);
      expect(before2.posts).toBe(1);

      const deps = { db: svc, n8n: n8nClientMod.createN8nClient({ baseUrl: fake.url, apiKey: "k" }) };
      const r = await del.deleteAccountWith(deps, U1.id);
      expect(r).toMatchObject({ ok: true, removed: { workflows: 1, credentials: 2, objects: 1 } });

      // user 1 is completely gone
      expect(Object.values(await counts(U1.id)).every((n) => n === 0)).toBe(true);
      expect((await svc.auth.admin.getUserById(U1.id)).data.user).toBeNull();
      expect((await svc.storage.from("post-media").list(U1.id)).data ?? []).toHaveLength(0);
      expect(fake.workflows.has(p1.workflowId)).toBe(false);
      expect(p1.credentialIds.some((id) => fake.credentials.has(id))).toBe(false);
      expect(fake.log).toContain(`POST /api/v1/workflows/${p1.workflowId}/deactivate`);

      // user 2 is untouched (DB, storage, n8n)
      expect(await counts(U2.id)).toEqual(before2);
      expect((await svc.auth.admin.getUserById(U2.id)).data.user).not.toBeNull();
      expect(fake.workflows.has(p2.workflowId)).toBe(true);
      expect(p2.credentialIds.every((id) => fake.credentials.has(id))).toBe(true);
      expect((await svc.storage.from("post-media").list(U2.id)).data).toHaveLength(1);

      // idempotent re-run
      expect(await del.deleteAccountWith(deps, U1.id)).toMatchObject({ ok: true, removed: { workflows: 0, credentials: 0, objects: 0 } });
    });

    it("an n8n failure aborts BEFORE any data is deleted, and a retry finishes the job", async () => {
      const U = await createTestUser("audb-del3");
      extraUsers.push(U.id);
      const p = await provision(U);
      const deps = { db: svc, n8n: n8nClientMod.createN8nClient({ baseUrl: fake.url, apiKey: "k" }) };
      fake.failNext.set(`DELETE /api/v1/workflows/${p.workflowId}`, 500);
      const bad = await del.deleteAccountWith(deps, U.id);
      expect(bad.ok).toBe(false);
      expect((await counts(U.id)).posts).toBe(1);
      expect((await svc.auth.admin.getUserById(U.id)).data.user).not.toBeNull();
      expect((await svc.storage.from("post-media").list(U.id)).data).toHaveLength(1);

      const good = await del.deleteAccountWith(deps, U.id);
      expect(good.ok).toBe(true);
      expect(fake.workflows.has(p.workflowId)).toBe(false);
      expect((await svc.auth.admin.getUserById(U.id)).data.user).toBeNull();
    });

    it("refuses to proceed (nothing deleted) when the user has n8n resources but n8n is not configured", async () => {
      const U = await createTestUser("audb-del4");
      extraUsers.push(U.id);
      await provision(U);
      const r = await del.deleteAccountWith({ db: svc, n8n: null }, U.id);
      expect(r).toMatchObject({ ok: false });
      expect((await counts(U.id)).posts).toBe(1);
    });

    it("a user with no n8n resources can be deleted without n8n configured", async () => {
      const U = await createTestUser("audb-del5");
      const r = await del.deleteAccountWith({ db: svc, n8n: null }, U.id);
      expect(r.ok).toBe(true);
      expect((await svc.auth.admin.getUserById(U.id)).data.user).toBeNull();
    });
  });
});
