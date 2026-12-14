import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for secrets at rest (bring-your-own API keys). The 256-bit key is derived from TOKEN_ENCRYPTION_KEY with SHA-256,
 * so any long random string works as the env value. Stored form: "v1:<iv>:<tag>:<ciphertext>", base64url parts.
 */
function key(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw || raw.length < 16) throw new Error("TOKEN_ENCRYPTION_KEY is missing or too short (use 32+ random characters).");
  return createHash("sha256").update(raw).digest();
}

export const encryptionReady = () => Boolean(process.env.TOKEN_ENCRYPTION_KEY && process.env.TOKEN_ENCRYPTION_KEY.length >= 16);

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(":");
}

export function decryptSecret(stored: string): string {
  const [v, iv, tag, body] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unknown secret format");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

export const last4 = (s: string) => s.slice(-4);
/** A saved key as people can recognise it: the first and last few characters only. Short values show only the end. */
export const maskKey = (s: string) => (s.length < 16 ? `••••${s.slice(-4)}` : `${s.slice(0, 6)}••••${s.slice(-4)}`);
