import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, createTestUser, deleteTestUser, stackIsUp, type TestUser } from "./helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[rls] SKIPPED snippets: local Supabase is not reachable.\n");

describe.skipIf(!up)("caption_snippets: RLS, uniqueness and the 100-row cap", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;
  let aId: string;

  beforeAll(async () => {
    A = await createTestUser("snip-a");
    B = await createTestUser("snip-b");
    const r = await A.client.from("caption_snippets").insert({ kind: "snippet", name: "Sign-off", body: "Thanks for reading!" }).select("id, user_id").single();
    expect(r.error).toBeNull();
    expect(r.data!.user_id).toBe(A.id); // default auth.uid()
    aId = r.data!.id;
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  it("owner reads their rows; another user and anon see nothing", async () => {
    expect((await A.client.from("caption_snippets").select("id")).data).toHaveLength(1);
    expect((await B.client.from("caption_snippets").select("id")).data ?? []).toHaveLength(0);
    const r = await anon().from("caption_snippets").select("id");
    expect(r.error !== null || (r.data ?? []).length === 0).toBe(true);
  });

  it("another user cannot update or delete, nor insert a row for someone else", async () => {
    expect((await B.client.from("caption_snippets").update({ body: "evil" }).eq("id", aId).select()).data ?? []).toHaveLength(0);
    expect((await B.client.from("caption_snippets").delete().eq("id", aId).select()).data ?? []).toHaveLength(0);
    expect((await B.client.from("caption_snippets").insert({ user_id: A.id, kind: "snippet", name: "x", body: "y" })).error).not.toBeNull();
    expect((await svc.from("caption_snippets").select("body").eq("id", aId).single()).data?.body).toBe("Thanks for reading!");
  });

  it("anon cannot insert", async () => {
    expect((await anon().from("caption_snippets").insert({ user_id: A.id, kind: "snippet", name: "x", body: "y" })).error).not.toBeNull();
  });

  it("owner can update (updated_at moves) and delete", async () => {
    const before = (await svc.from("caption_snippets").select("updated_at").eq("id", aId).single()).data!.updated_at;
    await new Promise((r) => setTimeout(r, 20));
    const u = await A.client.from("caption_snippets").update({ body: "Thanks!", use_count: 1, last_used_at: new Date().toISOString() }).eq("id", aId).select("updated_at, body").single();
    expect(u.data!.body).toBe("Thanks!");
    expect(u.data!.updated_at > before).toBe(true);
    const d = await A.client.from("caption_snippets").delete().eq("id", aId).select();
    expect(d.data).toHaveLength(1);
  });

  it("names are unique per user+kind, case-insensitively, and validated", async () => {
    expect((await B.client.from("caption_snippets").insert({ kind: "hashtags", name: "Coffee", body: "#coffee" })).error).toBeNull();
    expect((await B.client.from("caption_snippets").insert({ kind: "hashtags", name: "coffee", body: "#x" })).error).not.toBeNull();
    expect((await B.client.from("caption_snippets").insert({ kind: "snippet", name: "coffee", body: "x" })).error).toBeNull(); // other kind is fine
    expect((await B.client.from("caption_snippets").insert({ kind: "other", name: "n", body: "x" })).error).not.toBeNull();
    expect((await B.client.from("caption_snippets").insert({ kind: "snippet", name: " padded ", body: "x" })).error).not.toBeNull();
    expect((await B.client.from("caption_snippets").insert({ kind: "snippet", name: "n".repeat(61), body: "x" })).error).not.toBeNull();
    expect((await B.client.from("caption_snippets").insert({ kind: "snippet", name: "long", body: "x".repeat(2201) })).error).not.toBeNull();
    expect((await B.client.from("caption_snippets").insert({ kind: "snippet", name: "empty", body: "" })).error).not.toBeNull();
  });

  it("caps each user at 100 rows (other users are unaffected)", async () => {
    const C = await createTestUser("snip-c");
    try {
      const rows = Array.from({ length: 100 }, (_, i) => ({ user_id: C.id, kind: "snippet", name: `s${i}`, body: "b" }));
      expect((await svc.from("caption_snippets").insert(rows)).error).toBeNull();
      const over = await C.client.from("caption_snippets").insert({ kind: "snippet", name: "one-too-many", body: "b" });
      expect(over.error).not.toBeNull();
      expect(over.error!.message).toMatch(/limit/i);
      expect((await B.client.from("caption_snippets").insert({ kind: "snippet", name: "still-ok", body: "b" })).error).toBeNull();
      expect((await C.client.from("caption_snippets").delete().eq("name", "s0")).error).toBeNull();
      expect((await C.client.from("caption_snippets").insert({ kind: "snippet", name: "now-fits", body: "b" })).error).toBeNull();
    } finally {
      await deleteTestUser(C.id);
    }
  });

  it("delete_user_data removes the user's snippets", async () => {
    const D = await createTestUser("snip-d");
    await D.client.from("caption_snippets").insert({ kind: "snippet", name: "d", body: "d" });
    expect((await svc.rpc("delete_user_data", { p_user_id: D.id })).error).toBeNull();
    expect((await svc.from("caption_snippets").select("id").eq("user_id", D.id)).data ?? []).toHaveLength(0);
    await deleteTestUser(D.id);
  });
});
