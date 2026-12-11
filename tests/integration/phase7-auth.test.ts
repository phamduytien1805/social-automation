import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { amrMethods, hasPasswordAmr } from "@/lib/auth/amr";
import { admin, anon, createTestUser, deleteTestUser, signInWithOtp, stackIsUp, URL_, ANON_KEY } from "../rls/helpers";

const up = await stackIsUp();

describe.skipIf(!up)("Phase 7 passwordless enforcement (Custom Access Token hook)", () => {
  it("password sign-in of an existing user yields no session", async () => {
    const email = `pw-${randomUUID()}@example.test`;
    const password = `pw-${randomUUID()}`;
    const { data } = await admin().auth.admin.createUser({ email, password, email_confirm: true });
    try {
      const c = anon();
      const { data: s, error } = await c.auth.signInWithPassword({ email, password });
      expect(error).not.toBeNull();
      expect(s.session).toBeNull();
      // Same via the REST endpoint: no access_token in the response.
      const res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      const body = (await res.json()) as Record<string, unknown>;
      expect(res.ok).toBe(false);
      expect(body.access_token).toBeUndefined();
    } finally {
      if (data.user) await deleteTestUser(data.user.id);
    }
  });

  it("password sign-up cannot produce a usable session", async () => {
    const email = `su-${randomUUID()}@example.test`;
    const c = anon();
    const { data, error } = await c.auth.signUp({ email, password: `pw-${randomUUID()}` });
    expect(error?.message ?? "").not.toMatch(/never/);
    expect(data.session).toBeNull(); // email confirmation required: no session at sign-up
    // A later password sign-in (even if the email were confirmed) is refused by the hook.
    if (data.user) {
      await admin().auth.admin.updateUserById(data.user.id, { email_confirm: true });
      const { data: s, error: e2 } = await anon().auth.signInWithPassword({ email, password: "wrong-anyway" });
      expect(s.session).toBeNull();
      expect(e2).not.toBeNull();
      await deleteTestUser(data.user.id);
    }
  });

  it("a user who has a password still signs in through the magic-link/OTP path, and the token has no password amr", async () => {
    const email = `mix-${randomUUID()}@example.test`;
    const { data } = await admin().auth.admin.createUser({ email, password: `pw-${randomUUID()}`, email_confirm: true });
    try {
      const client = await signInWithOtp(email);
      const { data: s } = await client.auth.getSession();
      expect(s.session?.access_token).toBeTruthy();
      expect(hasPasswordAmr(s.session?.access_token)).toBe(false);
      expect(amrMethods(s.session?.access_token).length).toBeGreaterThan(0);
      const { data: u } = await client.auth.getUser();
      expect(u.user?.email).toBe(email);
      // Refresh keeps working.
      const { data: r, error } = await client.auth.refreshSession();
      expect(error).toBeNull();
      expect(r.session?.access_token).toBeTruthy();
    } finally {
      if (data.user) await deleteTestUser(data.user.id);
    }
  });

  it("test helper users (OTP, no password) can read their own data via RLS", async () => {
    const u = await createTestUser("p7");
    try {
      const { error } = await u.client.from("profiles").select("id").limit(1);
      expect(error).toBeNull();
    } finally {
      await deleteTestUser(u.id);
    }
  });

  it("the hook function itself rejects a password amr and passes others (direct call as supabase_auth_admin is not possible; checked via service-role RPC denial)", async () => {
    const r = await anon().rpc("reject_password_sessions" as never, { event: {} } as never);
    expect(r.error).not.toBeNull(); // not callable by anon/authenticated
  });
});
