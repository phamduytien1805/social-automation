import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, createTestUser, deleteTestUser, stackIsUp, type TestUser } from "./helpers";

const up = await stackIsUp();
if (!up) {
  console.warn(
    "\n[rls] SKIPPED: local Supabase is not reachable at NEXT_PUBLIC_SUPABASE_URL (default http://127.0.0.1:54321).\n" +
      "      Start Docker, then run `pnpm supabase start` and re-run `pnpm test:rls`.\n",
  );
}

const noRows = (res: { data: unknown }) => expect(Array.isArray(res.data) ? res.data : res.data ? [res.data] : []).toHaveLength(0);

describe.skipIf(!up)("RLS isolation (local Supabase)", () => {
  let A: TestUser;
  let B: TestUser;
  const ids = {} as Record<string, string>;
  const svc = admin();

  beforeAll(async () => {
    A = await createTestUser("a", { full_name: "Alice A" });
    B = await createTestUser("b", { name: "Bob B" });

    const seed = async (u: TestUser, tag: string) => {
      const acc = await svc.from("social_accounts")
        .insert({ user_id: u.id, platform: "facebook", platform_account_id: `page-${tag}`, display_name: `Page ${tag}` })
        .select().single();
      expect(acc.error).toBeNull();
      ids[`acc${tag}`] = acc.data!.id;
      expect((await svc.from("social_account_secrets").insert({ social_account_id: acc.data!.id, user_id: u.id, access_token_enc: "v1:x:y:z" })).error).toBeNull();
      expect((await svc.from("n8n_workflows").insert({ user_id: u.id, n8n_workflow_id: `wf-${tag}`, webhook_path: `hook-${tag}-${u.id}` })).error).toBeNull();
      expect((await svc.from("n8n_workflow_secrets").insert({ user_id: u.id, webhook_secret_enc: "e", callback_secret_hash: `h-${u.id}`, callback_secret_enc: "e" })).error).toBeNull();
      expect((await svc.from("n8n_credentials").insert({ user_id: u.id, social_account_id: acc.data!.id, n8n_credential_id: `cred-${tag}` })).error).toBeNull();
      const post = await svc.from("posts").insert({ user_id: u.id, title: `post ${tag}`, caption: "hi" }).select().single();
      expect(post.error).toBeNull();
      ids[`post${tag}`] = post.data!.id;
      const t = await svc.from("post_targets")
        .insert({ post_id: post.data!.id, user_id: u.id, social_account_id: acc.data!.id, platform: "facebook" }).select().single();
      expect(t.error).toBeNull();
      ids[`target${tag}`] = t.data!.id;
      expect((await svc.from("publish_attempts").insert({ target_id: t.data!.id, user_id: u.id })).error).toBeNull();
      expect((await svc.from("post_media").insert({ post_id: post.data!.id, user_id: u.id, storage_path: `${u.id}/a.jpg`, mime_type: "image/jpeg" })).error).toBeNull();
    };
    await seed(A, "A");
    await seed(B, "B");
  });

  afterAll(async () => {
    if (A) await deleteTestUser(A.id);
    if (B) await deleteTestUser(B.id);
  });

  it("auto-creates profiles (and user_config) via trigger, filling full_name from metadata", async () => {
    const a = await svc.from("profiles").select().eq("id", A.id).single();
    expect(a.data?.full_name).toBe("Alice A");
    expect(a.data?.email).toBe(A.email);
    const b = await svc.from("profiles").select().eq("id", B.id).single();
    expect(b.data?.full_name).toBe("Bob B"); // falls back to `name` (Facebook provides it)
    expect((await svc.from("user_config").select().eq("user_id", A.id)).data).toHaveLength(1);
  });

  it("users read only their own profile and can edit full_name only", async () => {
    const own = await A.client.from("profiles").select();
    expect(own.data?.map((p) => p.id)).toEqual([A.id]);

    const upd = await A.client.from("profiles").update({ full_name: "Alice 2" }).eq("id", A.id).select();
    expect(upd.error).toBeNull();
    expect(upd.data?.[0]?.full_name).toBe("Alice 2");

    const other = await A.client.from("profiles").update({ full_name: "pwned" }).eq("id", B.id).select();
    expect(other.data ?? []).toHaveLength(0);
    expect((await svc.from("profiles").select().eq("id", B.id).single()).data?.full_name).toBe("Bob B");

    const email = await A.client.from("profiles").update({ email: "x@y.z" }).eq("id", A.id);
    expect(email.error).not.toBeNull(); // no column grant

    expect((await A.client.from("profiles").insert({ id: B.id })).error).not.toBeNull();
    expect((await A.client.from("profiles").delete().eq("id", A.id).select()).data ?? []).toHaveLength(0);
  });

  it("anon role can read nothing", async () => {
    for (const t of ["posts", "profiles", "social_accounts", "post_targets", "publish_attempts"] as const) {
      const r = await anon().from(t).select();
      expect(r.data ?? []).toHaveLength(0);
    }
  });

  describe("cross-user access", () => {
    it("A sees only own posts, social_accounts, post_targets, publish_attempts, post_media", async () => {
      for (const t of ["posts", "social_accounts", "post_targets", "publish_attempts", "post_media"] as const) {
        const r = await A.client.from(t).select();
        expect(r.error).toBeNull();
        expect(r.data).toHaveLength(1);
        expect((r.data![0] as { user_id: string }).user_id).toBe(A.id);
      }
      noRows(await A.client.from("posts").select().eq("id", ids.postB));
      noRows(await A.client.from("social_accounts").select().eq("id", ids.accB));
      noRows(await A.client.from("post_targets").select().eq("id", ids.targetB));
    });

    it("A cannot update or delete B's posts", async () => {
      const upd = await A.client.from("posts").update({ title: "hacked" }).eq("id", ids.postB).select();
      expect(upd.data ?? []).toHaveLength(0);
      const del = await A.client.from("posts").delete().eq("id", ids.postB).select();
      expect(del.data ?? []).toHaveLength(0);
      const still = await svc.from("posts").select().eq("id", ids.postB).single();
      expect(still.data?.title).toBe("post B");
    });

    it("A cannot write social_accounts at all (select-only)", async () => {
      expect((await A.client.from("social_accounts").insert({ user_id: A.id, platform: "facebook", platform_account_id: "x" })).error).not.toBeNull();
      expect((await A.client.from("social_accounts").update({ display_name: "x" }).eq("id", ids.accA)).error).not.toBeNull();
      expect((await A.client.from("social_accounts").update({ display_name: "x" }).eq("id", ids.accB)).error).not.toBeNull();
      expect((await A.client.from("social_accounts").delete().eq("id", ids.accA)).error).not.toBeNull();
      expect((await svc.from("social_accounts").select().eq("id", ids.accA)).data).toHaveLength(1);
    });

    it("A cannot create posts or media owned by / attached to B", async () => {
      expect((await A.client.from("posts").insert({ user_id: B.id, title: "spoof" })).error).not.toBeNull();
      const media = await A.client.from("post_media")
        .insert({ post_id: ids.postB, user_id: A.id, storage_path: `${A.id}/x.jpg`, mime_type: "image/jpeg" });
      expect(media.error).not.toBeNull();
    });

    it("A cannot update/delete B's post_targets or publish_attempts", async () => {
      const upd = await A.client.from("post_targets").update({ caption_override: "x" }).eq("id", ids.targetB);
      expect(upd.error).not.toBeNull();
      const del = await A.client.from("post_targets").delete().eq("id", ids.targetB).select();
      expect(del.data ?? []).toHaveLength(0);
      expect((await A.client.from("publish_attempts").insert({ target_id: ids.targetA, user_id: A.id })).error).not.toBeNull();
      expect((await svc.from("post_targets").select().eq("id", ids.targetB)).data).toHaveLength(1);
    });
  });

  describe("secrets and n8n tables are service-role only", () => {
    for (const t of ["social_account_secrets", "n8n_workflow_secrets", "n8n_credentials", "n8n_workflows"] as const) {
      it(`${t}: users and anon get 0 rows and cannot write`, async () => {
        for (const client of [A.client, B.client, anon()]) {
          noRows(await client.from(t).select());
        }
        expect((await A.client.from(t).insert({} as never)).error).not.toBeNull();
        expect((await A.client.from(t).delete().not("user_id", "is", null).select()).data ?? []).toHaveLength(0);
        expect((await svc.from(t).select()).data!.length).toBeGreaterThanOrEqual(2); // data really exists
      });
    }

    it("user_config is read-only", async () => {
      expect((await A.client.from("user_config").select()).data).toHaveLength(1);
      expect((await A.client.from("user_config").update({ config: { x: 1 } }).eq("user_id", A.id)).error).not.toBeNull();
    });
  });

  describe("post_targets write rules", () => {
    it("users cannot update status (or anything else) on their own targets", async () => {
      const r = await A.client.from("post_targets").update({ status: "published" }).eq("id", ids.targetA).select();
      expect(r.error).not.toBeNull();
      const row = await svc.from("post_targets").select().eq("id", ids.targetA).single();
      expect(row.data?.status).toBe("pending");
    });

    it("users can add/remove targets only while the post is a draft, and only for their own accounts", async () => {
      const post = await A.client.from("posts").insert({ user_id: A.id, title: "draft" }).select().single();
      expect(post.error).toBeNull();
      const pid = post.data!.id;

      const own = await A.client.from("post_targets")
        .insert({ post_id: pid, user_id: A.id, social_account_id: ids.accA, platform: "facebook" }).select().single();
      expect(own.error).toBeNull();

      const foreignAcc = await A.client.from("post_targets")
        .insert({ post_id: pid, user_id: A.id, social_account_id: ids.accB, platform: "facebook" });
      expect(foreignAcc.error).not.toBeNull();

      const nonPending = await A.client.from("post_targets")
        .insert({ post_id: pid, user_id: A.id, social_account_id: ids.accA, platform: "facebook", status: "published" });
      expect(nonPending.error).not.toBeNull();

      // B cannot attach targets to A's draft post
      const bOnA = await B.client.from("post_targets")
        .insert({ post_id: pid, user_id: B.id, social_account_id: ids.accB, platform: "facebook" });
      expect(bOnA.error).not.toBeNull();

      // once scheduled, no more inserts/deletes
      await svc.from("posts").update({ status: "scheduled" }).eq("id", pid);
      const del = await A.client.from("post_targets").delete().eq("id", own.data!.id).select();
      expect(del.data ?? []).toHaveLength(0);
      expect((await svc.from("post_targets").select().eq("id", own.data!.id)).data).toHaveLength(1);
      await svc.from("posts").update({ status: "draft" }).eq("id", pid);
      const del2 = await A.client.from("post_targets").delete().eq("id", own.data!.id).select();
      expect(del2.data).toHaveLength(1);
    });
  });

  describe("n8n reconcile lock RPCs", () => {
    it("are service-role only; the lease is exclusive and releasable", async () => {
      const uid = A.id;
      expect((await A.client.rpc("acquire_n8n_reconcile_lock", { p_user_id: uid })).error).not.toBeNull();
      expect((await anon().rpc("acquire_n8n_reconcile_lock", { p_user_id: uid })).error).not.toBeNull();
      expect((await A.client.rpc("release_n8n_reconcile_lock", { p_user_id: uid, p_token: randomUUID() })).error).not.toBeNull();
      const t1 = await svc.rpc("acquire_n8n_reconcile_lock", { p_user_id: uid, p_ttl_seconds: 60 });
      expect(t1.data).toBeTruthy();
      expect((await svc.rpc("acquire_n8n_reconcile_lock", { p_user_id: uid, p_ttl_seconds: 60 })).data).toBeNull();
      await svc.rpc("release_n8n_reconcile_lock", { p_user_id: uid, p_token: randomUUID() }); // wrong token: no effect
      expect((await svc.rpc("acquire_n8n_reconcile_lock", { p_user_id: uid, p_ttl_seconds: 60 })).data).toBeNull();
      await svc.rpc("release_n8n_reconcile_lock", { p_user_id: uid, p_token: t1.data! });
      const t2 = await svc.rpc("acquire_n8n_reconcile_lock", { p_user_id: uid, p_ttl_seconds: 60 });
      expect(t2.data).toBeTruthy();
      await svc.rpc("release_n8n_reconcile_lock", { p_user_id: uid, p_token: t2.data! });
      await svc.from("n8n_workflows").delete().eq("user_id", uid);
    });
  });

  describe("recompute_post_status", () => {
    it("is not callable by anon/authenticated", async () => {
      expect((await A.client.rpc("recompute_post_status", { p_post_id: ids.postA })).error).not.toBeNull();
      expect((await anon().rpc("recompute_post_status", { p_post_id: ids.postA })).error).not.toBeNull();
    });

    it("derives post status from targets (service role)", async () => {
      const mk = async (status: string) => {
        const post = await svc.from("posts").insert({ user_id: A.id, title: status, status: "scheduled" }).select().single();
        const pid = post.data!.id;
        const acc2 = await svc.from("social_accounts")
          .insert({ user_id: A.id, platform: "threads", platform_account_id: `t-${pid}` }).select().single();
        return { pid, accs: [ids.accA, acc2.data!.id] as const, status };
      };
      const setTargets = async (pid: string, accs: readonly string[], statuses: string[]) => {
        await svc.from("post_targets").delete().eq("post_id", pid);
        const rows = accs.map((acc, i) => ({
          post_id: pid, user_id: A.id, social_account_id: acc, platform: i === 0 ? "facebook" : "threads",
          status: statuses[i] as "pending", published_at: statuses[i] === "published" ? new Date().toISOString() : null,
        }));
        expect((await svc.from("post_targets").insert(rows)).error).toBeNull();
        return (await svc.rpc("recompute_post_status", { p_post_id: pid })).data;
      };
      const { pid, accs } = await mk("x");
      expect(await setTargets(pid, accs, ["published", "published"])).toBe("published");
      expect(await setTargets(pid, accs, ["published", "failed"])).toBe("partially_published");
      expect(await setTargets(pid, accs, ["failed", "unknown"])).toBe("failed");
      expect(await setTargets(pid, accs, ["publishing", "published"])).toBe("processing");
      expect(await setTargets(pid, accs, ["pending", "published"])).toBe("scheduled");
      expect(await setTargets(pid, accs, ["cancelled", "cancelled"])).toBe("cancelled");
      expect((await svc.from("posts").select("status").eq("id", pid).single()).data?.status).toBe("cancelled");
    });
  });

  describe("phase 4a media", () => {
    it("post_media may be unattached (post_id null) for the owner, but not attached to someone else's post", async () => {
      const own = await A.client.from("post_media").insert({ post_id: null, user_id: A.id, storage_path: `${A.id}/p4a-${Date.now()}.jpg`, mime_type: "image/jpeg" }).select().single();
      expect(own.error).toBeNull();
      expect((await B.client.from("post_media").select("id").eq("id", own.data!.id)).data).toHaveLength(0);
      const hijack = await B.client.from("post_media").update({ post_id: ids.postA }).eq("id", own.data!.id).select();
      expect(hijack.data ?? []).toHaveLength(0);
      const foreignPost = await B.client.from("post_media").insert({ post_id: ids.postA, user_id: B.id, storage_path: `${B.id}/p4a-${Date.now()}.jpg`, mime_type: "image/jpeg" });
      expect(foreignPost.error).not.toBeNull();
      const asOther = await B.client.from("post_media").insert({ post_id: null, user_id: A.id, storage_path: `${A.id}/p4a-x-${Date.now()}.jpg`, mime_type: "image/jpeg" });
      expect(asOther.error).not.toBeNull();
    });

    it("bucket accepts JPEG + MP4/MOV, max 50 MiB (images capped at 8 MiB in the app)", async () => {
      const b = await svc.storage.getBucket("post-media");
      expect([...(b.data?.allowed_mime_types ?? [])].sort()).toEqual(["image/jpeg", "video/mp4", "video/quicktime"]);
      expect(Number(b.data?.file_size_limit)).toBe(50 * 1024 * 1024);
    });

    it("claim_dispatch stays service-role only", async () => {
      const r = await A.client.rpc("claim_dispatch", { p_user_id: A.id, p_dispatch_id: "00000000-0000-4000-8000-000000000000" });
      expect(r.error).not.toBeNull();
    });
  });

  describe("storage bucket post-media", () => {
    const body = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" });

    it("is private", async () => {
      const b = await svc.storage.getBucket("post-media");
      expect(b.data?.public).toBe(false);
    });

    it("users can use their own prefix only", async () => {
      const mine = `${A.id}/rls-${Date.now()}.jpg`;
      const up = await A.client.storage.from("post-media").upload(mine, body, { contentType: "image/jpeg" });
      expect(up.error).toBeNull();

      const foreign = await A.client.storage.from("post-media").upload(`${B.id}/rls-${Date.now()}.jpg`, body, { contentType: "image/jpeg" });
      expect(foreign.error).not.toBeNull();

      expect((await A.client.storage.from("post-media").download(mine)).error).toBeNull();
      expect((await B.client.storage.from("post-media").download(mine)).error).not.toBeNull();
      expect((await anon().storage.from("post-media").download(mine)).error).not.toBeNull();

      await A.client.storage.from("post-media").remove([mine]);
    });
  });
});
