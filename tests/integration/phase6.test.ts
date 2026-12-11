import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEMPLATE_VERSION } from "@/services/n8n/template";
import { admin, ANON_KEY, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, type TestUser } from "../rls/helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED: local Supabase is not reachable.\n");

const CRON = `cron-${randomBytes(8).toString("hex")}`;
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "http://127.0.0.1:3001",
  N8N_BASE_URL: "https://n8n.fake.test",
  N8N_API_KEY: "fake-key",
  CRON_SECRET: CRON,
  INTERNAL_API_SECRET: `internal-${randomBytes(8).toString("hex")}`,
});

const MIN = 60_000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

describe.skipIf(!up)("Phase 6 integration (scheduling, dispatcher, trigger)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let drafts: typeof import("@/services/publishing/drafts");
  let sched: typeof import("@/services/publishing/schedule");
  let cycle: typeof import("@/services/publishing/dispatch-due");
  let dispatchSvc: typeof import("@/services/publishing/dispatch");
  let route: typeof import("@/app/api/internal/dispatch/route");
  const acc: Record<string, string> = {};
  const hooks: { url: string; body: string }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    hooks.push({ url, body: init.body as string });
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  const realDispatch = (u: string, d: string) => dispatchSvc.dispatchToN8n(u, d, fakeFetch);

  async function account(u: TestUser, platform: "facebook" | "instagram" | "threads", tag: string, status = "active") {
    const r = await svc.from("social_accounts").insert({ user_id: u.id, platform, platform_account_id: `${tag}-${randomUUID()}`, display_name: `${platform} ${tag}`, status }).select("id").single();
    expect(r.error).toBeNull();
    return r.data!.id;
  }
  const post = async (id: string) => (await svc.from("posts").select("status, version, scheduled_at, caption").eq("id", id).single()).data!;
  const targets = async (id: string) => (await svc.from("post_targets").select("id, status, due_at, dispatch_id, last_error, social_account_id").eq("post_id", id)).data!;

  /** A scheduled post (one pending target per account) via the real service path. */
  async function scheduled(u: TestUser, accounts: string[], inMs = 60 * MIN, caption = "scheduled caption") {
    const d = await drafts.createDraft(u.id, { caption, accountIds: accounts, mediaId: null });
    expect(d.ok).toBe(true);
    const { postId, version } = d as { postId: string; version: number };
    const r = await sched.schedulePost(u.id, postId, iso(inMs), { expectedVersion: version, timezone: "Asia/Ho_Chi_Minh" });
    expect(r).toMatchObject({ ok: true });
    return postId;
  }
  /** Make a scheduled post due now without waiting (the 2-minute minimum applies to users, not to the clock). */
  const makeDue = async (postId: string) => {
    await svc.from("post_targets").update({ due_at: iso(-MIN) }).eq("post_id", postId).eq("status", "pending");
    await svc.from("posts").update({ scheduled_at: iso(-MIN) }).eq("id", postId);
  };

  beforeAll(async () => {
    drafts = await import("@/services/publishing/drafts");
    sched = await import("@/services/publishing/schedule");
    cycle = await import("@/services/publishing/dispatch-due");
    dispatchSvc = await import("@/services/publishing/dispatch");
    route = await import("@/app/api/internal/dispatch/route");
    const crypto = await import("@/lib/security/crypto");
    A = await createTestUser("p6ia");
    B = await createTestUser("p6ib");
    for (const u of [A, B]) {
      await svc.from("n8n_workflows").insert({ user_id: u.id, n8n_workflow_id: "wf", webhook_path: `p-${randomUUID()}`, template_version: TEMPLATE_VERSION });
      await svc.from("n8n_workflow_secrets").insert({
        user_id: u.id,
        webhook_secret_enc: crypto.encryptSecret("whsecret", `webhook-secret:${u.id}`),
        callback_secret_hash: crypto.sha256Hex(`cb-${u.id}`),
        callback_secret_enc: crypto.encryptSecret(`cb-${u.id}`, `callback-secret:${u.id}`),
      });
    }
    acc.fb = await account(A, "facebook", "fb");
    acc.fb2 = await account(A, "facebook", "fb2");
    acc.th = await account(A, "threads", "th");
    acc.ig = await account(A, "instagram", "ig");
    acc.bfb = await account(B, "facebook", "bfb");
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  // ---- route auth (runs first: nothing is due yet) ----
  it("POST /api/internal/dispatch requires the Bearer secret (CRON_SECRET or INTERNAL_API_SECRET), timing-safe", async () => {
    const call = (auth?: string) => route.POST(new Request("http://x/api/internal/dispatch", { method: "POST", headers: auth ? { authorization: auth } : {} }));
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect((await call(`Bearer ${CRON}x`)).status).toBe(401);
    expect((await call(`Basic ${CRON}`)).status).toBe(401);
    const ok = await call(`Bearer ${CRON}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, claimed: expect.any(Number), swept: expect.any(Number) });
    expect((await call(`Bearer ${process.env.INTERNAL_API_SECRET}`)).status).toBe(200);
    expect("GET" in route).toBe(false);
  });

  // ---- scheduling ----
  it("scheduling a draft: post scheduled, targets stay pending with due_at set; timezone and version recorded", async () => {
    const id = await scheduled(A, [acc.fb, acc.th], 90 * MIN);
    const p = await post(id);
    expect(p.status).toBe("scheduled");
    expect(p.version).toBe(2);
    expect(new Date(p.scheduled_at!).getTime()).toBeGreaterThan(Date.now() + 80 * MIN);
    const t = await targets(id);
    expect(t).toHaveLength(2);
    expect(t.every((x) => x.status === "pending" && x.due_at !== null && x.dispatch_id === null)).toBe(true);
    expect((await svc.from("posts").select("timezone").eq("id", id).single()).data!.timezone).toBe("Asia/Ho_Chi_Minh");
  });

  it("schedule enforces the time window and the same platform validation as Publish, changing nothing on failure", async () => {
    const d = (await drafts.createDraft(A.id, { caption: "x".repeat(600), accountIds: [acc.th], mediaId: null })) as { postId: string; version: number };
    for (const when of [iso(MIN), iso(-5 * MIN), iso(61 * 86_400_000)]) {
      expect(await sched.schedulePost(A.id, d.postId, when, { expectedVersion: d.version })).toMatchObject({ ok: false });
    }
    // valid time but the Threads limit (500) is exceeded
    const over = await sched.schedulePost(A.id, d.postId, iso(30 * MIN), { expectedVersion: d.version });
    expect(over).toMatchObject({ ok: false, error: expect.stringMatching(/500|Threads/) });
    expect(await post(d.postId)).toMatchObject({ status: "draft", version: d.version });
    // Instagram without an image
    const ig = (await drafts.createDraft(A.id, { caption: "x", accountIds: [acc.ig], mediaId: null })) as { postId: string; version: number };
    const r = await sched.schedulePost(A.id, ig.postId, iso(30 * MIN), { expectedVersion: ig.version });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/image/i) });
    expect((await post(ig.postId)).status).toBe("draft");
    expect((await targets(ig.postId)).every((x) => x.due_at === null)).toBe(true);
  });

  it("cannot schedule another user's post or an inactive-account post", async () => {
    const d = (await drafts.createDraft(A.id, { caption: "mine", accountIds: [acc.fb], mediaId: null })) as { postId: string; version: number };
    expect(await sched.schedulePost(B.id, d.postId, iso(30 * MIN), { expectedVersion: d.version })).toMatchObject({ ok: false });
    expect((await post(d.postId)).status).toBe("draft");
    await svc.from("social_accounts").update({ status: "needs_reconnect" }).eq("id", acc.fb);
    expect(await sched.schedulePost(A.id, d.postId, iso(30 * MIN), { expectedVersion: d.version })).toMatchObject({ ok: false, error: expect.stringMatching(/reconnected/) });
    await svc.from("social_accounts").update({ status: "active" }).eq("id", acc.fb);
  });

  it("editing a scheduled post: version lock, content + time + targets change atomically; Save as draft unschedules", async () => {
    const id = await scheduled(A, [acc.fb], 60 * MIN, "v1");
    const v = (await post(id)).version;
    const s1 = await drafts.saveDraft(A.id, id, v, { caption: "v2", accountIds: [acc.fb, acc.th], overrides: { threads: "short" }, mediaId: null }, { kind: "scheduled", dueAt: new Date(Date.now() + 120 * MIN), timezone: "Asia/Ho_Chi_Minh" });
    expect(s1).toMatchObject({ ok: true, version: v + 1 });
    const t = await targets(id);
    expect(t).toHaveLength(2);
    expect(t.every((x) => x.status === "pending" && x.due_at !== null)).toBe(true);
    expect(await post(id)).toMatchObject({ status: "scheduled", caption: "v2" });
    // stale version fails and changes nothing
    const stale = await drafts.saveDraft(A.id, id, v, { caption: "stale", accountIds: [acc.fb], mediaId: null }, { kind: "keep" });
    expect(stale).toMatchObject({ ok: false, conflict: true });
    expect((await post(id)).caption).toBe("v2");
    // keep mode leaves the schedule alone
    const before = (await post(id)).scheduled_at;
    expect(await drafts.saveDraft(A.id, id, v + 1, { caption: "v3", accountIds: [acc.fb, acc.th], mediaId: null }, { kind: "keep" })).toMatchObject({ ok: true });
    expect(await post(id)).toMatchObject({ status: "scheduled", scheduled_at: before, caption: "v3" });
    // draft mode unschedules
    expect(await drafts.saveDraft(A.id, id, v + 2, { caption: "v4", accountIds: [acc.fb], mediaId: null }, { kind: "draft" })).toMatchObject({ ok: true });
    expect(await post(id)).toMatchObject({ status: "draft", scheduled_at: null });
    expect((await targets(id)).every((x) => x.status === "pending" && x.due_at === null)).toBe(true);
  });

  it("reschedule, unschedule (back to draft), cancel and publish-now on a scheduled post", async () => {
    const id = await scheduled(A, [acc.fb]);
    let v = (await post(id)).version;
    expect(await sched.schedulePost(A.id, id, iso(200 * MIN), { expectedVersion: v })).toMatchObject({ ok: true });
    v++;
    expect(Math.abs(new Date((await post(id)).scheduled_at!).getTime() - (Date.now() + 200 * MIN))).toBeLessThan(10_000);
    expect(await sched.unschedulePost(A.id, id, v)).toMatchObject({ ok: true });
    expect(await post(id)).toMatchObject({ status: "draft", scheduled_at: null });
    expect((await targets(id))[0]).toMatchObject({ status: "pending", due_at: null });

    // schedule again, then cancel
    const id2 = await scheduled(A, [acc.fb]);
    expect(await sched.cancelScheduledPost(A.id, id2, (await post(id2)).version)).toMatchObject({ ok: true });
    expect((await post(id2)).status).toBe("cancelled");
    expect((await targets(id2))[0].status).toBe("cancelled");
    expect(await sched.cancelScheduledPost(A.id, id2)).toMatchObject({ ok: false, error: expect.stringMatching(/no longer scheduled/) });

    // publish now from scheduled: same path, dispatches once
    const id3 = await scheduled(A, [acc.fb]);
    const calls: string[] = [];
    const r = await drafts.publishDraft(A.id, id3, async (_u, d) => (calls.push(d), { ok: true }), { expectedVersion: (await post(id3)).version });
    expect(r).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    expect((await post(id3)).status).toBe("processing");
    expect((await targets(id3))[0]).toMatchObject({ status: "queued", dispatch_id: calls[0] });
  });

  it("version-guarded actions fail cleanly on a stale version", async () => {
    const id = await scheduled(A, [acc.fb]);
    const v = (await post(id)).version;
    expect(await sched.unschedulePost(A.id, id, v - 1)).toMatchObject({ ok: false, error: expect.stringMatching(/changed somewhere else/) });
    expect(await sched.cancelScheduledPost(A.id, id, v - 1)).toMatchObject({ ok: false });
    expect(await drafts.publishDraft(A.id, id, async () => ({ ok: true }), { expectedVersion: v - 1 })).toMatchObject({ ok: false });
    expect(await post(id)).toMatchObject({ status: "scheduled", version: v });
  });

  // ---- dispatcher ----
  it("claims only due scheduled targets; future, draft and other posts are untouched; dispatches once per user through the real n8n path", async () => {
    const due = await scheduled(A, [acc.fb, acc.th], 60 * MIN, "due post");
    const future = await scheduled(A, [acc.fb2], 120 * MIN, "future post");
    const draft = (await drafts.createDraft(A.id, { caption: "plain draft", accountIds: [acc.fb], mediaId: null })) as { postId: string };
    const dueB = await scheduled(B, [acc.bfb], 60 * MIN, "due B");
    await makeDue(due);
    await makeDue(dueB);
    hooks.length = 0;

    const r = await cycle.runDispatchCycle(realDispatch);
    expect(r).toMatchObject({ claimed: 3, skipped_inactive: 0, users: 2, dispatched: 2, dispatch_failed: 0 });

    const dt = await targets(due);
    expect(dt.every((x) => x.status === "queued" && x.dispatch_id)).toBe(true);
    expect(new Set(dt.map((x) => x.dispatch_id)).size).toBe(1); // one dispatch id per user
    expect((await post(due)).status).toBe("processing");
    expect((await targets(dueB))[0].status).toBe("queued");
    expect((await targets(dueB))[0].dispatch_id).not.toBe(dt[0].dispatch_id);
    // untouched
    expect((await targets(future))[0]).toMatchObject({ status: "pending", dispatch_id: null });
    expect((await post(future)).status).toBe("scheduled");
    expect((await targets(draft.postId))[0]).toMatchObject({ status: "pending", due_at: null, dispatch_id: null });
    // one webhook per user, body only { dispatch_id }
    const bodies = hooks.map((h) => JSON.parse(h.body) as { dispatch_id: string });
    expect(bodies.map((b) => b.dispatch_id).sort()).toEqual([dt[0].dispatch_id, (await targets(dueB))[0].dispatch_id].sort());
    expect(hooks.every((h) => /^https:\/\/n8n\.fake\.test\/webhook\/p-/.test(h.url))).toBe(true);

    // nothing left to claim: a second run is a no-op (idempotent)
    hooks.length = 0;
    expect(await cycle.runDispatchCycle(realDispatch)).toMatchObject({ claimed: 0, dispatched: 0 });
    expect(hooks).toHaveLength(0);
  });

  it("concurrent dispatcher calls claim and dispatch every target exactly once", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const id = await scheduled(A, [acc.fb, acc.th], 60 * MIN, `race ${i}`);
      await makeDue(id);
      ids.push(id);
    }
    const dispatched: string[] = [];
    const record = async (_u: string, d: string) => (dispatched.push(d), { ok: true as const });
    const runs = await Promise.all([1, 2, 3, 4].map(() => cycle.runDispatchCycle(record, { maxPosts: 5 })));
    const claimed = runs.reduce((n, r) => n + r.claimed, 0);
    expect(claimed).toBe(24);
    // the per-call bound leaves a remainder for the next call (4 calls x 5 posts >= 12 only if no one skipped)
    const rest = await cycle.runDispatchCycle(record, { maxPosts: 50 });
    const all = claimed + rest.claimed;
    expect(all).toBe(24);

    const rows = (await svc.from("post_targets").select("id, status, dispatch_id, post_id").in("post_id", ids)).data!;
    expect(rows).toHaveLength(24);
    expect(rows.every((x) => x.status === "queued" && x.dispatch_id)).toBe(true);
    // every dispatch id was handed to n8n exactly once, and a user's batch of one post never spans two dispatch ids
    expect(new Set(dispatched).size).toBe(dispatched.length);
    expect(new Set(rows.map((x) => x.dispatch_id))).toEqual(new Set(dispatched));
    for (const id of ids) expect(new Set(rows.filter((x) => x.post_id === id).map((x) => x.dispatch_id)).size).toBe(1);
  });

  it("two simultaneous claim_due_targets RPCs never return the same target", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      const id = await scheduled(A, [acc.fb], 60 * MIN, `rpc race ${i}`);
      await makeDue(id);
      ids.push(id);
    }
    const res = await Promise.all([svc.rpc("claim_due_targets", { p_max_posts: 50 }), svc.rpc("claim_due_targets", { p_max_posts: 50 })]);
    const got = res.flatMap((r) => (r.data ?? []).filter((x) => ids.includes(x.post_id)).map((x) => x.target_id));
    expect(new Set(got).size).toBe(got.length);
    expect(got.length).toBe(8);
  });

  it("a social account that is no longer active fails its target with a clear message; other targets still go out", async () => {
    const dead = await account(A, "facebook", "dead", "needs_reconnect");
    const id = await scheduled(A, [acc.fb, acc.th], 60 * MIN, "inactive test");
    // the account went bad after scheduling: swap one target onto it
    await svc.from("post_targets").update({ social_account_id: dead }).eq("post_id", id).eq("platform", "facebook");
    await makeDue(id);
    const calls: string[] = [];
    const r = await cycle.runDispatchCycle(async (_u, d) => (calls.push(d), { ok: true }));
    expect(r.skipped_inactive).toBeGreaterThanOrEqual(1);
    const t = await targets(id);
    const failed = t.find((x) => x.social_account_id === dead)!;
    expect(failed.status).toBe("failed");
    expect(failed.last_error).toMatch(/no longer connected/);
    expect(t.find((x) => x.social_account_id === acc.th)!.status).toBe("queued");
    expect((await post(id)).status).toBe("processing");
    expect((await svc.from("publish_attempts").select("outcome").eq("target_id", failed.id)).data).toEqual([{ outcome: "failed" }]);

    // all targets inactive -> post failed, nothing dispatched
    const only = await scheduled(A, [acc.fb2], 60 * MIN, "all dead");
    await svc.from("social_accounts").update({ status: "needs_reconnect" }).eq("id", acc.fb2);
    await makeDue(only);
    calls.length = 0;
    await cycle.runDispatchCycle(async (_u, d) => (calls.push(d), { ok: true }));
    expect((await post(only)).status).toBe("failed");
    expect(calls).toHaveLength(0); // nothing was dispatched for a post whose targets all failed
    expect((await targets(only))[0].status).toBe("failed");
    await svc.from("social_accounts").update({ status: "active" }).eq("id", acc.fb2);
  });

  it("a failed dispatch fails the queued targets (existing behaviour) and is counted", async () => {
    const id = await scheduled(A, [acc.th], 60 * MIN, "dispatch fails");
    await makeDue(id);
    const bad = (async () => new Response("no", { status: 502 })) as unknown as typeof fetch;
    const r = await cycle.runDispatchCycle((u, d) => dispatchSvc.dispatchToN8n(u, d, bad));
    expect(r.dispatch_failed).toBeGreaterThanOrEqual(1);
    expect((await targets(id))[0]).toMatchObject({ status: "failed", last_error: expect.stringMatching(/n8n webhook responded 502/) });
    expect((await post(id)).status).toBe("failed");
  });

  it("edit / reschedule / unschedule / cancel / publish-now after the dispatcher claimed the targets fail cleanly with no change", async () => {
    const id = await scheduled(A, [acc.fb, acc.th], 60 * MIN, "claimed");
    const v = (await post(id)).version;
    await makeDue(id);
    await cycle.runDispatchCycle(async () => ({ ok: true }));
    expect((await post(id)).status).toBe("processing");
    const snapshot = JSON.stringify([await post(id), (await targets(id)).map((t) => [t.status, t.dispatch_id])]);

    const results = [
      await drafts.saveDraft(A.id, id, v, { caption: "late edit", accountIds: [acc.fb], mediaId: null }, { kind: "draft" }),
      await sched.schedulePost(A.id, id, iso(30 * MIN), { expectedVersion: v }),
      await sched.unschedulePost(A.id, id, v),
      await sched.cancelScheduledPost(A.id, id, v),
      await drafts.publishDraft(A.id, id, async () => ({ ok: true }), { expectedVersion: v }),
    ];
    for (const r of results) expect(r).toMatchObject({ ok: false, error: expect.any(String) });
    expect(JSON.stringify([await post(id), (await targets(id)).map((t) => [t.status, t.dispatch_id])])).toBe(snapshot);
  });

  it("the RPC guard also holds while only part of a scheduled post left pending (locked)", async () => {
    const id = await scheduled(A, [acc.fb, acc.th], 60 * MIN, "partially claimed");
    const [first] = await targets(id);
    await svc.from("post_targets").update({ status: "failed" }).eq("id", first.id); // e.g. one target of a split claim already failed
    await svc.rpc("recompute_post_status", { p_post_id: id });
    expect((await post(id)).status).toBe("scheduled");
    const v = (await post(id)).version;
    expect((await svc.rpc("unschedule_post", { p_user_id: A.id, p_post_id: id, p_expected_version: v })).data![0].result).toBe("locked");
    expect((await svc.rpc("cancel_scheduled_post", { p_user_id: A.id, p_post_id: id, p_expected_version: v })).data![0].result).toBe("locked");
    expect((await post(id)).version).toBe(v);
  });

  it("the sweeper never touches future (or any) pending scheduled targets, even with a zero threshold", async () => {
    const id = await scheduled(A, [acc.fb], 60 * MIN, "sweep me not");
    const swept = await svc.rpc("sweep_stuck_targets", { p_user_id: null as unknown as string, p_older_than: "0 seconds" });
    expect((swept.data ?? []).map((x) => x.post_id)).not.toContain(id);
    expect((await targets(id))[0]).toMatchObject({ status: "pending" });
    expect((await post(id)).status).toBe("scheduled");
    // and the cycle's own sweep (default 15 min) leaves it alone too
    await cycle.runDispatchCycle(async () => ({ ok: true }));
    expect((await targets(id))[0].status).toBe("pending");
  });

  it("the sweeper still marks a claimed-but-silent target unknown (via the dispatcher cycle)", async () => {
    const id = await scheduled(A, [acc.th], 60 * MIN, "silent");
    await svc.from("post_targets").update({ status: "publishing", claimed_at: iso(-30 * MIN) }).eq("post_id", id);
    await svc.rpc("recompute_post_status", { p_post_id: id });
    const r = await cycle.runDispatchCycle(async () => ({ ok: true }));
    expect(r.swept).toBeGreaterThanOrEqual(1);
    expect((await targets(id))[0].status).toBe("unknown");
  });

  // ---- trigger ----
  it("trigger_dispatch without Vault secrets returns null (cron must not error) but records the reason on the heartbeat", async () => {
    const r = await svc.rpc("trigger_dispatch");
    expect(r.error).toBeNull();
    expect(r.data).toBeNull();
    const hb = await svc.from("system_heartbeats").select("last_error, last_error_at").eq("name", "dispatcher").single();
    expect(hb.data!.last_error).toMatch(/Vault secrets/);
    expect(hb.data!.last_error_at).not.toBeNull();
  });
});
