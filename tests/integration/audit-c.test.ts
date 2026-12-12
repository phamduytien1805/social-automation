import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, ANON_KEY, createTestUser, deleteTestUser, SERVICE_KEY, stackIsUp, URL_, type TestUser } from "../rls/helpers";
import { ilikeOrFilter } from "@/lib/search";

const up = await stackIsUp();
if (!up) console.warn("\n[integration] SKIPPED audit-c: local Supabase is not reachable.\n");

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  APP_BASE_URL: "http://127.0.0.1:3001",
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0xff, 0xd9]);

describe.skipIf(!up)("Audit fixes C integration (local Supabase)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let dup: typeof import("@/services/publishing/duplicate");

  async function account(u: TestUser, platform: "facebook" | "instagram" | "threads" = "facebook", status = "active") {
    const r = await svc.from("social_accounts").insert({ user_id: u.id, platform, platform_account_id: `t-${randomUUID()}`, display_name: `${platform} acct`, status }).select("id").single();
    expect(r.error).toBeNull();
    return r.data!.id;
  }
  async function upload(u: TestUser) {
    const path = `${u.id}/${randomUUID()}.jpg`;
    expect((await svc.storage.from("post-media").upload(path, new Blob([JPEG as BlobPart], { type: "image/jpeg" }), { contentType: "image/jpeg" })).error).toBeNull();
    return path;
  }
  const exists = async (path: string) => !(await svc.storage.from("post-media").download(path)).error;

  beforeAll(async () => {
    dup = await import("@/services/publishing/duplicate");
    A = await createTestUser("audc-a");
    B = await createTestUser("audc-b");
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  describe("ai_usage", () => {
    it("is invisible and unwritable for users; the reserve RPC is service-role only", async () => {
      await svc.from("ai_usage").insert({ user_id: A.id, action: "rewrite" });
      const sel = await A.client.from("ai_usage").select("*");
      expect(sel.error !== null || (sel.data ?? []).length === 0).toBe(true);
      expect((await A.client.from("ai_usage").insert({ user_id: A.id, action: "rewrite" })).error).not.toBeNull();
      expect((await A.client.rpc("ai_usage_reserve", { p_user_id: A.id, p_action: "rewrite", p_limit: 30 })).error).not.toBeNull();
    });
    it("enforces the hourly limit per user, ignores older rows, and records tokens", async () => {
      const first = await svc.rpc("ai_usage_reserve", { p_user_id: B.id, p_action: "generate", p_limit: 2 });
      const second = await svc.rpc("ai_usage_reserve", { p_user_id: B.id, p_action: "rewrite", p_limit: 2 });
      const third = await svc.rpc("ai_usage_reserve", { p_user_id: B.id, p_action: "rewrite", p_limit: 2 });
      expect(first.data).toBeTruthy();
      expect(second.data).toBeTruthy();
      expect(third.data).toBeNull();
      // another user is unaffected
      expect((await svc.rpc("ai_usage_reserve", { p_user_id: A.id, p_action: "adapt", p_limit: 2 })).data).toBeTruthy();
      expect((await svc.from("ai_usage").update({ input_tokens: 10, output_tokens: 5 }).eq("id", first.data as string)).error).toBeNull();
      // rows older than an hour no longer count
      await svc.from("ai_usage").update({ created_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }).eq("user_id", B.id);
      expect((await svc.rpc("ai_usage_reserve", { p_user_id: B.id, p_action: "hashtags", p_limit: 2 })).data).toBeTruthy();
    });
    it("parallel reservations never exceed the limit", async () => {
      const C = await createTestUser("audc-c");
      try {
        const rs = await Promise.all(Array.from({ length: 8 }, () => svc.rpc("ai_usage_reserve", { p_user_id: C.id, p_action: "rewrite", p_limit: 3 })));
        expect(rs.filter((r) => r.data).length).toBe(3);
      } finally {
        await deleteTestUser(C.id);
      }
    });
  });

  describe("duplicate post", () => {
    it("creates a new draft with caption, title, overrides, accounts and COPIED media (separate objects)", async () => {
      const fb = await account(A, "facebook");
      const th = await account(A, "threads");
      const gone = await account(A, "instagram", "needs_reconnect");
      const p = await svc.from("posts").insert({ user_id: A.id, caption: "Original caption", title: "My title", status: "published" }).select("id").single();
      await svc.from("post_targets").insert([
        { post_id: p.data!.id, user_id: A.id, social_account_id: fb, platform: "facebook", status: "published", caption_override: "FB only" },
        { post_id: p.data!.id, user_id: A.id, social_account_id: th, platform: "threads", status: "published" },
        { post_id: p.data!.id, user_id: A.id, social_account_id: gone, platform: "instagram", status: "published" },
      ]);
      const src = await upload(A);
      await svc.from("post_media").insert({ user_id: A.id, post_id: p.data!.id, storage_path: src, mime_type: "image/jpeg", media_type: "image", size_bytes: JPEG.length, width: 800, height: 800, position: 0 });

      const r = await dup.duplicatePost(A.id, p.data!.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.skippedAccounts).toBe(1);
      expect(r.postId).not.toBe(p.data!.id);

      const np = (await svc.from("posts").select("caption, title, status").eq("id", r.postId).single()).data!;
      expect(np).toEqual({ caption: "Original caption", title: "My title", status: "draft" });
      const targets = (await svc.from("post_targets").select("platform, status, caption_override, social_account_id").eq("post_id", r.postId)).data!;
      expect(targets.map((t) => t.platform).sort()).toEqual(["facebook", "threads"]);
      expect(targets.every((t) => t.status === "pending")).toBe(true);
      expect(targets.find((t) => t.platform === "facebook")?.caption_override).toBe("FB only");

      const media = (await svc.from("post_media").select("storage_path, width, height, mime_type").eq("post_id", r.postId)).data!;
      expect(media).toHaveLength(1);
      expect(media[0].storage_path).not.toBe(src);
      expect(media[0].storage_path.startsWith(`${A.id}/`)).toBe(true);
      expect(await exists(media[0].storage_path)).toBe(true);
      expect(media[0]).toMatchObject({ width: 800, height: 800, mime_type: "image/jpeg" });

      // Deleting the original post (and its object) must not touch the copy.
      await svc.storage.from("post-media").remove([src]);
      await svc.from("posts").delete().eq("id", p.data!.id);
      expect(await exists(media[0].storage_path)).toBe(true);
      expect((await svc.from("post_media").select("id").eq("post_id", r.postId)).data).toHaveLength(1);
    });
    it("refuses another user's post and a post whose accounts are all gone", async () => {
      const acc = await account(A, "facebook");
      const p = await svc.from("posts").insert({ user_id: A.id, caption: "mine" }).select("id").single();
      await svc.from("post_targets").insert({ post_id: p.data!.id, user_id: A.id, social_account_id: acc, platform: "facebook", status: "pending" });
      expect(await dup.duplicatePost(B.id, p.data!.id)).toMatchObject({ ok: false });
      await svc.from("social_accounts").update({ status: "disconnected" }).eq("id", acc);
      expect(await dup.duplicatePost(A.id, p.data!.id)).toMatchObject({ ok: false, error: expect.stringMatching(/connected/) });
    });
    it("rolls back copied media when a source object is missing", async () => {
      const acc = await account(A, "threads");
      const p = await svc.from("posts").insert({ user_id: A.id, caption: "broken media" }).select("id").single();
      await svc.from("post_targets").insert({ post_id: p.data!.id, user_id: A.id, social_account_id: acc, platform: "threads", status: "pending" });
      await svc.from("post_media").insert({ user_id: A.id, post_id: p.data!.id, storage_path: `${A.id}/${randomUUID()}.jpg`, mime_type: "image/jpeg", media_type: "image", size_bytes: 10, position: 0 });
      const before = (await svc.from("post_media").select("id", { count: "exact", head: true }).eq("user_id", A.id)).count;
      expect(await dup.duplicatePost(A.id, p.data!.id)).toMatchObject({ ok: false });
      expect((await svc.from("post_media").select("id", { count: "exact", head: true }).eq("user_id", A.id)).count).toBe(before);
      expect((await svc.from("posts").select("id").eq("user_id", A.id).eq("caption", "broken media")).data).toHaveLength(1);
    });
  });

  describe("search filters through PostgREST", () => {
    it("matches wildcards and PostgREST-special characters literally, scoped to the user (RLS)", async () => {
      const mk = (u: TestUser, caption: string, title: string | null = null) => svc.from("posts").insert({ user_id: u.id, caption, title }).select("id").single();
      const lit = await mk(A, "Sale 50% off, today (limited) \"quoted\" a_b");
      const wild = await mk(A, "Sale 50X off");
      const other = await mk(B, "Sale 50% off, today (limited) \"quoted\" a_b");
      const search = async (q: string) => {
        const or = ilikeOrFilter(["title", "caption"], q)!;
        const r = await A.client.from("posts").select("id").or(or);
        expect(r.error).toBeNull();
        return (r.data ?? []).map((x) => x.id);
      };
      expect(await search("50% off")).toEqual([lit.data!.id]); // % is literal, not a wildcard
      expect(await search("a_b")).toEqual([lit.data!.id]); // _ is literal
      expect(await search("today (limited)")).toEqual([lit.data!.id]);
      expect(await search('"quoted"')).toEqual([lit.data!.id]);
      expect(await search("off, today")).toEqual([lit.data!.id]);
      expect((await search("SALE")).sort()).toEqual([lit.data!.id, wild.data!.id].sort()); // case-insensitive
      expect(await search("50")).not.toContain(other.data!.id);
    });
    it("history search + date range filter attempts by their post, and the platform alias filter keeps all targets", async () => {
      const acc = await account(A, "facebook");
      const mkAttempt = async (caption: string, startedAgoH: number) => {
        const p = await svc.from("posts").insert({ user_id: A.id, caption }).select("id").single();
        const t = await svc.from("post_targets").insert({ post_id: p.data!.id, user_id: A.id, social_account_id: acc, platform: "facebook", status: "published" }).select("id").single();
        const at = await svc.from("publish_attempts").insert({ target_id: t.data!.id, user_id: A.id, outcome: "success", started_at: new Date(Date.now() - startedAgoH * 3_600_000).toISOString() }).select("id").single();
        expect(at.error).toBeNull();
        return { post: p.data!.id, attempt: at.data!.id };
      };
      const x = await mkAttempt("zebra launch 100% done", 1);
      const y = await mkAttempt("giraffe launch", 100);
      const query = (q: string, fromIso?: string) => {
        let b = A.client.from("publish_attempts").select("id, post_targets!inner(platform, post_id, posts!inner(id, title, caption))");
        const or = ilikeOrFilter(["title", "caption"], q);
        if (or) b = b.or(or, { referencedTable: "post_targets.posts" });
        if (fromIso) b = b.gte("started_at", fromIso);
        return b;
      };
      const ids = async (b: ReturnType<typeof query>) => {
        const r = await b;
        expect(r.error).toBeNull();
        return (r.data ?? []).map((a) => a.id);
      };
      expect(await ids(query("zebra"))).toEqual([x.attempt]);
      expect(await ids(query("100%"))).toEqual([x.attempt]);
      expect((await ids(query("launch"))).sort()).toEqual([x.attempt, y.attempt].sort());
      expect(await ids(query("launch", new Date(Date.now() - 24 * 3_600_000).toISOString()))).toEqual([x.attempt]);

      const r = await A.client
        .from("posts")
        .select("id, post_targets(id, platform), platform_match:post_targets!inner(platform)")
        .eq("platform_match.platform", "facebook")
        .eq("id", x.post);
      expect(r.error).toBeNull();
      expect(r.data).toHaveLength(1);
      const none = await A.client.from("posts").select("id, platform_match:post_targets!inner(platform)").eq("platform_match.platform", "threads").eq("id", x.post);
      expect(none.data).toHaveLength(0);
    });
  });
});
