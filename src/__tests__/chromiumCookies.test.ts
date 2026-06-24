import crypto from "node:crypto";
import { decryptChromiumCookie } from "../auth/chromiumCookies";

function deriveKey(password: string): Buffer {
  return crypto.pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
}

function encryptChromiumCookie(plaintext: string, key: Buffer, prefixLength: 32 | 16 = 32): Buffer {
  const iv = Buffer.alloc(16, 0x20);
  const prefix = Buffer.alloc(prefixLength, 0); // Chrome host digest prefix placeholder
  const payloadContent = Buffer.from(plaintext, "utf8");
  const padLength = 16 - ((prefixLength + payloadContent.length) % 16);
  const padding = Buffer.alloc(padLength, padLength);
  const payload = Buffer.concat([prefix, payloadContent, padding]);
  const cipher = crypto.createCipheriv("aes-128-cbc", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([Buffer.from("v10"), encrypted]);
}

describe("decryptChromiumCookie", () => {
  it("round-trips an encrypted value and strips the 32-byte Chrome prefix", () => {
    const key = deriveKey("test-password");
    const original = "session_value_123";
    const encrypted = encryptChromiumCookie(original, key, 32);

    const decrypted = decryptChromiumCookie(encrypted, key);
    expect(decrypted).toBe(original);
  });

  it("round-trips an encrypted value and strips the 16-byte Chrome prefix", () => {
    const key = deriveKey("test-password");
    const original = "session_value_123";
    const encrypted = encryptChromiumCookie(original, key, 16);

    const decrypted = decryptChromiumCookie(encrypted, key);
    expect(decrypted).toBe(original);
  });

  it("returns unprefixed values as-is", () => {
    const key = deriveKey("test-password");
    const encrypted = Buffer.from("plain-text-value");
    expect(decryptChromiumCookie(encrypted, key)).toBe("plain-text-value");
  });

  it("handles short buffers", () => {
    const key = deriveKey("test-password");
    expect(decryptChromiumCookie(Buffer.from("ab"), key)).toBe("");
  });
});
