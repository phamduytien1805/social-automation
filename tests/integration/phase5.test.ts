import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { admin, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, ANON_KEY, type TestUser } from "../rls/helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED: local Supabase is not reachable.\n");

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "http://127.0.0.1:3001",
  N8N_BASE_URL: "https://n8n.fake.test",
  N8N_API_KEY: "fake-key",
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0xff, 0xd9]);

describe.skipIf(!up)("Phase 5 integration (drafts, retry, mark-published, sweeper, delete)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let drafts: typeof import("@/services/publishing/drafts");
  let tr: typeof import("@/services/publishing/transitions");
  let media: typeof import("@/services/media/media");
  let results: typeof import("@/services/publishing/results");
  const acc: Record<string, string> = {};
  const dispatchOk = vi.fn(async (_u: string, _d: string) => ({ ok: true as const }));

  async function account(u: TestUser, platform: "facebook" | "instagram" | "threads", tag: string) {
    const r = await svc.from("social_accounts").insert({ user_id: u.id, platform, platform_account_id: `${tag}-${randomUUID()}`, display_name: `${platform} ${tag}` }).select("id").single();
    expect(r.error).toBeNull();
    return r.data!.id;
  }
  async function image(u: TestUser, w = 1080, h = 1080) {
    const { path, token } = await media.createUploadUrl(u.id);
    const r = await u.client.storage.from("post-media").uploadToSignedUrl(path, token, new Blob([JPEG], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    expect(r.error).toBeNull();
    const fin = await media.finalizeMedia(u.id, { path, width: w, height: h });
    return { id: fin.id, path };
  }
  const status = async (id: string) => (await svc.from("post_targets").select("status").eq("id", id).single()).data!.status;
  const postStatus = async (id: string) => (await svc.from("posts").select("status").eq("id", id).single()).data!.status;
  const exists = async (path: string) => !(await svc.storage.from("post-media").download(path)).error;

  /** A published post with targets forced into the given statuses (one per account). */
  async function postWith(u: TestUser, accounts: string[], statuses: string[]) {
    const post = await svc.from("posts").insert({ user_id: u.id, caption: "seeded", status: "failed" }).select("id").single();
    const targets: string[] = [];
    for (const [i, s] of statuses.entries()) {
      const t = await svc.from("post_targets").insert({ post_id: post.data!.id, user_id: u.id, social_account_id: accounts[i], platform: "facebook", status: s, claimed_at: s === "publishing" ? new Date().toISOString() : null }).select("id").single();
      expect(t.error).toBeNull();
      targets.push(t.data!.id);
    }
    await svc.rpc("recompute_post_status", { p_post_id: post.data!.id });
    return { postId: post.data!.id, targets };
  }

  beforeAll(async () => {
    drafts = await import("@/services/publishing/drafts");
    tr = await import("@/services/publishing/transitions");
    media = await import("@/services/media/media");
    results = await import("@/services/publishing/results");
    A = await createTestUser("p5ia");
    B = await createTestUser("p5ib");
    acc.fb = await account(A, "facebook", "fb");
    acc.fb2 = await account(A, "facebook", "fb2");
    acc.fb3 = await account(A, "facebook", "fb3");
    acc.ig = await account(A, "instagram", "ig");
    acc.th = await account(A, "threads", "th");
    acc.bfb = await account(B, "facebook", "bfb");
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) {
      const { data } = await svc.from("post_media").select("storage_path").eq("user_id", u.id);
      if (data?.length) await svc.storage.from("post-media").remove(data.map((d) => d.storage_path));
      await deleteTestUser(u.id);
    }
  });

  it("createDraft stores a draft with pending targets and per-platform overrides, and dispatches nothing", async () => {
    const m = await image(A);
    const r = await drafts.createDraft(A.id, { caption: "base", accountIds: [acc.fb, acc.ig, acc.th], overrides: { threads: "short", facebook: "  " }, mediaId: m.id });
    expect(r.ok).toBe(true);
    const id = (r as { postId: string }).postId;
    expect(await postStatus(id)).toBe("draft");
    const t = (await svc.from("post_targets").select("platform, status, caption_override, dispatch_id, due_at").eq("post_id", id)).data!;
    expect(t).toHaveLength(3);
    expect(t.every((x) => x.status === "pending" && x.dispatch_id === null && x.due_at === null)).toBe(true);
    expect(Object.fromEntries(t.map((x) => [x.platform, x.caption_override]))).toEqual({ facebook: null, instagram: null, threads: "short" });
    expect((await svc.from("post_media").select("post_id").eq("id", m.id).single()).data!.post_id).toBe(id);
  });

  it("createDraft rejects other users' accounts, empty drafts and foreign media", async () => {
    expect((await drafts.createDraft(A.id, { caption: "x", accountIds: [acc.bfb], mediaId: null })).ok).toBe(false);
    expect((await drafts.createDraft(A.id, { caption: " ", accountIds: [acc.fb], mediaId: null })).ok).toBe(false);
    const mb = await image(B);
    expect((await drafts.createDraft(A.id, { caption: "x", accountIds: [acc.fb], mediaId: mb.id })).ok).toBe(false);
  });

  it("saveDraft bumps the version, swaps targets/overrides/media; a stale version fails cleanly and changes nothing", async () => {
    const m1 = await image(A);
    const c = (await drafts.createDraft(A.id, { caption: "v1", accountIds: [acc.fb, acc.th], mediaId: m1.id })) as { postId: string; version: number };
    const m2 = await image(A);
    const s1 = await drafts.saveDraft(A.id, c.postId, c.version, { caption: "v2", accountIds: [acc.fb, acc.fb2], overrides: { facebook: "fb text" }, mediaId: m2.id });
    expect(s1).toMatchObject({ ok: true, version: c.version + 1 });
    expect((await svc.from("posts").select("caption, version").eq("id", c.postId).single()).data).toMatchObject({ caption: "v2", version: c.version + 1 });
    const t = (await svc.from("post_targets").select("social_account_id, caption_override, status").eq("post_id", c.postId)).data!;
    expect(t.map((x) => x.social_account_id).sort()).toEqual([acc.fb, acc.fb2].sort());
    expect(t.every((x) => x.status === "pending" && x.caption_override === "fb text")).toBe(true);
    // old image detached: row and storage object gone; new one attached
    expect((await svc.from("post_media").select("id").eq("id", m1.id)).data).toHaveLength(0);
    expect(await exists(m1.path)).toBe(false);
    expect(await exists(m2.path)).toBe(true);

    const stale = await drafts.saveDraft(A.id, c.postId, c.version, { caption: "stale write", accountIds: [acc.fb], mediaId: null });
    expect(stale).toMatchObject({ ok: false, conflict: true });
    expect((stale as { error: string }).error).toMatch(/changed somewhere else/);
    expect((await svc.from("posts").select("caption, version").eq("id", c.postId).single()).data).toMatchObject({ caption: "v2" });
    expect(await exists(m2.path)).toBe(true);

    // removing the image entirely
    const s3 = (await drafts.saveDraft(A.id, c.postId, c.version + 1, { caption: "v3", accountIds: [acc.fb], mediaId: null })) as { ok: boolean };
    expect(s3.ok).toBe(true);
    expect(await exists(m2.path)).toBe(false);
  });

  it("saveDraft is owner-only and drafts-only; a cancelled target can be re-added", async () => {
    const c = (await drafts.createDraft(A.id, { caption: "x", accountIds: [acc.fb, acc.fb2], mediaId: null })) as { postId: string; version: number };
    expect(await drafts.saveDraft(B.id, c.postId, c.version, { caption: "hijack", accountIds: [acc.bfb], mediaId: null })).toMatchObject({ ok: false });
    expect((await svc.from("posts").select("caption").eq("id", c.postId).single()).data!.caption).toBe("x");
    const tid = (await svc.from("post_targets").select("id").eq("post_id", c.postId).eq("social_account_id", acc.fb2).single()).data!.id;
    expect(await tr.cancelTarget(A.id, tid)).toMatchObject({ ok: true });
    expect(await postStatus(c.postId)).toBe("draft");
    expect(await tr.cancelTarget(A.id, tid)).toMatchObject({ ok: false }); // not pending any more
    expect(await drafts.saveDraft(A.id, c.postId, c.version, { caption: "x2", accountIds: [acc.fb, acc.fb2], mediaId: null })).toMatchObject({ ok: true });
    expect(await status(tid)).toBe("pending");
    // after publishing it is no longer a draft
    await drafts.publishDraft(A.id, c.postId, dispatchOk);
    expect(await drafts.saveDraft(A.id, c.postId, c.version + 1, { caption: "late", accountIds: [acc.fb], mediaId: null })).toMatchObject({ ok: false, error: expect.stringMatching(/no longer a draft/) });
  });

  it("publishDraft validates per platform (override rescues Threads, Instagram needs an image), then queues and dispatches once", async () => {
    dispatchOk.mockClear();
    const long = "z".repeat(700);
    const bad = (await drafts.createDraft(A.id, { caption: long, accountIds: [acc.fb, acc.th], mediaId: null })) as { postId: string };
    expect(await drafts.publishDraft(A.id, bad.postId, dispatchOk)).toMatchObject({ ok: false, error: expect.stringMatching(/Threads/) });
    expect(dispatchOk).not.toHaveBeenCalled();
    expect(await postStatus(bad.postId)).toBe("draft");

    const noImg = (await drafts.createDraft(A.id, { caption: "hi", accountIds: [acc.ig], mediaId: null })) as { postId: string };
    expect(await drafts.publishDraft(A.id, noImg.postId, dispatchOk)).toMatchObject({ ok: false, error: "Instagram needs at least one image or video." });

    const good = (await drafts.createDraft(A.id, { caption: long, accountIds: [acc.fb, acc.th], overrides: { threads: "short" }, mediaId: null })) as { postId: string };
    expect(await drafts.publishDraft(B.id, good.postId, dispatchOk)).toMatchObject({ ok: false });
    expect(await drafts.publishDraft(A.id, good.postId, dispatchOk)).toMatchObject({ ok: true });
    expect(dispatchOk).toHaveBeenCalledTimes(1);
    const t = (await svc.from("post_targets").select("status, dispatch_id, due_at").eq("post_id", good.postId)).data!;
    expect(t.every((x) => x.status === "queued" && x.dispatch_id === dispatchOk.mock.calls[0][1] && x.due_at)).toBe(true);
    expect(await postStatus(good.postId)).toBe("processing");
    // double submit: nothing left to publish, no second dispatch
    expect(await drafts.publishDraft(A.id, good.postId, dispatchOk)).toMatchObject({ ok: false });
    expect(dispatchOk).toHaveBeenCalledTimes(1);
  });

  it("retry moves only the chosen failed target, dispatches it, and never touches others; unknown is excluded", async () => {
    const p = await postWith(A, [acc.fb, acc.fb2, acc.fb3], ["failed", "published", "unknown"]);
    dispatchOk.mockClear();
    expect(await tr.retryTargets(A.id, p.postId, { targetIds: [p.targets[0]] }, dispatchOk)).toMatchObject({ ok: true });
    expect(await status(p.targets[0])).toBe("queued");
    expect(await status(p.targets[1])).toBe("published");
    expect(await status(p.targets[2])).toBe("unknown");
    expect(dispatchOk).toHaveBeenCalledTimes(1);
    expect((await svc.from("post_targets").select("dispatch_id, last_error").eq("id", p.targets[0]).single()).data).toMatchObject({ dispatch_id: dispatchOk.mock.calls[0][1], last_error: null });
    expect(await postStatus(p.postId)).toBe("processing");
    // a queued target is not retryable again, unknown is not retryable by the bulk path
    expect(await tr.retryTargets(A.id, p.postId, {}, dispatchOk)).toMatchObject({ ok: false });
    expect(dispatchOk).toHaveBeenCalledTimes(1);
  });

  it("bulk retry-all-failed queues every failed target in one dispatch; other users cannot retry", async () => {
    const p = await postWith(A, [acc.fb, acc.fb2, acc.fb3], ["failed", "failed", "published"]);
    dispatchOk.mockClear();
    expect(await tr.retryTargets(B.id, p.postId, {}, dispatchOk)).toMatchObject({ ok: false });
    expect(await status(p.targets[0])).toBe("failed");
    expect(await tr.retryTargets(A.id, p.postId, {}, dispatchOk)).toMatchObject({ ok: true });
    expect(dispatchOk).toHaveBeenCalledTimes(1);
    expect([await status(p.targets[0]), await status(p.targets[1]), await status(p.targets[2])]).toEqual(["queued", "queued", "published"]);
  });

  it("retry is refused for accounts that need reconnecting", async () => {
    const dead = await account(A, "facebook", "dead");
    const p = await postWith(A, [dead], ["failed"]);
    await svc.from("social_accounts").update({ status: "needs_reconnect" }).eq("id", dead);
    expect(await tr.retryTargets(A.id, p.postId, {}, dispatchOk)).toMatchObject({ ok: false });
    expect(await status(p.targets[0])).toBe("failed");
  });

  it("'Retry anyway' works on unknown only when explicitly requested", async () => {
    const p = await postWith(A, [acc.fb], ["unknown"]);
    dispatchOk.mockClear();
    expect(await tr.retryTargets(A.id, p.postId, { targetIds: p.targets }, dispatchOk)).toMatchObject({ ok: false });
    expect(await tr.retryTargets(A.id, p.postId, { targetIds: p.targets, includeUnknown: true }, dispatchOk)).toMatchObject({ ok: true });
    expect(await status(p.targets[0])).toBe("queued");
  });

  it("a failed dispatch after retry leaves the target failed (visible, retryable) not stuck queued", async () => {
    const p = await postWith(A, [acc.fb], ["failed"]);
    const failing = vi.fn(async () => ({ ok: false as const, error: "n8n down" }));
    expect(await tr.retryTargets(A.id, p.postId, {}, failing)).toMatchObject({ ok: false, error: "n8n down" });
  });

  it("mark as published: unknown only, owner only, stores URL, writes an attempt, recomputes the post", async () => {
    const p = await postWith(A, [acc.fb, acc.fb2], ["unknown", "failed"]);
    expect(await tr.markTargetPublished(A.id, p.targets[1], "")).toMatchObject({ ok: false }); // failed, not unknown
    expect(await tr.markTargetPublished(B.id, p.targets[0], "")).toMatchObject({ ok: false });
    expect(await tr.markTargetPublished(A.id, p.targets[0], "javascript:alert(1)")).toMatchObject({ ok: false });
    expect(await status(p.targets[0])).toBe("unknown");
    expect(await tr.markTargetPublished(A.id, p.targets[0], "https://facebook.com/page/posts/1")).toMatchObject({ ok: true });
    const t = (await svc.from("post_targets").select("status, platform_post_url, published_at, last_error").eq("id", p.targets[0]).single()).data!;
    expect(t).toMatchObject({ status: "published", platform_post_url: "https://facebook.com/page/posts/1", last_error: null });
    expect(t.published_at).toBeTruthy();
    expect((await svc.from("publish_attempts").select("outcome").eq("target_id", p.targets[0])).data).toEqual([{ outcome: "success" }]);
    expect(await postStatus(p.postId)).toBe("partially_published");
    expect(await tr.markTargetPublished(A.id, p.targets[0], "")).toMatchObject({ ok: false }); // already published
  });

  it("sweeper: old publishing/queued targets become unknown (scoped to the user, recomputed); fresh ones are left alone", async () => {
    const p = await postWith(A, [acc.fb, acc.fb2, acc.fb3], ["publishing", "publishing", "queued"]);
    const old = new Date(Date.now() - 20 * 60_000).toISOString();
    await svc.from("post_targets").update({ claimed_at: old }).eq("id", p.targets[0]);
    // queued: sweeper keys on updated_at / due_at; force both old (a trigger bumps updated_at, so set via direct SQL-like update then check)
    await svc.from("post_targets").update({ due_at: old }).eq("id", p.targets[2]);
    const pb = await postWith(B, [acc.bfb], ["publishing"]);
    await svc.from("post_targets").update({ claimed_at: old }).eq("id", pb.targets[0]);

    expect(await tr.sweepStuckTargets(A.id)).toBe(1); // only the old publishing one (queued's updated_at is fresh)
    expect(await status(p.targets[0])).toBe("unknown");
    expect(await status(p.targets[1])).toBe("publishing");
    expect(await status(p.targets[2])).toBe("queued");
    expect(await status(pb.targets[0])).toBe("publishing"); // another user's target untouched
    expect((await svc.from("post_targets").select("last_error").eq("id", p.targets[0]).single()).data!.last_error).toMatch(/can't tell/);
    expect((await svc.from("publish_attempts").select("outcome").eq("target_id", p.targets[0])).data).toEqual([{ outcome: "unknown" }]);
    expect(await postStatus(p.postId)).toBe("processing");
    expect(await tr.sweepStuckTargets(A.id)).toBe(0); // idempotent

    // everything else resolved -> post becomes failed (unknown counts with failed)
    const r = await svc.rpc("sweep_stuck_targets", { p_user_id: B.id, p_older_than: "1 minute" });
    expect(r.data).toEqual([{ post_id: pb.postId }]);
    expect(await postStatus(pb.postId)).toBe("failed");
  });

  it("the sweeper uses a threshold: 0 minutes sweeps fresh queued targets too", async () => {
    const p = await postWith(A, [acc.fb], ["queued"]);
    expect((await svc.rpc("sweep_stuck_targets", { p_user_id: A.id, p_older_than: "0 minutes" })).data).toContainEqual({ post_id: p.postId });
    expect(await status(p.targets[0])).toBe("unknown");
  });

  it("a late real result from n8n still lands on a swept (unknown) target", async () => {
    const p = await postWith(A, [acc.fb], ["publishing"]);
    await svc.rpc("sweep_stuck_targets", { p_user_id: A.id, p_older_than: "0 minutes" });
    expect(await status(p.targets[0])).toBe("unknown");
    const out = await results.applyResults(A.id, { execution_id: "late-1", results: [{ target_id: p.targets[0], status: "published", platform_post_id: "123", permalink: "https://fb.com/123" }] } as never);
    expect(out).toEqual([{ target_id: p.targets[0], applied: true }]);
    expect(await status(p.targets[0])).toBe("published");
    expect(await postStatus(p.postId)).toBe("published");
  });

  it("deletePost refuses while in flight, otherwise removes the record and its storage objects (owner only)", async () => {
    const m = await image(A);
    const c = (await drafts.createDraft(A.id, { caption: "del", accountIds: [acc.fb], mediaId: m.id })) as { postId: string };
    expect(await tr.deletePost(B.id, c.postId)).toMatchObject({ ok: false, error: "Post not found." });
    await svc.from("post_targets").update({ status: "queued" }).eq("post_id", c.postId);
    expect(await tr.deletePost(A.id, c.postId)).toMatchObject({ ok: false, error: expect.stringMatching(/being published/) });
    expect(await exists(m.path)).toBe(true);
    await svc.from("post_targets").update({ status: "published" }).eq("post_id", c.postId);
    expect(await tr.deletePost(A.id, c.postId)).toMatchObject({ ok: true });
    expect((await svc.from("posts").select("id").eq("id", c.postId)).data).toHaveLength(0);
    expect((await svc.from("post_targets").select("id").eq("post_id", c.postId)).data).toHaveLength(0);
    expect((await svc.from("post_media").select("id").eq("id", m.id)).data).toHaveLength(0);
    expect(await exists(m.path)).toBe(false);
  });
});
