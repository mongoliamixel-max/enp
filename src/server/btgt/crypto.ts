// Authenticated encryption (AES-256-GCM) for the persisted BTGT session.
// The key comes from BTGT_SESSION_ENCRYPTION_KEY (outside the database); any
// passphrase is stretched to 32 bytes with scrypt. Without a key the session is
// simply not persisted (each cron run logs in again).
import crypto from "crypto";

const VERSION = "v1";

function keyFrom(secret: string): Buffer {
  return crypto.scryptSync(secret, "mixel-btgt-session", 32);
}

export function encryptText(plain: string, secret: string): string {
  if (secret.length < 16) throw new Error("BTGT_SESSION_ENCRYPTION_KEY must be at least 16 characters");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

/** Returns null when the value was tampered with, or the key changed. */
export function decryptText(payload: string, secret: string): string | null {
  try {
    const [v, iv, tag, data] = payload.split(".");
    if (v !== VERSION || !iv || !tag || !data) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
