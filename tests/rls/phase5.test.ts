import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, createTestUser, deleteTestUser, stackIsUp, type TestUser } from "./helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[rls] SKIPPED phase5: local Supabase is not reachable.\n");

describe.skipIf(!up)("Phase 5 RLS and RPC grants", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  const ids = {} as Record<string, string>;

  beforeAll(async () => {
    A = await createTestUser("p5a");
    B = await createTestUser("p5b");
    const acc = await svc.from("social_accounts").insert({ user_id: A.id, platform: "facebook", platform_account_id: `p5-${randomUUID()}`, display_name: "A page" }).select().single();
    ids.acc = acc.data!.id;
    const post = await svc.from("posts").insert({ user_id: A.id, caption: "x", status: "failed" }).select().single();
    ids.post = post.data!.id;
    const mk = async (status: string) => (await svc.from("post_targets").insert({ post_id: ids.post, user_id: A.id, social_account_id: ids.acc, platform: "facebook", status }).select().single()).data!.id;
    ids.failed = await mk("failed");
    // unique(post, account): separate posts for the other targets
    const post2 = await svc.from("posts").insert({ user_id: A.id, caption: "busy", status: "processing" }).select().single();
    ids.busyPost = post2.data!.id;
    await svc.from("post_targets").insert({ post_id: ids.busyPost, user_id: A.id, social_account_id: ids.acc, platform: "facebook", status: "publishing" });
    const post3 = await svc.from("posts").insert({ user_id: A.id, caption: "unknown", status: "failed" }).select().single();
    ids.unkPost = post3.data!.id;
    ids.unknown = (await svc.from("post_targets").insert({ post_id: ids.unkPost, user_id: A.id, social_account_id: ids.acc, platform: "facebook", status: "unknown" }).select().single()).data!.id;
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  const rpcs: [string, Record<string, unknown>][] = [
    ["save_draft", { p_user_id: randomUUID(), p_post_id: randomUUID(), p_expected_version: 1, p_caption: "", p_account_ids: [], p_overrides: {}, p_media_id: null }],
    ["publish_draft", { p_user_id: randomUUID(), p_post_id: randomUUID(), p_dispatch_id: randomUUID() }],
    ["retry_targets", { p_user_id: randomUUID(), p_post_id: randomUUID(), p_target_ids: null, p_include_unknown: false, p_dispatch_id: randomUUID() }],
    ["mark_target_published", { p_user_id: randomUUID(), p_target_id: randomUUID(), p_url: "" }],
    ["cancel_target", { p_user_id: randomUUID(), p_target_id: randomUUID() }],
    ["delete_post", { p_user_id: randomUUID(), p_post_id: randomUUID() }],
    ["sweep_stuck_targets", { p_user_id: randomUUID() }],
  ];

  it.each(rpcs)("%s is not callable by anon or signed-in users", async (name, args) => {
    for (const client of [anon(), A.client]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = await (client as any).rpc(name, args);
      expect(r.error).not.toBeNull();
      expect(r.error.code).toBe("42501");
    }
  });

  it("a user cannot retry or mark another user's targets through the RPCs' ownership filter", async () => {
    // service role call with the wrong owner id: nothing moves
    const retry = await svc.rpc("retry_targets", { p_user_id: B.id, p_post_id: ids.post, p_target_ids: [ids.failed], p_include_unknown: false, p_dispatch_id: randomUUID() });
    expect(retry.data ?? []).toHaveLength(0);
    const mark = await svc.rpc("mark_target_published", { p_user_id: B.id, p_target_id: ids.unknown, p_url: "" });
    expect(mark.data).toBe(false);
    const cancel = await svc.rpc("cancel_target", { p_user_id: B.id, p_target_id: ids.failed });
    expect(cancel.data).toBe(false);
    const del = await svc.rpc("delete_post", { p_user_id: B.id, p_post_id: ids.post });
    expect(del.data?.[0]?.result).toBe("not_found");
    expect((await svc.from("post_targets").select("status").eq("id", ids.failed).single()).data!.status).toBe("failed");
  });

  it("users cannot update targets directly (state changes only go through the RPCs)", async () => {
    const r = await A.client.from("post_targets").update({ status: "queued" }).eq("id", ids.failed).select();
    expect(r.error || (r.data ?? []).length === 0).toBeTruthy();
    expect((await svc.from("post_targets").select("status").eq("id", ids.failed).single()).data!.status).toBe("failed");
  });

  it("a direct API delete is refused while a target is publishing, allowed otherwise; other users cannot delete", async () => {
    const busy = await A.client.from("posts").delete().eq("id", ids.busyPost).select();
    expect(busy.data ?? []).toHaveLength(0);
    expect((await svc.from("posts").select("id").eq("id", ids.busyPost)).data).toHaveLength(1);
    const other = await B.client.from("posts").delete().eq("id", ids.unkPost).select();
    expect(other.data ?? []).toHaveLength(0);
    const ok = await A.client.from("posts").delete().eq("id", ids.unkPost).select();
    expect(ok.data).toHaveLength(1);
  });
});
