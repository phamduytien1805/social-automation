import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSecretBox } from "@/lib/security/secret-box";

const k1 = randomBytes(32);
const k2 = randomBytes(32);
const box1 = createSecretBox({ currentVersion: 1, keys: { 1: k1 } });

describe("secret box (AES-256-GCM)", () => {
  it("round trips and embeds the key version", () => {
    const enc = box1.encrypt("EAAB-token-ünïcode");
    expect(enc).toMatch(/^v1:[^:]+:[^:]+:[^:]+$/);
    expect(box1.keyVersionOf(enc)).toBe(1);
    expect(box1.decrypt(enc)).toBe("EAAB-token-ünïcode");
  });

  it("uses a fresh IV each time", () => {
    expect(box1.encrypt("x")).not.toBe(box1.encrypt("x"));
  });

  it("detects tampering with ciphertext, tag and iv", () => {
    const [v, iv, tag, ct] = box1.encrypt("secret").split(":");
    const flip = (b64: string) => {
      const b = Buffer.from(b64, "base64");
      b[0] ^= 1;
      return b.toString("base64");
    };
    expect(() => box1.decrypt([v, iv, tag, flip(ct)].join(":"))).toThrow(/Decryption failed/);
    expect(() => box1.decrypt([v, iv, flip(tag), ct].join(":"))).toThrow(/Decryption failed/);
    expect(() => box1.decrypt([v, flip(iv), tag, ct].join(":"))).toThrow(/Decryption failed/);
  });

  it("rejects the wrong key and unknown key versions", () => {
    const enc = box1.encrypt("secret");
    const otherKeySameVersion = createSecretBox({ currentVersion: 1, keys: { 1: k2 } });
    expect(() => otherKeySameVersion.decrypt(enc)).toThrow(/Decryption failed/);

    const v2only = createSecretBox({ currentVersion: 2, keys: { 2: k2 } });
    expect(() => v2only.decrypt(enc)).toThrow(/No encryption key available for version 1/);
  });

  it("supports rotation: new key encrypts, old key still decrypts", () => {
    const rotated = createSecretBox({ currentVersion: 2, keys: { 1: k1, 2: k2 } });
    const old = box1.encrypt("old");
    expect(rotated.decrypt(old)).toBe("old");
    expect(rotated.keyVersionOf(rotated.encrypt("new"))).toBe(2);
  });

  it("binds optional AAD", () => {
    const enc = box1.encrypt("t", "account:1");
    expect(box1.decrypt(enc, "account:1")).toBe("t");
    expect(() => box1.decrypt(enc, "account:2")).toThrow();
  });

  it("rejects malformed payloads and bad keys", () => {
    expect(() => box1.decrypt("garbage")).toThrow(/Malformed/);
    expect(() => box1.decrypt("x1:a:b:c")).toThrow(/Malformed/);
    expect(() => createSecretBox({ currentVersion: 1, keys: { 1: randomBytes(16) } })).toThrow(/32 bytes/);
  });
});
