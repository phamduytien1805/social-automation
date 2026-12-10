import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parsePublicEnv, parseServerEnv } from "@/lib/env";

const key = randomBytes(32).toString("base64");
const valid = {
  SUPABASE_SERVICE_ROLE_KEY: "service",
  TOKEN_ENCRYPTION_KEY: key,
  APP_BASE_URL: "http://127.0.0.1:3000",
};

describe("server env", () => {
  it("parses the minimal Phase 1 set and defaults the key version", () => {
    const env = parseServerEnv(valid);
    expect(env.TOKEN_ENCRYPTION_KEY_VERSION).toBe(1);
    expect(env.META_APP_ID).toBeUndefined();
  });

  it("treats empty optional vars as unset and coerces the key version", () => {
    const env = parseServerEnv({ ...valid, META_APP_ID: "", N8N_BASE_URL: "", TOKEN_ENCRYPTION_KEY_VERSION: "3" });
    expect(env.META_APP_ID).toBeUndefined();
    expect(env.N8N_BASE_URL).toBeUndefined();
    expect(env.TOKEN_ENCRYPTION_KEY_VERSION).toBe(3);
  });

  it("rejects missing required vars", () => {
    expect(() => parseServerEnv({})).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it("rejects an encryption key that is not 32 bytes of base64", () => {
    expect(() => parseServerEnv({ ...valid, TOKEN_ENCRYPTION_KEY: randomBytes(16).toString("base64") })).toThrow(
      /TOKEN_ENCRYPTION_KEY/,
    );
    expect(() => parseServerEnv({ ...valid, TOKEN_ENCRYPTION_KEY: "not base64!!" })).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it("rejects an invalid optional URL when provided", () => {
    expect(() => parseServerEnv({ ...valid, N8N_BASE_URL: "nope" })).toThrow(/N8N_BASE_URL/);
  });
});

describe("public env", () => {
  it("requires url + anon key", () => {
    expect(parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_ANON_KEY: "a" })).toBeTruthy();
    expect(() => parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "x" })).toThrow();
  });
});
