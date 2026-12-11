import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ signInWithOtp: vi.fn(async (..._a: unknown[]) => ({ error: null })), signOut: vi.fn(async () => ({ error: null })), getUser: vi.fn(), allowed: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { signInWithOtp: m.signInWithOtp, signOut: m.signOut, getUser: m.getUser, exchangeCodeForSession: async () => ({ error: null }), verifyOtp: async () => ({ error: null }) },
  }),
}));
vi.mock("@/services/auth/allowlist", () => ({ isEmailAllowed: (e: string) => m.allowed(e) }));
vi.mock("@/lib/env.server", () => ({ getServerEnv: () => ({ APP_BASE_URL: "http://localhost:3001" }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

describe("login action and auth routes enforce the allowlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  const form = (email: string) => {
    const f = new FormData();
    f.set("email", email);
    return f;
  };

  it("does NOT send a magic link to a non-allowlisted email", async () => {
    m.allowed.mockResolvedValue(false);
    const { signInWithMagicLink } = await import("@/app/(auth)/login/actions");
    const r = await signInWithMagicLink({}, form("stranger@example.com"));
    expect(r.error).toMatch(/not been invited/);
    expect(m.signInWithOtp).not.toHaveBeenCalled();
  });
  it("sends the link to an allowlisted email", async () => {
    m.allowed.mockResolvedValue(true);
    const { signInWithMagicLink } = await import("@/app/(auth)/login/actions");
    const r = await signInWithMagicLink({}, form("Owner@Example.com"));
    expect(r.message).toMatch(/Check your email/);
    expect(m.signInWithOtp).toHaveBeenCalledOnce();
  });

  const req = (path: string) => {
    const url = new URL(`http://localhost:3001${path}`);
    return { nextUrl: url } as never;
  };
  it("Facebook callback signs out and redirects to not_invited for a non-allowlisted user", async () => {
    m.getUser.mockResolvedValue({ data: { user: { email: "stranger@example.com" } } });
    m.allowed.mockResolvedValue(false);
    const { GET } = await import("@/app/auth/callback/route");
    const res = await GET(req("/auth/callback?code=abc"));
    expect(res.headers.get("Location")).toBe("/login?error=not_invited");
    expect(m.signOut).toHaveBeenCalledOnce();
  });
  it("Facebook callback lets an allowlisted user through; a user without an email is refused", async () => {
    m.allowed.mockImplementation(async (e: string | null) => e === "owner@example.com");
    const { GET } = await import("@/app/auth/callback/route");
    m.getUser.mockResolvedValue({ data: { user: { email: "owner@example.com" } } });
    expect((await GET(req("/auth/callback?code=abc"))).headers.get("Location")).toBe("/dashboard");
    expect(m.signOut).not.toHaveBeenCalled();
    m.getUser.mockResolvedValue({ data: { user: { email: null } } });
    expect((await GET(req("/auth/callback?code=abc"))).headers.get("Location")).toBe("/login?error=not_invited");
  });
  it("Facebook callback maps the Auth hook rejection to not_invited", async () => {
    const { GET } = await import("@/app/auth/callback/route");
    const res = await GET(req("/auth/callback?error=server_error&error_description=This+email+address+has+not+been+invited."));
    expect(res.headers.get("Location")).toBe("/login?error=not_invited");
  });
  it("email confirm signs out and redirects to not_invited for a non-allowlisted user", async () => {
    m.getUser.mockResolvedValue({ data: { user: { email: "stranger@example.com" } } });
    m.allowed.mockResolvedValue(false);
    const { GET } = await import("@/app/auth/confirm/route");
    const res = await GET(req("/auth/confirm?token_hash=h&type=magiclink"));
    expect(res.headers.get("Location")).toBe("/login?error=not_invited");
    expect(m.signOut).toHaveBeenCalledOnce();
  });
});
