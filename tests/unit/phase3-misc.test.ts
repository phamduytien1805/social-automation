import { describe, expect, it, vi } from "vitest";
import { adminError } from "@/lib/supabase/admin-error";
import { deriveSetupState } from "@/services/n8n/setup-state";
import { TEMPLATE_VERSION } from "@/services/n8n/template";

describe("adminError", () => {
  it("includes the Supabase error code and message", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const e = adminError("store connect session", { code: "PGRST205", message: "Could not find the table 'public.social_connect_sessions'" });
    expect(e.message).toBe("store connect session failed (PGRST205 Could not find the table 'public.social_connect_sessions')");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
  it("copes with a missing error object", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(adminError("x", null).message).toBe("x failed");
    vi.restoreAllMocks();
  });
});

describe("deriveSetupState", () => {
  const ready = { n8n_workflow_id: "w1", rendered_hash: "h", template_version: TEMPLATE_VERSION, last_reconcile_error: null, lock_expires_at: null };
  it("ready / failed / setting up", () => {
    expect(deriveSetupState(ready)).toEqual({ state: "ready" });
    expect(deriveSetupState({ ...ready, last_reconcile_error: "boom" })).toEqual({ state: "failed", error: "boom" });
    expect(deriveSetupState({ ...ready, template_version: 0 })).toEqual({ state: "setting_up" });
    expect(deriveSetupState(null)).toEqual({ state: "setting_up" });
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(deriveSetupState({ ...ready, lock_expires_at: future })).toEqual({ state: "setting_up" });
    const past = new Date(Date.now() - 60_000).toISOString();
    expect(deriveSetupState({ ...ready, lock_expires_at: past })).toEqual({ state: "ready" });
  });
});
