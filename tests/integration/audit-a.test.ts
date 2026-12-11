import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, ANON_KEY, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, type TestUser } from "../rls/helpers";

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

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0xff, 0xd9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);

describe.skipIf(!up)("Audit fixes A integration (local Supabase)", () => {
  const svc = admin();
  let U: TestUser;
  let media: typeof import("@/services/media/media");
  let health: typeof import("@/services/publishing/scheduler-health");
  let reenc: typeof import("@/lib/security/reencrypt");
  let secretBox: typeof import("@/lib/security/secret-box");
  let accounts: typeof import("@/services/social/accounts");

  async function upload(u: TestUser, bytes: Uint8Array, type: string, body: { kind?: "image" | "video"; ext?: "jpg" | "mp4" | "mov" } = {}) {
    const { path, token } = await media.createUploadUrl(u.id, body);
    const r = await u.client.storage.from("post-media").uploadToSignedUrl(path, token, new Blob([bytes as BlobPart], { type }), { contentType: type });
    expect(r.error).toBeNull();
    return path;
  }
  const exists = async (path: string) => !!(await svc.storage.from("post-media").list(U.id, { search: path.split("/")[1] })).data?.some((o) => `${U.id}/${o.name}` === path);

  beforeAll(async () => {
    media = await import("@/services/media/media");
    health = await import("@/services/publishing/scheduler-health");
    reenc = await import("@/lib/security/reencrypt");
    secretBox = await import("@/lib/security/secret-box");
    accounts = await import("@/services/social/accounts");
    U = await createTestUser("auda");
  });
  afterAll(async () => {
    if (U) {
      const { data } = await svc.storage.from("post-media").list(U.id);
      if (data?.length) await svc.storage.from("post-media").remove(data.map((o) => `${U.id}/${o.name}`));
      await deleteTestUser(U.id);
    }
  });

  describe("upload hardening", () => {
    it("accepts a real JPEG and a real MP4 (ftyp box)", async () => {
      const img = await media.finalizeMedia(U.id, { path: await upload(U, JPEG, "image/jpeg"), width: 10, height: 10 });
      expect(img.type).toBe("image");
      const vid = await media.finalizeMedia(U.id, { path: await upload(U, MP4, "video/mp4", { kind: "video", ext: "mp4" }), width: 10, height: 10, durationMs: 5000 });
      expect(vid.type).toBe("video");
    });

    it("rejects a PNG uploaded as image/jpeg: object removed, no row", async () => {
      const path = await upload(U, PNG, "image/jpeg");
      await expect(media.finalizeMedia(U.id, { path, width: 10, height: 10 })).rejects.toThrow(/not a valid JPEG/);
      expect(await exists(path)).toBe(false);
      expect((await svc.from("post_media").select("id").eq("storage_path", path)).data).toEqual([]);
    });

    it("rejects a JPEG uploaded as .mp4", async () => {
      const path = await upload(U, JPEG, "video/mp4", { kind: "video", ext: "mp4" });
      await expect(media.finalizeMedia(U.id, { path, width: 10, height: 10, durationMs: 1000 })).rejects.toThrow(/not a valid MP4/);
      expect(await exists(path)).toBe(false);
    });

    it("enforces the per-user storage quota (413) at finalize and at upload-url time", async () => {
      const filler = await svc.from("post_media").insert({ user_id: U.id, storage_path: `${U.id}/${randomUUID()}.jpg`, mime_type: "image/jpeg", media_type: "image", size_bytes: 2 * 1024 ** 3 - 35 }).select("id").single();
      expect(filler.error).toBeNull();
      const path = await upload(U, JPEG, "image/jpeg"); // the two files above use 29 bytes; 13 more exceed the cap
      await expect(media.finalizeMedia(U.id, { path, width: 10, height: 10 })).rejects.toMatchObject({ status: 413 });
      expect(await exists(path)).toBe(false);
      await svc.from("post_media").update({ size_bytes: 2 * 1024 ** 3 + 1 }).eq("id", filler.data!.id);
      await expect(media.createUploadUrl(U.id)).rejects.toMatchObject({ status: 413 });
      await svc.from("post_media").delete().eq("id", filler.data!.id);
      expect((await media.createUploadUrl(U.id)).path).toContain(U.id);
    });
  });

  describe("dispatcher heartbeat", () => {
    it("record_heartbeat keeps last_ok_at on errors; getSchedulerHealth reflects it", async () => {
      // own heartbeat name: the real 'dispatcher' row is also written by trigger_dispatch() in other test files
      const N = `test-${randomUUID()}`;
      const get = () => health.getSchedulerHealth(new Date(), N);
      const rec = (ok: boolean, e?: string) => health.recordDispatcherHeartbeat(ok, e, N);
      expect((await get()).stale).toBe(true); // never recorded
      await rec(true);
      const ok = await get();
      expect(ok).toMatchObject({ stale: false, lastError: null });
      expect(ok.lastOkAt).not.toBeNull();
      await new Promise((r) => setTimeout(r, 20));
      await rec(false, "claim due targets failed (X)");
      const after = await get();
      expect(after.lastOkAt).toBe(ok.lastOkAt); // preserved
      expect(after).toMatchObject({ stale: false, lastError: "claim due targets failed (X)" });
      // old OK => stale, and the error is surfaced
      await svc.from("system_heartbeats").update({ last_ok_at: new Date(Date.now() - 10 * 60_000).toISOString() }).eq("name", N);
      expect(await get()).toMatchObject({ stale: true, lastError: "claim due targets failed (X)" });
      await rec(true);
      expect(await get()).toMatchObject({ stale: false, lastError: null });
      await svc.from("system_heartbeats").delete().eq("name", N);
    });
  });

  describe("key rotation re-encrypt", () => {
    it("dry run changes nothing; apply moves rows to the current version; re-run is a no-op", async () => {
      const k1 = randomBytes(32);
      const k2 = randomBytes(32);
      const v1 = secretBox.createSecretBox({ currentVersion: 1, keys: { 1: k1 } });
      const v2 = secretBox.createSecretBox({ currentVersion: 2, keys: { 1: k1, 2: k2 } });
      const acc = await svc.from("social_accounts").insert({ user_id: U.id, platform: "facebook", platform_account_id: `pg-${randomUUID()}`, display_name: "Rot" }).select("id").single();
      const accId = acc.data!.id;
      const enc = v1.encrypt("page-token", `social-account:${accId}`);
      expect((await svc.from("social_account_secrets").insert({ social_account_id: accId, user_id: U.id, access_token_enc: enc, key_version: 1 })).error).toBeNull();
      const wh = v1.encrypt("wh-secret", `webhook-secret:${U.id}`);
      const cbs = v1.encrypt("cb-secret", `callback-secret:${U.id}`);
      expect((await svc.from("n8n_workflow_secrets").insert({ user_id: U.id, webhook_secret_enc: wh, callback_secret_enc: cbs, callback_secret_hash: randomBytes(16).toString("hex"), key_version: 1 })).error).toBeNull();

      const dry = await reenc.reencryptAll(svc, v2, 2, { apply: false, userId: U.id });
      expect(dry).toMatchObject({ scanned: 2, needed: 2, updated: 0, failed: [] });
      expect((await svc.from("social_account_secrets").select("access_token_enc, key_version").eq("social_account_id", accId).single()).data).toEqual({ access_token_enc: enc, key_version: 1 });

      const run = await reenc.reencryptAll(svc, v2, 2, { apply: true, userId: U.id });
      expect(run).toMatchObject({ needed: 2, updated: 2, failed: [] });
      const a = (await svc.from("social_account_secrets").select("access_token_enc, key_version").eq("social_account_id", accId).single()).data!;
      expect(a.key_version).toBe(2);
      expect(v2.keyVersionOf(a.access_token_enc)).toBe(2);
      expect(v2.decrypt(a.access_token_enc, `social-account:${accId}`)).toBe("page-token");
      const w = (await svc.from("n8n_workflow_secrets").select("webhook_secret_enc, callback_secret_enc, key_version").eq("user_id", U.id).single()).data!;
      expect(w.key_version).toBe(2);
      expect(v2.decrypt(w.webhook_secret_enc, `webhook-secret:${U.id}`)).toBe("wh-secret");
      expect(v2.decrypt(w.callback_secret_enc, `callback-secret:${U.id}`)).toBe("cb-secret");

      expect(await reenc.reencryptAll(svc, v2, 2, { apply: true, userId: U.id })).toMatchObject({ needed: 0, updated: 0, failed: [] });
      // a missing old key is reported per row, never silently skipped
      const lost = secretBox.createSecretBox({ currentVersion: 3, keys: { 3: randomBytes(32) } });
      const bad = await reenc.reencryptAll(svc, lost, 3, { apply: true, userId: U.id });
      expect(bad.failed.length).toBe(2);
      expect(bad.updated).toBe(0);
    });
  });

  describe("facebook connect stores the video permission state", () => {
    it("records can_publish_video from the granted permissions at connect (null when unknown)", async () => {
      const mk = (id: string) => ({ id, name: `P${id}`, access_token: "tok", tasks: [], instagram_business_account_id: null, instagram_username: null, instagram_picture_url: null });
      const pid = `pg-${randomUUID()}`;
      await accounts.connectFacebookPages(U.id, { pages: [mk(pid)], granted_permissions: ["pages_manage_posts"] }, [pid]);
      const meta = async () => (await svc.from("social_accounts").select("metadata").eq("user_id", U.id).eq("platform_account_id", pid).single()).data!.metadata as { can_publish_video: boolean | null };
      expect((await meta()).can_publish_video).toBe(false);
      await accounts.connectFacebookPages(U.id, { pages: [mk(pid)], granted_permissions: ["pages_manage_posts", "publish_video"] }, [pid]);
      expect((await meta()).can_publish_video).toBe(true);
      await accounts.connectFacebookPages(U.id, { pages: [mk(pid)] }, [pid]);
      expect((await meta()).can_publish_video).toBeNull();
    });
  });
});
