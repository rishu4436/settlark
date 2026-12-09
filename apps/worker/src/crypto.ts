import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Same cipher as the web app: AES-256-GCM, key = SHA-256(ENCRYPTION_KEY).
 * Wire format is base64url `iv.tag.ciphertext`. Plaintext secrets are not stored.
 */
function keyBytes(secret: string): Buffer {
  if (secret.length < 32) throw new Error("ENCRYPTION_KEY must be at least 32 characters");
  return createHash("sha256").update(secret).digest();
}

export function encryptSecret(secret: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function decryptSecret(secret: string, payload: string): string {
  const [iv, tag, data] = payload.split(".");
  if (!iv || !tag || !data || payload.split(".").length !== 3) throw new Error("Ciphertext is malformed");
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(secret), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
