import { beforeAll, describe, expect, it } from "vitest";

describe("secret encryption", () => {
  let enc: typeof import("./crypto");
  beforeAll(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = "test-key-material-that-is-long-enough-0123456789";
    enc = await import("./crypto");
  });

  it("round-trips and never returns the plaintext in the stored form", () => {
    const stored = enc.encryptSecret("sk-ant-secret-value");
    expect(stored).not.toContain("sk-ant");
    expect(stored.startsWith("v1:")).toBe(true);
    expect(enc.decryptSecret(stored)).toBe("sk-ant-secret-value");
  });

  it("uses a fresh nonce each time", () => {
    expect(enc.encryptSecret("same")).not.toBe(enc.encryptSecret("same"));
  });

  it("rejects tampered ciphertext", () => {
    const stored = enc.encryptSecret("value");
    const parts = stored.split(":");
    const body = Buffer.from(parts[3], "base64url");
    body[0] ^= 1;
    parts[3] = body.toString("base64url");
    expect(() => enc.decryptSecret(parts.join(":"))).toThrow();
  });

  it("masks keys for display", () => {
    expect(enc.last4("sk-abcdef123456")).toBe("3456");
    expect(enc.last4("ab")).toBe("ab");
  });
});
