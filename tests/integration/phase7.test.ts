import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { admin, ANON_KEY, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, type TestUser } from "../rls/helpers";

const up = await stackIsUp();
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
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0xff, 0xd9]);
const DB_CONTAINER = "supabase_db_social-automation";
/** Backdate rows/objects (the local DB runs in docker; tests that need it are skipped if docker is unavailable). */
function psql(sql: string): boolean {
  try {
    execFileSync("docker", ["exec", DB_CONTAINER, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}
const dockerOk = up && psql("select 1");

describe.skipIf(!up)("Phase 7 integration (retry container check, media cleanup)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let tr: typeof import("@/services/publishing/transitions");
  let media: typeof import("@/services/media/media");
  let cleanup: typeof import("@/services/media/cleanup");
  let drafts: typeof import("@/services/publishing/drafts");
  let route: typeof import("@/app/api/internal/cron/cleanup-media/route");
  const acc: Record<string, string> = {};
  const dispatchOk = vi.fn(async (_u: string, _d: string) => ({ ok: true as const }));

  async function account(u: TestUser, platform: "facebook" | "instagram" | "threads", tag: string) {
    const r = await svc.from("social_accounts").insert({ user_id: u.id, platform, platform_account_id: `${tag}-${randomUUID()}`, display_name: `${platform} ${tag}` }).select("id").single();
    expect(r.error).toBeNull();
    return r.data!.id;
  }
  async function postWith(u: TestUser, rows: { account: string; platform: "facebook" | "instagram" | "threads"; status: string; container?: string }[]) {
    const post = await svc.from("posts").insert({ user_id: u.id, caption: "seeded", status: "failed" }).select("id").single();
    const targets: string[] = [];
    for (const r of rows) {
      const t = await svc.from("post_targets").insert({ post_id: post.data!.id, user_id: u.id, social_account_id: r.account, platform: r.platform, status: r.status, platform_container_id: r.container ?? null, last_error: "boom" }).select("id").single();
      expect(t.error).toBeNull();
      targets.push(t.data!.id);
    }
    await svc.rpc("recompute_post_status", { p_post_id: post.data!.id });
    return { postId: post.data!.id, targets };
  }
  const target = async (id: string) => (await svc.from("post_targets").select("status, platform_container_id, platform_post_url, last_error").eq("id", id).single()).data!;
  const postStatus = async (id: string) => (await svc.from("posts").select("status").eq("id", id).single()).data!.status;
  const checker = (state: string) => vi.fn(async () => ({ state: state as never }));
  async function upload(u: TestUser) {
    const { path, token } = await media.createUploadUrl(u.id);
    const r = await u.client.storage.from("post-media").uploadToSignedUrl(path, token, new Blob([JPEG], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    expect(r.error).toBeNull();
    return path;
  }
  const objectExists = async (path: string) => !(await svc.storage.from("post-media").download(path)).error;

  beforeAll(async () => {
    tr = await import("@/services/publishing/transitions");
    media = await import("@/services/media/media");
    cleanup = await import("@/services/media/cleanup");
    drafts = await import("@/services/publishing/drafts");
    route = await import("@/app/api/internal/cron/cleanup-media/route");
    A = await createTestUser("p7a");
    B = await createTestUser("p7b");
    acc.ig = await account(A, "instagram", "ig");
    acc.th = await account(A, "threads", "th");
    acc.fb = await account(A, "facebook", "fb");
    acc.ig2 = await account(A, "instagram", "ig2");
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) {
      const { data } = await svc.storage.from("post-media").list(u.id);
      if (data?.length) await svc.storage.from("post-media").remove(data.map((o) => `${u.id}/${o.name}`));
      await deleteTestUser(u.id);
    }
  });

  describe("retry-time container check", () => {
    it("PUBLISHED: marks the target published (no re-queue, no dispatch), records an attempt, URL empty, post recomputed", async () => {
      const p = await postWith(A, [{ account: acc.ig, platform: "instagram", status: "failed", container: "c-pub" }]);
      dispatchOk.mockClear();
      const check = checker("published");
      const r = await tr.retryTargets(A.id, p.postId, {}, dispatchOk, check);
      expect(r).toMatchObject({ ok: true });
      expect((r as { message: string }).message).toMatch(/already published/);
      expect(check).toHaveBeenCalledWith({ platform: "instagram", containerId: "c-pub", accountId: acc.ig });
      expect(dispatchOk).not.toHaveBeenCalled();
      expect(await target(p.targets[0])).toMatchObject({ status: "published", platform_post_url: null, last_error: null });
      expect(await postStatus(p.postId)).toBe("published");
      const att = await svc.from("publish_attempts").select("outcome, error").eq("target_id", p.targets[0]);
      expect(att.data).toEqual([{ outcome: "success", error: "Already published (container check)." }]);
    });

    it("PUBLISHED works for an unknown target via Retry anyway (Threads)", async () => {
      const p = await postWith(A, [{ account: acc.th, platform: "threads", status: "unknown", container: "c-th" }]);
      expect(await tr.retryTargets(A.id, p.postId, { includeUnknown: true }, dispatchOk, checker("published"))).toMatchObject({ ok: true });
      expect((await target(p.targets[0])).status).toBe("published");
    });

    it.each(["error", "expired", "not_found"])("%s: container cleared and the target re-queued for a fresh container", async (state) => {
      const p = await postWith(A, [{ account: acc.ig, platform: "instagram", status: "failed", container: "c-old" }]);
      dispatchOk.mockClear();
      expect(await tr.retryTargets(A.id, p.postId, {}, dispatchOk, checker(state))).toMatchObject({ ok: true });
      expect(await target(p.targets[0])).toMatchObject({ status: "queued", platform_container_id: null });
      expect(dispatchOk).toHaveBeenCalledTimes(1);
    });

    it("FINISHED on a failed target re-queues; on a fresh unknown target it is held (nothing changes)", async () => {
      const f = await postWith(A, [{ account: acc.ig, platform: "instagram", status: "failed", container: "c-fin" }]);
      expect(await tr.retryTargets(A.id, f.postId, {}, dispatchOk, checker("finished"))).toMatchObject({ ok: true });
      expect((await target(f.targets[0])).status).toBe("queued");
      const u = await postWith(A, [{ account: acc.ig, platform: "instagram", status: "unknown", container: "c-fin2" }]);
      dispatchOk.mockClear();
      const r = await tr.retryTargets(A.id, u.postId, { includeUnknown: true }, dispatchOk, checker("in_progress"));
      expect(r).toMatchObject({ ok: false });
      expect((r as { error: string }).error).toMatch(/publish may be in flight/);
      expect(await target(u.targets[0])).toMatchObject({ status: "unknown", platform_container_id: "c-fin2" });
      expect(dispatchOk).not.toHaveBeenCalled();
    });

    it("check failure does not block: re-queued with a duplicate-risk notice", async () => {
      const p = await postWith(A, [{ account: acc.th, platform: "threads", status: "failed", container: "c-x" }]);
      const r = await tr.retryTargets(A.id, p.postId, {}, dispatchOk, checker("check_failed"));
      expect(r).toMatchObject({ ok: true });
      expect((r as { message: string }).message).toMatch(/duplicate/);
      expect((await target(p.targets[0])).status).toBe("queued");
    });

    it("mixed post: Facebook is untouched by the check, no container id means no check, one PUBLISHED does not block the others", async () => {
      const p = await postWith(A, [
        { account: acc.fb, platform: "facebook", status: "failed" },
        { account: acc.ig, platform: "instagram", status: "failed", container: "c-m1" },
        { account: acc.th, platform: "threads", status: "failed" },
        { account: acc.ig2, platform: "instagram", status: "failed", container: "c-m2" },
      ]);
      dispatchOk.mockClear();
      const check = vi.fn(async (a: { containerId: string }) => ({ state: (a.containerId === "c-m1" ? "published" : "expired") as never }));
      expect(await tr.retryTargets(A.id, p.postId, {}, dispatchOk, check)).toMatchObject({ ok: true });
      expect(check).toHaveBeenCalledTimes(2); // never for facebook or the container-less threads target
      expect([(await target(p.targets[0])).status, (await target(p.targets[1])).status, (await target(p.targets[2])).status, (await target(p.targets[3])).status]).toEqual(["queued", "published", "queued", "queued"]);
      expect(dispatchOk).toHaveBeenCalledTimes(1);
    });

    it("the mark-published RPC is service-role only, owner-scoped, and only for failed/unknown", async () => {
      const p = await postWith(A, [{ account: acc.ig, platform: "instagram", status: "failed", container: "c" }, { account: acc.fb, platform: "facebook", status: "published" }]);
      expect((await A.client.rpc("mark_target_published_from_check", { p_user_id: A.id, p_target_id: p.targets[0] })).error).not.toBeNull();
      expect((await svc.rpc("mark_target_published_from_check", { p_user_id: B.id, p_target_id: p.targets[0] })).data).toBe(false);
      expect((await svc.rpc("mark_target_published_from_check", { p_user_id: A.id, p_target_id: p.targets[1] })).data).toBe(false);
      expect((await target(p.targets[0])).status).toBe("failed");
    });
  });

  describe("orphaned media cleanup", () => {
    it("deleting a draft already removes its media object and row (Phase 5 path)", async () => {
      const path = await upload(A);
      const fin = await media.finalizeMedia(A.id, { path, width: 1080, height: 1080 });
      const d = await drafts.createDraft(A.id, { caption: "c", accountIds: [acc.fb], mediaId: fin.id });
      expect(d.ok).toBe(true);
      expect(await objectExists(path)).toBe(true);
      expect(await tr.deletePost(A.id, (d as { postId: string }).postId)).toMatchObject({ ok: true });
      expect(await objectExists(path)).toBe(false);
      expect((await svc.from("post_media").select("id").eq("storage_path", path)).data).toEqual([]);
    });

    it.skipIf(!dockerOk)("removes old unattached rows and never-finalized objects; keeps fresh uploads, attached media and other users' data", async () => {
      // 1. old unattached finalized media
      const oldRow = await upload(A);
      await media.finalizeMedia(A.id, { path: oldRow, width: 1, height: 1 });
      // 2. old object never finalized
      const oldStray = await upload(B);
      // 3. fresh unattached + fresh stray (must survive)
      const freshRow = await upload(A);
      await media.finalizeMedia(A.id, { path: freshRow, width: 1, height: 1 });
      const freshStray = await upload(A);
      // 4. old but attached to a post (must survive)
      const attachedPath = await upload(A);
      const att = await media.finalizeMedia(A.id, { path: attachedPath, width: 1, height: 1 });
      const d = await drafts.createDraft(A.id, { caption: "keep", accountIds: [acc.fb], mediaId: att.id });
      expect(d.ok).toBe(true);

      const old = [oldRow, oldStray, attachedPath];
      expect(psql(`update storage.objects set created_at = now() - interval '2 days' where bucket_id = 'post-media' and name in (${old.map((p) => `'${p}'`).join(",")})`)).toBe(true);
      expect(psql(`update public.post_media set created_at = now() - interval '2 days' where storage_path in ('${oldRow}', '${attachedPath}')`)).toBe(true);

      const sum = await cleanup.cleanupOrphanedMedia();
      expect(sum.unattachedRows).toBeGreaterThanOrEqual(1);
      expect(sum.strayObjects).toBeGreaterThanOrEqual(1);
      expect(sum.errors).toBe(0);
      expect(await objectExists(oldRow)).toBe(false);
      expect((await svc.from("post_media").select("id").eq("storage_path", oldRow)).data).toEqual([]);
      expect(await objectExists(oldStray)).toBe(false);
      expect(await objectExists(freshRow)).toBe(true);
      expect(await objectExists(freshStray)).toBe(true);
      expect((await svc.from("post_media").select("id").eq("storage_path", freshRow)).data).toHaveLength(1);
      expect(await objectExists(attachedPath)).toBe(true);
      expect((await svc.from("post_media").select("post_id").eq("storage_path", attachedPath)).data).toHaveLength(1);
    });

    it.skipIf(!dockerOk)("is bounded per run and reports `more`", async () => {
      const paths = [await upload(A), await upload(A), await upload(A)];
      expect(psql(`update storage.objects set created_at = now() - interval '3 days' where bucket_id = 'post-media' and name in (${paths.map((p) => `'${p}'`).join(",")})`)).toBe(true);
      const s1 = await cleanup.cleanupOrphanedMedia({ batch: 1 });
      expect(s1.strayObjects).toBe(1);
      expect(s1.more).toBe(true);
      await cleanup.cleanupOrphanedMedia({ batch: 100 });
      for (const p of paths) expect(await objectExists(p)).toBe(false);
    });

    it("route: 401 without the bearer secret, 200 with it", async () => {
      const mk = (h?: string) => new Request("http://x/api/internal/cron/cleanup-media", { method: "POST", headers: h ? { authorization: h } : {} });
      expect((await route.POST(mk())).status).toBe(401);
      expect((await route.POST(mk("Bearer wrong-wrong-wrong-wrong"))).status).toBe(401);
      const ok = await route.POST(mk(`Bearer ${CRON}`));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ ok: true });
    });

    it("trigger_cleanup is a silent no-op without Vault secrets and service-role only; the daily job is registered", async () => {
      expect((await svc.rpc("trigger_cleanup")).error).toBeNull();
      expect((await A.client.rpc("trigger_cleanup")).error).not.toBeNull();
      expect((await A.client.rpc("list_orphan_media_objects")).error).not.toBeNull();
      expect(psql("select 1/(select count(*)::int from cron.job where jobname = 'cleanup-orphan-media' and schedule = '30 3 * * *')")).toBe(true);
    });
  });
});
