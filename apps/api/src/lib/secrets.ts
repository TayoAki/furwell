import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts secrets the server stores for businesses (their own AI keys) with AES-256-GCM. SECRETS_KEY is any long
 * random string (`openssl rand -base64 32`); changing it makes saved keys unreadable, so businesses re-enter them.
 */
const key = () => {
  const k = process.env.SECRETS_KEY;
  if (!k || k.length < 16) throw new Error("SECRETS_KEY isn't set on the server.");
  return createHash("sha256").update(k).digest();
};
export const secretsReady = () => (process.env.SECRETS_KEY?.length ?? 0) >= 16;

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function decryptSecret(enc: string) {
  const [v, iv, tag, body] = enc.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unreadable secret.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}
