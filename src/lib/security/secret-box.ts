import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM with the key version embedded in the payload:
 *   v<version>:<iv b64>:<tag b64>:<ciphertext b64>
 * Pure (no env, no server-only) so it can be unit tested; `crypto.ts` wires it to env.
 */
export interface SecretBox {
  encrypt(plaintext: string, aad?: string): string;
  decrypt(payload: string, aad?: string): string;
  keyVersionOf(payload: string): number;
}

export function createSecretBox(opts: { currentVersion: number; keys: Record<number, Buffer> }): SecretBox {
  for (const [v, k] of Object.entries(opts.keys)) {
    if (k.length !== 32) throw new Error(`Encryption key v${v} must be 32 bytes`);
  }
  if (!opts.keys[opts.currentVersion]) throw new Error(`No key for current version ${opts.currentVersion}`);

  const parse = (payload: string) => {
    const parts = payload.split(":");
    const m = /^v(\d+)$/.exec(parts[0] ?? "");
    if (parts.length !== 4 || !m) throw new Error("Malformed ciphertext");
    return { version: Number(m[1]), iv: Buffer.from(parts[1], "base64"), tag: Buffer.from(parts[2], "base64"), ct: Buffer.from(parts[3], "base64") };
  };

  return {
    encrypt(plaintext, aad) {
      const key = opts.keys[opts.currentVersion];
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      if (aad) cipher.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return `v${opts.currentVersion}:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${ct.toString("base64")}`;
    },
    decrypt(payload, aad) {
      const { version, iv, tag, ct } = parse(payload);
      const key = opts.keys[version];
      if (!key) throw new Error(`No encryption key available for version ${version}`);
      if (iv.length !== 12 || tag.length !== 16) throw new Error("Malformed ciphertext");
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      if (aad) decipher.setAAD(Buffer.from(aad));
      try {
        return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
      } catch {
        throw new Error("Decryption failed (wrong key or tampered data)");
      }
    },
    keyVersionOf: (payload) => parse(payload).version,
  };
}
