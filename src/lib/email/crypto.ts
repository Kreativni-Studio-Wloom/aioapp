import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for the Gmail tokens at rest. Key: EMAIL_ENCRYPTION_KEY (any long random string,
 * e.g. `openssl rand -hex 32`); it is hashed to 32 bytes. Without it nothing can be connected.
 */
function key() {
  const raw = process.env.EMAIL_ENCRYPTION_KEY?.trim();
  if (!raw || raw.length < 32) throw new Error("Na serveru chybí EMAIL_ENCRYPTION_KEY (alespoň 32 znaků).");
  return createHash("sha256").update(raw).digest();
}

export function encryptionConfigured() {
  const raw = process.env.EMAIL_ENCRYPTION_KEY?.trim();
  return !!raw && raw.length >= 32;
}

export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

export function decrypt(payload: string) {
  const [v, iv, tag, data] = payload.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Neplatný šifrovaný token");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
