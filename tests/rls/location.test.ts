import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, createTestUser, deleteTestUser, stackIsUp, type TestUser } from "./helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[rls] SKIPPED location: local Supabase is not reachable.\n");

describe.skipIf(!up)("Location tagging: RLS and grants", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;

  beforeAll(async () => {
    A = await createTestUser("loc-rls-a");
    B = await createTestUser("loc-rls-b");
    await svc.from("meta_user_tokens").insert([
      { user_id: A.id, token_enc: "v1:x:y:z", key_version: 1 },
      { user_id: B.id, token_enc: "v1:x:y:z", key_version: 1 },
    ]);
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  it("meta_user_tokens: users and anon read nothing (even their own row) and cannot write", async () => {
    for (const client of [A.client, B.client, anon()]) {
      const r = await client.from("meta_user_tokens").select();
      expect(r.error !== null || (r.data ?? []).length === 0).toBe(true);
    }
    expect((await A.client.from("meta_user_tokens").insert({ user_id: A.id, token_enc: "x" })).error).not.toBeNull();
    expect((await A.client.from("meta_user_tokens").update({ token_enc: "evil" }).eq("user_id", A.id).select()).data ?? []).toHaveLength(0);
    expect((await A.client.from("meta_user_tokens").delete().eq("user_id", B.id).select()).data ?? []).toHaveLength(0);
    expect((await svc.from("meta_user_tokens").select().in("user_id", [A.id, B.id])).data).toHaveLength(2);
  });

  it("save_post (with the location arguments) is service-role only", async () => {
    const args = { p_user_id: A.id, p_post_id: A.id, p_expected_version: 1, p_caption: "", p_account_ids: [], p_overrides: {}, p_media_ids: [], p_mode: "draft", p_location_id: "1", p_location_name: "x" };
    for (const client of [A.client, anon()]) expect((await client.rpc("save_post", args)).error).not.toBeNull();
  });

  it("a user can only see their own post location (posts RLS)", async () => {
    const p = await svc.from("posts").insert({ user_id: A.id, caption: "loc", location_id: "123", location_name: "Hanoi" }).select("id").single();
    expect((await A.client.from("posts").select("location_id, location_name").eq("id", p.data!.id)).data).toEqual([{ location_id: "123", location_name: "Hanoi" }]);
    expect((await B.client.from("posts").select("location_id").eq("id", p.data!.id)).data ?? []).toHaveLength(0);
  });
});
