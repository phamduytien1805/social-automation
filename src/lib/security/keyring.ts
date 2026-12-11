/**
 * Encryption keyring from environment variables (pure: no server-only, no process.env access of its own).
 *
 *   TOKEN_ENCRYPTION_KEY            current key (base64, 32 bytes); used for ALL new encryptions
 *   TOKEN_ENCRYPTION_KEY_VERSION    its version number (default 1)
 *   TOKEN_ENCRYPTION_KEY_V<n>       optional PREVIOUS key of version n (same format); only used to decrypt rows still
 *                                   stamped `v<n>:` until `scripts/reencrypt-secrets.ts` moved them to the current version
 *
 * Rotation: set TOKEN_ENCRYPTION_KEY_V<old> = the old key, TOKEN_ENCRYPTION_KEY = the new key, bump
 * TOKEN_ENCRYPTION_KEY_VERSION, deploy, run the re-encrypt script, then drop the old variable.
 */
export interface Keyring {
  currentVersion: number;
  keys: Record<number, Buffer>;
}

const PREVIOUS_KEY_VAR = /^TOKEN_ENCRYPTION_KEY_V(\d+)$/;

function decodeKey(name: string, value: string | undefined): Buffer {
  const buf = Buffer.from((value ?? "").trim(), "base64");
  if (!value || buf.length !== 32) throw new Error(`${name} must be base64 of exactly 32 bytes`);
  return buf;
}

export function keyringFromEnv(source: Record<string, string | undefined>): Keyring {
  const current = Number(source.TOKEN_ENCRYPTION_KEY_VERSION?.trim() || "1");
  if (!Number.isInteger(current) || current < 1) throw new Error("TOKEN_ENCRYPTION_KEY_VERSION must be a positive integer");
  const keys: Record<number, Buffer> = { [current]: decodeKey("TOKEN_ENCRYPTION_KEY", source.TOKEN_ENCRYPTION_KEY) };
  for (const [name, value] of Object.entries(source)) {
    const m = PREVIOUS_KEY_VAR.exec(name);
    if (!m || !value?.trim()) continue;
    const version = Number(m[1]);
    if (version === current) throw new Error(`${name} conflicts with TOKEN_ENCRYPTION_KEY (same version ${current}); remove it`);
    keys[version] = decodeKey(name, value);
  }
  return { currentVersion: current, keys };
}
