import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { getServerEnv } from "@/lib/env.server";
import { createSecretBox, type SecretBox } from "./secret-box";

export { createSecretBox, type SecretBox };

/** Secret box keyed from env (current key version only). */
let box: SecretBox | undefined;
function defaultBox(): SecretBox {
  if (!box) {
    const env = getServerEnv();
    box = createSecretBox({
      currentVersion: env.TOKEN_ENCRYPTION_KEY_VERSION,
      keys: { [env.TOKEN_ENCRYPTION_KEY_VERSION]: Buffer.from(env.TOKEN_ENCRYPTION_KEY, "base64") },
    });
  }
  return box;
}

export const encryptSecret = (plaintext: string, aad?: string) => defaultBox().encrypt(plaintext, aad);
export const decryptSecret = (payload: string, aad?: string) => defaultBox().decrypt(payload, aad);
export const keyVersionOf = (payload: string) => defaultBox().keyVersionOf(payload);

/** sha256 hex, for looking up high-entropy secrets (callback secrets) without storing them. */
export const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

/** URL-safe random secret (32 bytes). */
export const randomSecret = () => randomBytes(32).toString("base64url");
