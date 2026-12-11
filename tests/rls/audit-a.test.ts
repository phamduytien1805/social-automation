import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, createTestUser, deleteTestUser, stackIsUp, type TestUser } from "./helpers";

const up = await stackIsUp();
if (!up) console.warn("\n[rls] SKIPPED audit-a: local Supabase is not reachable.\n");

describe.skipIf(!up)("Audit fixes A: RLS and grants", () => {
  const svc = admin();
  let A: TestUser, B: TestUser;

  beforeAll(async () => {
    A = await createTestUser("aaa");
    B = await createTestUser("aab");
  });
  afterAll(async () => {
    for (const u of [A, B]) if (u) await deleteTestUser(u.id);
  });

  describe("post_media.storage_path must start with the owner's user id", () => {
    const row = (u: TestUser, path: string) => ({ post_id: null, user_id: u.id, storage_path: path, mime_type: "image/jpeg" });

    it("a user can insert under their own prefix", async () => {
      const r = await A.client.from("post_media").insert(row(A, `${A.id}/aa-${randomUUID()}.jpg`)).select().single();
      expect(r.error).toBeNull();
    });
    it("a user cannot insert a row whose path points into another user's folder (RLS WITH CHECK)", async () => {
      const r = await A.client.from("post_media").insert(row(A, `${B.id}/aa-${randomUUID()}.jpg`));
      expect(r.error).not.toBeNull();
      expect(r.error!.code).toBe("42501");
    });
    it("a user cannot update an own row to a foreign or prefix-less path", async () => {
      const own = await A.client.from("post_media").insert(row(A, `${A.id}/aa-${randomUUID()}.jpg`)).select().single();
      const moved = await A.client.from("post_media").update({ storage_path: `${B.id}/stolen.jpg` }).eq("id", own.data!.id).select();
      expect(moved.error?.code === "42501" || (moved.data ?? []).length === 0).toBe(true);
      const bare = await A.client.from("post_media").update({ storage_path: "stolen.jpg" }).eq("id", own.data!.id).select();
      expect(bare.error?.code === "42501" || (bare.data ?? []).length === 0).toBe(true);
      expect((await svc.from("post_media").select("storage_path").eq("id", own.data!.id).single()).data!.storage_path).toBe(`${A.id}/${own.data!.storage_path.split("/")[1]}`);
    });
    it("the table CHECK also binds the service role", async () => {
      const r = await svc.from("post_media").insert(row(A, `${B.id}/svc-${randomUUID()}.jpg`));
      expect(r.error?.code).toBe("23514");
      expect((await svc.from("post_media").insert(row(A, `${A.id}/svc-${randomUUID()}.jpg`))).error).toBeNull();
    });
    it("a similar-looking prefix (user id without the slash) is rejected", async () => {
      expect((await svc.from("post_media").insert(row(A, `${A.id}x/svc-${randomUUID()}.jpg`))).error?.code).toBe("23514");
    });
  });

  describe("system_heartbeats is service-role only", () => {
    it("is neither readable nor writable by anon or signed-in users", async () => {
      await svc.from("system_heartbeats").upsert({ name: "rls-test", last_ok_at: new Date().toISOString() });
      for (const client of [anon(), A.client]) {
        const sel = await client.from("system_heartbeats").select("name");
        expect(sel.error !== null || (sel.data ?? []).length === 0).toBe(true);
        expect((await client.from("system_heartbeats").insert({ name: "rls-evil" })).error).not.toBeNull();
        const upd = await client.from("system_heartbeats").update({ last_error: "x" }).eq("name", "rls-test").select();
        expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
        expect((await client.from("system_heartbeats").delete().eq("name", "rls-test").select()).data ?? []).toHaveLength(0);
      }
      expect((await svc.from("system_heartbeats").select("name").eq("name", "rls-test")).data).toHaveLength(1);
      await svc.from("system_heartbeats").delete().eq("name", "rls-test");
    });
    it("record_heartbeat is not callable by anon or signed-in users", async () => {
      for (const client of [anon(), A.client]) {
        const r = await client.rpc("record_heartbeat", { p_name: "rls-evil", p_ok: true });
        expect(r.error?.code).toBe("42501");
      }
    });
  });
});
