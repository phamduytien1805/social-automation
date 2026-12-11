import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, createTestUser, deleteTestUser, stackIsUp, type TestUser } from "./helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[rls] SKIPPED phase6: local Supabase is not reachable.\n");

describe.skipIf(!up)("Phase 6 RLS and RPC grants (scheduling)", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  const ids = {} as Record<string, string>;
  const future = () => new Date(Date.now() + 3600_000).toISOString();

  beforeAll(async () => {
    A = await createTestUser("p6a");
    B = await createTestUser("p6b");
    const acc = await svc.from("social_accounts").insert({ user_id: A.id, platform: "facebook", platform_account_id: `p6-${randomUUID()}`, display_name: "A page" }).select().single();
    ids.acc = acc.data!.id;
    const post = await svc.from("posts").insert({ user_id: A.id, caption: "sched", status: "scheduled", scheduled_at: future() }).select().single();
    ids.post = post.data!.id;
    const t = await svc.from("post_targets").insert({ post_id: ids.post, user_id: A.id, social_account_id: ids.acc, platform: "facebook", status: "pending", due_at: future() }).select().single();
    ids.target = t.data!.id;
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  const rpcs: [string, Record<string, unknown>][] = [
    ["save_post", { p_user_id: randomUUID(), p_post_id: randomUUID(), p_expected_version: 1, p_caption: "", p_account_ids: [], p_overrides: {}, p_media_id: null, p_mode: "draft" }],
    ["schedule_post", { p_user_id: randomUUID(), p_post_id: randomUUID(), p_expected_version: 1, p_due_at: new Date().toISOString() }],
    ["unschedule_post", { p_user_id: randomUUID(), p_post_id: randomUUID() }],
    ["cancel_scheduled_post", { p_user_id: randomUUID(), p_post_id: randomUUID() }],
    ["publish_draft", { p_user_id: randomUUID(), p_post_id: randomUUID(), p_dispatch_id: randomUUID() }],
    ["claim_due_targets", { p_max_posts: 1 }],
    ["trigger_dispatch", {}],
  ];

  it.each(rpcs)("%s is not callable by anon or signed-in users", async (name, args) => {
    for (const client of [anon(), A.client]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = await (client as any).rpc(name, args);
      expect(r.error).not.toBeNull();
      expect(r.error.code).toBe("42501");
    }
  });

  it("claim_due_targets claims nothing when the caller is a user (grants) and the ownership filters stop other users' scheduled posts", async () => {
    const un = await svc.rpc("unschedule_post", { p_user_id: B.id, p_post_id: ids.post, p_expected_version: null as unknown as number });
    expect(un.data?.[0]?.result).toBe("not_found");
    const cancel = await svc.rpc("cancel_scheduled_post", { p_user_id: B.id, p_post_id: ids.post, p_expected_version: null as unknown as number });
    expect(cancel.data?.[0]?.result).toBe("not_found");
    const sched = await svc.rpc("schedule_post", { p_user_id: B.id, p_post_id: ids.post, p_expected_version: null as unknown as number, p_due_at: new Date(Date.now() + 7200_000).toISOString() });
    expect(sched.data?.[0]?.result).toBe("not_found");
    const save = await svc.rpc("save_post", { p_user_id: B.id, p_post_id: ids.post, p_expected_version: 1, p_caption: "hijack", p_account_ids: [ids.acc], p_overrides: {}, p_media_id: null as unknown as string, p_mode: "draft" });
    expect(save.data?.[0]?.result).toBe("not_found");
    const pub = await svc.rpc("publish_draft", { p_user_id: B.id, p_post_id: ids.post, p_dispatch_id: randomUUID() });
    expect(pub.data?.[0]?.result).toBe("not_found");
    const row = await svc.from("posts").select("status, caption").eq("id", ids.post).single();
    expect(row.data).toMatchObject({ status: "scheduled", caption: "sched" });
    expect((await svc.from("post_targets").select("status").eq("id", ids.target).single()).data!.status).toBe("pending");
  });

  it("users cannot write scheduling columns directly and cannot read another user's scheduled post", async () => {
    for (const patch of [{ status: "draft" }, { scheduled_at: null }, { version: 99 }]) {
      const upd = await A.client.from("posts").update(patch).eq("id", ids.post).select();
      expect(upd.error?.code).toBe("42501"); // column-level grant: only title/hashtags are writable
    }
    expect((await A.client.from("posts").update({ title: "ok" }).eq("id", ids.post).select()).data).toHaveLength(1);
    expect((await A.client.from("posts").insert({ user_id: A.id, status: "scheduled", scheduled_at: future() })).error?.code).toBe("42501");
    const draft = await A.client.from("posts").insert({ user_id: A.id, caption: "d" }).select().single();
    expect(draft.error).toBeNull();
    const sneaky = await A.client.from("post_targets").insert({ post_id: draft.data!.id, user_id: A.id, social_account_id: ids.acc, platform: "facebook", due_at: new Date(Date.now() - 60_000).toISOString() });
    expect(sneaky.error).not.toBeNull(); // a draft target may not carry a due_at (it could be dispatched)
    const updT = await A.client.from("post_targets").update({ due_at: null, status: "failed" }).eq("id", ids.target).select();
    expect(updT.data ?? []).toHaveLength(0);
    expect((await B.client.from("posts").select("id").eq("id", ids.post)).data).toHaveLength(0);
    expect((await anon().from("posts").select("id").eq("id", ids.post)).data ?? []).toHaveLength(0);
    expect((await svc.from("post_targets").select("status, due_at").eq("id", ids.target).single()).data).toMatchObject({ status: "pending" });
  });

  it("the Vault secrets are not readable by users or anon", async () => {
    // vault is not an exposed schema; direct table access through PostgREST must fail for both roles
    for (const client of [anon(), A.client]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = await (client as any).schema("vault").from("decrypted_secrets").select("name").limit(1);
      expect(r.error).not.toBeNull();
    }
  });
});
