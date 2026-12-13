import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for secrets at rest, keyed by the first configured env variable of `envNames`
 * (any long random string, hashed to 32 bytes). Same payload format as lib/email/crypto.
 */
export function makeCipher(...envNames: string[]) {
  const raw = () => envNames.map((n) => process.env[n]?.trim()).find((v) => v && v.length >= 32);
  const key = () => {
    const r = raw();
    if (!r) throw new Error(`Na serveru chybí ${envNames[0]} (alespoň 32 znaků).`);
    return createHash("sha256").update(r).digest();
  };
  return {
    configured: () => !!raw(),
    encrypt(plain: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key(), iv);
      const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
    },
    decrypt(payload: string) {
      const [v, iv, tag, data] = payload.split(".");
      if (v !== "v1" || !iv || !tag || !data) throw new Error("Neplatný šifrovaný údaj");
      const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    },
  };
}

/** SIS credentials, cookies and feed token. Own key on purpose: a leaked e-mail key must not open the SIS password. */
export const sisCipher = makeCipher("SIS_ENCRYPTION_KEY");
