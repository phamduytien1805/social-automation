import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, ANON_KEY, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, type TestUser } from "../rls/helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED location: local Supabase is not reachable.\n");

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "http://127.0.0.1:3001",
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0xff, 0xd9]);
const HCMC = { id: "108458769184485", name: "Thành phố Hồ Chí Minh · Ho Chi Minh City, Vietnam" };
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

describe.skipIf(!up)("Location tagging integration (local Supabase)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let drafts: typeof import("@/services/publishing/drafts");
  let sched: typeof import("@/services/publishing/schedule");
  let dup: typeof import("@/services/publishing/duplicate");
  let claim: typeof import("@/services/publishing/claim");
  let tokens: typeof import("@/services/meta/user-token.server");

  async function account(u: TestUser, platform: "facebook" | "instagram" | "threads") {
    const r = await svc.from("social_accounts").insert({ user_id: u.id, platform, platform_account_id: `t-${randomUUID()}`, display_name: `${platform} acct`, status: "active" }).select("id").single();
    expect(r.error).toBeNull();
    return r.data!.id;
  }
  const loc = async (postId: string) => (await svc.from("posts").select("location_id, location_name, version").eq("id", postId).single()).data!;

  beforeAll(async () => {
    drafts = await import("@/services/publishing/drafts");
    sched = await import("@/services/publishing/schedule");
    dup = await import("@/services/publishing/duplicate");
    claim = await import("@/services/publishing/claim");
    tokens = await import("@/services/meta/user-token.server");
    A = await createTestUser("loc-a");
    B = await createTestUser("loc-b");
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  it("createDraft persists the location; saveDraft updates it and clears it", async () => {
    const fb = await account(A, "facebook");
    const d = await drafts.createDraft(A.id, { caption: "hello", accountIds: [fb], location: HCMC });
    expect(d.ok).toBe(true);
    const { postId, version } = d as { postId: string; version: number };
    expect(await loc(postId)).toMatchObject({ location_id: HCMC.id, location_name: HCMC.name });

    const s1 = await drafts.saveDraft(A.id, postId, version, { caption: "hello", accountIds: [fb], location: { id: "42", name: "Hanoi" } });
    expect(s1.ok).toBe(true);
    expect(await loc(postId)).toMatchObject({ location_id: "42", location_name: "Hanoi" });

    const s2 = await drafts.saveDraft(A.id, postId, (s1 as { version: number }).version, { caption: "hello", accountIds: [fb], location: null });
    expect(s2.ok).toBe(true);
    expect(await loc(postId)).toMatchObject({ location_id: null, location_name: null });
  });

  it("the optimistic lock still applies (stale version = conflict, location unchanged)", async () => {
    const fb = await account(A, "facebook");
    const d = (await drafts.createDraft(A.id, { caption: "lock", accountIds: [fb], location: HCMC })) as { postId: string; version: number };
    const r = await drafts.saveDraft(A.id, d.postId, d.version + 5, { caption: "lock", accountIds: [fb], location: { id: "7", name: "Other" } });
    expect(r).toMatchObject({ ok: false, conflict: true });
    expect((await loc(d.postId)).location_id).toBe(HCMC.id);
  });

  it("scheduling (save_post scheduled mode and schedulePost) keeps the location", async () => {
    const ig = await account(A, "instagram");
    const d = (await drafts.createDraft(A.id, { caption: "sched", accountIds: [ig], location: HCMC })) as { postId: string; version: number };
    const s = await drafts.saveDraft(A.id, d.postId, d.version, { caption: "sched", accountIds: [ig], location: HCMC }, { kind: "scheduled", dueAt: new Date(iso(3_600_000)), timezone: "Asia/Ho_Chi_Minh" });
    expect(s.ok).toBe(true);
    expect((await svc.from("posts").select("status").eq("id", d.postId).single()).data!.status).toBe("scheduled");
    expect(await loc(d.postId)).toMatchObject({ location_id: HCMC.id });

    const fb2 = await account(A, "facebook"); // Instagram needs media to be scheduled; a text post on Facebook does not
    const d2 = (await drafts.createDraft(A.id, { caption: "sched2", accountIds: [fb2], location: HCMC })) as { postId: string; version: number };
    expect(await sched.schedulePost(A.id, d2.postId, iso(3_600_000), { expectedVersion: d2.version, timezone: "UTC" })).toMatchObject({ ok: true });
    expect(await loc(d2.postId)).toMatchObject({ location_id: HCMC.id, location_name: HCMC.name });
  });

  it("the legacy save_post signature (single media id, no location arguments) still works and clears nothing it did not set", async () => {
    const fb = await account(A, "facebook");
    const d = (await drafts.createDraft(A.id, { caption: "legacy", accountIds: [fb] })) as { postId: string; version: number };
    const r = await svc.rpc("save_post", { p_user_id: A.id, p_post_id: d.postId, p_expected_version: d.version, p_caption: "legacy 2", p_account_ids: [fb], p_overrides: {}, p_media_id: null as unknown as string, p_mode: "draft" });
    expect(r.error).toBeNull();
    expect(r.data?.[0]?.result).toBe("ok");
  });

  it("DB checks: id must be numeric and id/name come as a pair", async () => {
    const bad = await svc.from("posts").insert({ user_id: A.id, caption: "x", location_id: "abc", location_name: "n" });
    expect(bad.error).not.toBeNull();
    const half = await svc.from("posts").insert({ user_id: A.id, caption: "x", location_id: "123" });
    expect(half.error).not.toBeNull();
    // save_post drops a half-filled pair instead of storing it
    const fb = await account(A, "facebook");
    const d = (await drafts.createDraft(A.id, { caption: "pair", accountIds: [fb] })) as { postId: string; version: number };
    const r = await svc.rpc("save_post", { p_user_id: A.id, p_post_id: d.postId, p_expected_version: d.version, p_caption: "pair", p_account_ids: [fb], p_overrides: {}, p_media_ids: [], p_mode: "draft", p_location_id: "123" });
    expect(r.data?.[0]?.result).toBe("ok");
    expect(await loc(d.postId)).toMatchObject({ location_id: null, location_name: null });
  });

  it("duplicate copies the location", async () => {
    const fb = await account(A, "facebook");
    const d = (await drafts.createDraft(A.id, { caption: "dup me", accountIds: [fb], location: HCMC })) as { postId: string };
    const r = await dup.duplicatePost(A.id, d.postId);
    expect(r.ok).toBe(true);
    if (r.ok) expect(await loc(r.postId)).toMatchObject({ location_id: HCMC.id, location_name: HCMC.name });
  });

  it("dispatch payload: location_id only for facebook (non-video) and instagram targets", async () => {
    const fb = await account(A, "facebook");
    const ig = await account(A, "instagram");
    const th = await account(A, "threads");
    const upload = async (ext: string, type: string) => {
      const path = `${A.id}/${randomUUID()}.${ext}`;
      expect((await svc.storage.from("post-media").upload(path, new Blob([JPEG as BlobPart], { type }), { contentType: type })).error).toBeNull();
      return path;
    };
    async function queued(location: boolean, media: "none" | "image" | "video") {
      const p = await svc.from("posts").insert({ user_id: A.id, caption: "payload", ...(location ? { location_id: HCMC.id, location_name: HCMC.name } : {}) }).select("id").single();
      const dispatch = randomUUID();
      if (media !== "none") {
        const path = media === "image" ? await upload("jpg", "image/jpeg") : await upload("mp4", "video/mp4");
        await svc.from("post_media").insert({ user_id: A.id, post_id: p.data!.id, storage_path: path, mime_type: media === "image" ? "image/jpeg" : "video/mp4", media_type: media, position: 0, duration_ms: media === "video" ? 5000 : null });
      }
      await svc.from("post_targets").insert([fb, ig, th].map((a, i) => ({ post_id: p.data!.id, user_id: A.id, social_account_id: a, platform: (["facebook", "instagram", "threads"] as const)[i], status: "queued", due_at: iso(-1000), dispatch_id: dispatch })));
      return claim.claimDispatch(A.id, dispatch);
    }
    const by = (t: Awaited<ReturnType<typeof queued>>) => Object.fromEntries(t.map((x) => [x.platform, x.location_id]));
    expect(by(await queued(true, "image"))).toEqual({ facebook: HCMC.id, instagram: HCMC.id, threads: null });
    expect(by(await queued(true, "video"))).toEqual({ facebook: null, instagram: HCMC.id, threads: null });
    expect(by(await queued(true, "none"))).toEqual({ facebook: HCMC.id, instagram: HCMC.id, threads: null });
    expect(by(await queued(false, "image"))).toEqual({ facebook: null, instagram: null, threads: null });
  });

  it("user tokens: stored encrypted (never plaintext), round-trip, expiry honoured, upsert replaces", async () => {
    const plain = ["fake", randomBytes(8).toString("hex"), "user-token"].join("-");
    await tokens.saveMetaUserToken(A.id, plain, 3600);
    const row = (await svc.from("meta_user_tokens").select("token_enc, key_version, expires_at").eq("user_id", A.id).single()).data!;
    expect(row.token_enc).not.toContain(plain);
    expect(row.key_version).toBe(1);
    expect(await tokens.loadMetaUserToken(A.id)).toBe(plain);
    await svc.from("meta_user_tokens").update({ expires_at: iso(-1000) }).eq("user_id", A.id);
    expect(await tokens.loadMetaUserToken(A.id)).toBeNull();
    await tokens.saveMetaUserToken(A.id, `${plain}-2`, null);
    expect(await tokens.loadMetaUserToken(A.id)).toBe(`${plain}-2`);
    expect(await tokens.loadMetaUserToken(B.id)).toBeNull();
  });

  it("a token encrypted for one user cannot be read as another user's (AAD binding)", async () => {
    await tokens.saveMetaUserToken(A.id, "fake-aad-token", 3600);
    const a = (await svc.from("meta_user_tokens").select("token_enc").eq("user_id", A.id).single()).data!;
    await svc.from("meta_user_tokens").upsert({ user_id: B.id, token_enc: a.token_enc, key_version: 1 });
    expect(await tokens.loadMetaUserToken(B.id)).toBeNull();
    await svc.from("meta_user_tokens").delete().eq("user_id", B.id);
  });

  it("delete my account removes meta_user_tokens (delete_user_data)", async () => {
    const U = await createTestUser("loc-del");
    try {
      await tokens.saveMetaUserToken(U.id, "fake-del-token", 3600);
      expect((await svc.from("meta_user_tokens").select("user_id").eq("user_id", U.id)).data).toHaveLength(1);
      expect((await svc.rpc("delete_user_data", { p_user_id: U.id })).error).toBeNull();
      expect((await svc.from("meta_user_tokens").select("user_id").eq("user_id", U.id)).data).toHaveLength(0);
    } finally {
      await deleteTestUser(U.id);
    }
  });

  it("the re-encrypt script covers meta_user_tokens", async () => {
    const { reencryptAll } = await import("@/lib/security/reencrypt");
    const { createSecretBox } = await import("@/lib/security/secret-box");
    const k1 = randomBytes(32);
    const k2 = randomBytes(32);
    const old = createSecretBox({ currentVersion: 1, keys: { 1: k1 } });
    const next = createSecretBox({ currentVersion: 2, keys: { 1: k1, 2: k2 } });
    const U = await createTestUser("loc-re");
    try {
      await svc.from("meta_user_tokens").upsert({ user_id: U.id, token_enc: old.encrypt("fake-re-token", `meta-user-token:${U.id}`), key_version: 1 });
      const dry = await reencryptAll(svc, next, 2, { apply: false, userId: U.id });
      expect(dry).toMatchObject({ scanned: 1, needed: 1, updated: 0 });
      const done = await reencryptAll(svc, next, 2, { apply: true, userId: U.id });
      expect(done).toMatchObject({ needed: 1, updated: 1, failed: [] });
      const row = (await svc.from("meta_user_tokens").select("token_enc, key_version").eq("user_id", U.id).single()).data!;
      expect(row.key_version).toBe(2);
      expect(next.decrypt(row.token_enc, `meta-user-token:${U.id}`)).toBe("fake-re-token");
    } finally {
      await deleteTestUser(U.id);
    }
  });
});
