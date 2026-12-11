import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEMPLATE_VERSION } from "@/services/n8n/template";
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
const bearer = (s: string) => ({ authorization: `Bearer ${s}` });

describe.skipIf(!up)("Phase 4a integration (media + Instagram)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let media: typeof import("@/services/media/media");
  let accounts: typeof import("@/services/social/accounts");
  let dispatch: typeof import("@/services/publishing/dispatch");
  let create: typeof import("@/services/publishing/create-post");
  let crypto: typeof import("@/lib/security/crypto");
  let jobsRoute: typeof import("@/app/api/internal/jobs/[dispatchId]/route");
  let resultsRoute: typeof import("@/app/api/internal/results/route");
  const cb: Record<string, string> = {};
  const acc: Record<string, string> = {};

  /** Upload a tiny JPEG exactly like the browser does: server-created path/token, direct upload. */
  async function uploadFor(u: TestUser, type = "image/jpeg") {
    const { path, token } = await media.createUploadUrl(u.id);
    const r = await u.client.storage.from("post-media").uploadToSignedUrl(path, token, new Blob([JPEG], { type }), { contentType: type });
    return { path, error: r.error };
  }

  async function seed(u: TestUser, tag: string) {
    const callback = randomBytes(32).toString("base64url");
    cb[tag] = callback;
    expect((await svc.from("n8n_workflows").insert({ user_id: u.id, n8n_workflow_id: "wf", webhook_path: `p-${randomUUID()}`, template_version: TEMPLATE_VERSION })).error).toBeNull();
    expect((await svc.from("n8n_workflow_secrets").insert({
      user_id: u.id,
      webhook_secret_enc: crypto.encryptSecret("wh", `webhook-secret:${u.id}`),
      callback_secret_hash: crypto.sha256Hex(callback),
      callback_secret_enc: crypto.encryptSecret(callback, `callback-secret:${u.id}`),
    })).error).toBeNull();
    const page = { id: `pg-${tag}-${randomUUID()}`, name: `Page ${tag}`, access_token: `PAGE-TOKEN-${tag}`, tasks: [], instagram_business_account_id: `17841${Math.floor(Math.random() * 1e9)}`, instagram_username: `user_${tag}`, instagram_picture_url: null };
    await accounts.connectFacebookPages(u.id, { pages: [page] }, [page.id], [page.instagram_business_account_id!]);
    acc[`fb${tag}`] = (await svc.from("social_accounts").select("id").eq("user_id", u.id).eq("platform", "facebook").single()).data!.id;
    acc[`ig${tag}`] = (await svc.from("social_accounts").select("id").eq("user_id", u.id).eq("platform", "instagram").single()).data!.id;
    return page;
  }

  beforeAll(async () => {
    crypto = await import("@/lib/security/crypto");
    media = await import("@/services/media/media");
    accounts = await import("@/services/social/accounts");
    dispatch = await import("@/services/publishing/dispatch");
    create = await import("@/services/publishing/create-post");
    jobsRoute = await import("@/app/api/internal/jobs/[dispatchId]/route");
    resultsRoute = await import("@/app/api/internal/results/route");
    A = await createTestUser("p4a");
    B = await createTestUser("p4b");
    await seed(A, "A");
    await seed(B, "B");
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) {
      const { data } = await svc.from("post_media").select("storage_path").eq("user_id", u.id);
      if (data?.length) await svc.storage.from("post-media").remove(data.map((d) => d.storage_path));
      await deleteTestUser(u.id);
    }
  });

  it("upload url is scoped to the caller's prefix and finalize validates + records the media", async () => {
    const { path, token, signedUrl } = await media.createUploadUrl(A.id);
    expect(path).toMatch(new RegExp(`^${A.id}/[0-9a-f-]{36}\\.jpg$`));
    expect(token).toBeTruthy();
    expect(signedUrl).toContain("/object/upload/sign/post-media/");
    const up = await uploadFor(A);
    expect(up.error).toBeNull();
    const fin = await media.finalizeMedia(A.id, { path: up.path, width: 1080, height: 1350 });
    const row = await svc.from("post_media").select("*").eq("id", fin.id).single();
    expect(row.data).toMatchObject({ user_id: A.id, post_id: null, mime_type: "image/jpeg", width: 1080, height: 1350, storage_path: up.path });
    expect(row.data!.size_bytes).toBe(JPEG.length);
    // idempotent
    expect((await media.finalizeMedia(A.id, { path: up.path, width: 1080, height: 1350 })).id).toBe(fin.id);
  });

  it("finalize rejects other users' paths, missing objects, non-JPEG uploads and garbage", async () => {
    const up = await uploadFor(A);
    await expect(media.finalizeMedia(B.id, { path: up.path, width: 10, height: 10 })).rejects.toMatchObject({ status: 403 });
    expect((await svc.from("post_media").select("id").eq("storage_path", up.path)).data).toHaveLength(0);
    await expect(media.finalizeMedia(A.id, { path: `${A.id}/${randomUUID()}.jpg`, width: 10, height: 10 })).rejects.toMatchObject({ status: 404 });
    await expect(media.finalizeMedia(A.id, { path: "../x.jpg", width: 10, height: 10 })).rejects.toMatchObject({ status: 400 });
    // the bucket itself refuses PNG
    const png = await uploadFor(A, "image/png");
    expect(png.error).not.toBeNull();
  });

  it("delete removes object + row, only for the owner and only for unpublished posts", async () => {
    const up = await uploadFor(A);
    const fin = await media.finalizeMedia(A.id, { path: up.path, width: 100, height: 100 });
    await expect(media.deleteMedia(B.id, fin.id)).rejects.toMatchObject({ status: 404 });
    await media.deleteMedia(A.id, fin.id);
    expect((await svc.from("post_media").select("id").eq("id", fin.id)).data).toHaveLength(0);
    expect((await svc.storage.from("post-media").download(up.path)).error).not.toBeNull();

    const up2 = await uploadFor(A);
    const fin2 = await media.finalizeMedia(A.id, { path: up2.path, width: 100, height: 100 });
    const post = await svc.from("posts").insert({ user_id: A.id, caption: "pub", status: "published" }).select().single();
    await svc.from("post_media").update({ post_id: post.data!.id }).eq("id", fin2.id);
    await expect(media.deleteMedia(A.id, fin2.id)).rejects.toMatchObject({ status: 409 });
  });

  async function publishedWithMedia(u: TestUser, accountIds: string[], tag: string) {
    const up = await uploadFor(u);
    const fin = await media.finalizeMedia(u.id, { path: up.path, width: 1080, height: 1080 });
    const out = await create.createAndPublishPost(u.id, { caption: `caption ${tag}`, accountIds, mediaId: fin.id }, async () => ({ ok: true }));
    expect(out.ok).toBe(true);
    const targets = await svc.from("post_targets").select("dispatch_id, id, platform").eq("post_id", (out as { postId: string }).postId);
    return { postId: (out as { postId: string }).postId, dispatchId: targets.data![0].dispatch_id!, targets: targets.data!, path: up.path };
  }

  it("jobs payload carries signed media URLs (created at claim time) only for the caller's media", async () => {
    const p = await publishedWithMedia(A, [acc.fbA, acc.igA], "A");
    // a media row owned by someone else attached to A's post must never be signed for A
    const upB = await uploadFor(B);
    await svc.from("post_media").insert({ user_id: B.id, post_id: p.postId, storage_path: upB.path, mime_type: "image/jpeg", position: 1 });
    const res = await jobsRoute.GET(new Request("http://x", { headers: bearer(cb.A) }), { params: Promise.resolve({ dispatchId: p.dispatchId }) });
    const body = await res.json();
    expect(body.targets).toHaveLength(2);
    for (const t of body.targets) {
      expect(t.media).toHaveLength(1);
      expect(t.media[0]).toMatchObject({ type: "image" });
      expect(t.media[0].url).toContain(p.path);
      expect(t.media[0].url).not.toContain(upB.path);
      expect(t.caption).toBe("caption A");
      expect(t).toHaveProperty("platform_container_id", null);
    }
    const img = await fetch(body.targets[0].media[0].url);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toContain("image/jpeg");
    // B's secret gets nothing for A's dispatch
    const stolen = await (await jobsRoute.GET(new Request("http://x", { headers: bearer(cb.B) }), { params: Promise.resolve({ dispatchId: p.dispatchId }) })).json();
    expect(stolen.targets).toEqual([]);
  });

  it("Instagram without an image is rejected before dispatch and never reaches n8n", async () => {
    let called = 0;
    const r = await create.createAndPublishPost(A.id, { caption: "no image", accountIds: [acc.igA, acc.fbA], mediaId: null }, async () => (called++, { ok: true }));
    expect(r).toMatchObject({ ok: false, error: "Instagram needs at least one image or video." });
    expect(called).toBe(0);

    // even a queued target that slipped through is failed in dispatch, without calling n8n
    const post = await svc.from("posts").insert({ user_id: A.id, caption: "slipped" }).select().single();
    const dispatchId = randomUUID();
    const t = await svc.from("post_targets").insert({ post_id: post.data!.id, user_id: A.id, social_account_id: acc.igA, platform: "instagram", status: "queued", due_at: new Date().toISOString(), dispatch_id: dispatchId }).select().single();
    let fetched = 0;
    const res = await dispatch.dispatchToN8n(A.id, dispatchId, (async () => (fetched++, new Response("{}"))) as unknown as typeof fetch);
    expect(res).toEqual({ ok: true });
    expect(fetched).toBe(0);
    expect((await svc.from("post_targets").select("status, last_error").eq("id", t.data!.id).single()).data).toMatchObject({ status: "failed", last_error: "Instagram needs at least one image or video." });
    expect((await svc.from("posts").select("status").eq("id", post.data!.id).single()).data!.status).toBe("failed");
  });

  it("also rejects caption rule violations and foreign / used media", async () => {
    const up = await uploadFor(A);
    const fin = await media.finalizeMedia(A.id, { path: up.path, width: 1080, height: 1080 });
    const long = await create.createAndPublishPost(A.id, { caption: "x".repeat(2300), accountIds: [acc.igA], mediaId: fin.id }, async () => ({ ok: true }));
    expect(long).toMatchObject({ ok: false });
    expect((long as { error: string }).error).toMatch(/2200/);
    const foreign = await create.createAndPublishPost(B.id, { caption: "steal", accountIds: [acc.fbB], mediaId: fin.id }, async () => ({ ok: true }));
    expect(foreign).toMatchObject({ ok: false });
    const wrongAcct = await create.createAndPublishPost(B.id, { caption: "x", accountIds: [acc.fbA], mediaId: null }, async () => ({ ok: true }));
    expect(wrongAcct).toMatchObject({ ok: false });
  });

  it("Instagram account is saved with the Page token as its secret and linked to its parent Page; disconnecting the Page disconnects it", async () => {
    const ig = (await svc.from("social_accounts").select("*").eq("id", acc.igA).single()).data!;
    expect(ig).toMatchObject({ platform: "instagram", status: "active", display_name: "@user_A" });
    const meta = ig.metadata as { parent_page_id: string };
    const fbRow = (await svc.from("social_accounts").select("platform_account_id").eq("id", acc.fbA).single()).data!;
    expect(meta.parent_page_id).toBe(fbRow.platform_account_id);
    const sec = await svc.from("social_account_secrets").select("access_token_enc").eq("social_account_id", acc.igA).single();
    expect(crypto.decryptSecret(sec.data!.access_token_enc, `social-account:${acc.igA}`)).toBe("PAGE-TOKEN-A");
    expect(sec.data!.access_token_enc).not.toContain("PAGE-TOKEN");

    // reconnecting the Page with a new token refreshes the IG copy
    const pageId = fbRow.platform_account_id;
    await accounts.connectFacebookPages(A.id, { pages: [{ id: pageId, name: "Page A", access_token: "PAGE-TOKEN-A2", tasks: [], instagram_business_account_id: null }] }, [pageId]);
    const sec2 = await svc.from("social_account_secrets").select("access_token_enc").eq("social_account_id", acc.igA).single();
    expect(crypto.decryptSecret(sec2.data!.access_token_enc, `social-account:${acc.igA}`)).toBe("PAGE-TOKEN-A2");

    // users cannot read secrets
    expect((await A.client.from("social_account_secrets").select("*")).data ?? []).toEqual([]);

    expect(await accounts.disconnectAccount(B.id, acc.fbB)).toEqual({ alsoDisconnected: 1 });
    expect((await svc.from("social_accounts").select("status").eq("id", acc.igB).single()).data!.status).toBe("disconnected");
    expect((await svc.from("social_account_secrets").select("*").eq("social_account_id", acc.igB)).data).toHaveLength(0);
  });

  it("results store the container id on success and on failure, and map Instagram errors", async () => {
    const p = await publishedWithMedia(A, [acc.igA], "R");
    await jobsRoute.GET(new Request("http://x", { headers: bearer(cb.A) }), { params: Promise.resolve({ dispatchId: p.dispatchId }) });
    const t = p.targets[0].id;
    const post = (body: unknown) => resultsRoute.POST(new Request("http://x", { method: "POST", headers: { ...bearer(cb.A), "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect((await (await post({ execution_id: "e1", results: [{ target_id: t, status: "published", platform_container_id: "cont-1", platform_post_id: "media-1", permalink: "https://www.instagram.com/p/abc/" }] })).json()).results[0].applied).toBe(true);
    expect((await svc.from("post_targets").select("status, platform_container_id, platform_post_id, platform_post_url").eq("id", t).single()).data).toEqual({
      status: "published", platform_container_id: "cont-1", platform_post_id: "media-1", platform_post_url: "https://www.instagram.com/p/abc/",
    });

    // failure keeps the container id + friendly message
    const p2 = await publishedWithMedia(A, [acc.igA], "R2");
    await jobsRoute.GET(new Request("http://x", { headers: bearer(cb.A) }), { params: Promise.resolve({ dispatchId: p2.dispatchId }) });
    await post({ results: [{ target_id: p2.targets[0].id, status: "failed", platform_container_id: "cont-2", error: { message: "limit", code: 9, error_subcode: 2207042 } }] });
    const f = (await svc.from("post_targets").select("status, platform_container_id, last_error").eq("id", p2.targets[0].id).single()).data!;
    expect(f).toMatchObject({ status: "failed", platform_container_id: "cont-2" });
    expect(f.last_error).toMatch(/daily publishing limit/);

    // token error -> needs_reconnect on the Instagram account
    const p3 = await publishedWithMedia(A, [acc.igA], "R3");
    await jobsRoute.GET(new Request("http://x", { headers: bearer(cb.A) }), { params: Promise.resolve({ dispatchId: p3.dispatchId }) });
    await post({ results: [{ target_id: p3.targets[0].id, status: "failed", error: { message: "Error validating access token", code: 190 } }] });
    expect((await svc.from("social_accounts").select("status").eq("id", acc.igA).single()).data!.status).toBe("needs_reconnect");
  });
});
