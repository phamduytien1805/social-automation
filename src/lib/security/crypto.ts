import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { getServerEnv } from "@/lib/env.server";
import { keyringFromEnv } from "./keyring";
import { createSecretBox, type SecretBox } from "./secret-box";

export { createSecretBox, type SecretBox };

/** Secret box keyed from env: encrypts with the current key, decrypts with the key matching each payload's version. */
let box: SecretBox | undefined;
function defaultBox(): SecretBox {
  if (!box) {
    getServerEnv(); // validates the current key + version
    box = createSecretBox(keyringFromEnv(process.env));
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
