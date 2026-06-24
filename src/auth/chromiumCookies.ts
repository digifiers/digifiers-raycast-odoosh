import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CookieRecord } from "../odoo/types";
import { loadDatabase } from "./sqlJsLoader";

const execFileAsync = promisify(execFile);

async function getKeychainPassword(service: string): Promise<string> {
  const { stdout } = await execFileAsync("security", [
    "find-generic-password",
    "-s",
    service,
    "-w",
  ]);
  return stdout.trim();
}

function deriveKey(password: string): Buffer {
  return crypto.pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
}

function looksLikeCookieValue(buffer: Buffer): boolean {
  if (buffer.length === 0) return false;
  for (const byte of buffer) {
    if (byte === 0) return false;
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) return false;
    if (byte === 0x7f) return false;
  }
  return true;
}

function stripPkcs7Padding(buffer: Buffer): Buffer {
  if (buffer.length === 0) return buffer;
  const padLength = buffer[buffer.length - 1];
  if (padLength < 1 || padLength > 16) return buffer;
  for (let i = 0; i < padLength; i++) {
    if (buffer[buffer.length - 1 - i] !== padLength) {
      return buffer;
    }
  }
  return buffer.subarray(0, buffer.length - padLength);
}

function stripChromePrefix(plaintext: Buffer): string {
  // Chrome prefixes the plaintext with a 16- or 32-byte host digest and pads
  // the whole plaintext with PKCS7. Compute both candidates and prefer the one
  // whose stripped value is longest and printable.
  const candidates = [
    { value: stripPkcs7Padding(plaintext.subarray(32)), prefixLen: 32 },
    { value: stripPkcs7Padding(plaintext.subarray(16)), prefixLen: 16 },
  ];

  const valid = candidates.filter((c) => c.value.length > 0 && looksLikeCookieValue(c.value));
  if (valid.length > 0) {
    // Prefer the candidate that kept more bytes (i.e. stripped the shorter
    // prefix) as long as it is valid. That means a real 16-byte prefix wins
    // over a 32-byte prefix when both yield printable text.
    valid.sort((a, b) => b.value.length - a.value.length);
    return valid[0].value.toString("utf8");
  }

  // Last resort: strip padding and return everything after the first null byte.
  const unpadded = stripPkcs7Padding(plaintext);
  let start = 0;
  while (start < unpadded.length && unpadded[start] === 0) {
    start++;
  }
  return unpadded.subarray(start).toString("utf8").replace(/\u0000/g, "");
}

function chromeExpiryToUnixMs(expiresUtc: number): number {
  if (expiresUtc === 0) return 0;

  const fileTime = BigInt.asIntN(64, BigInt(expiresUtc));
  const now = Date.now();
  const reasonableMin = Date.UTC(2020, 0, 1);
  const reasonableMax = Date.UTC(2040, 0, 1);

  // Standard Chrome: 100-nanosecond intervals since 1601-01-01.
  const standardUnixMs = Number((fileTime - 116444736000000000n) / 10000n);
  if (standardUnixMs >= reasonableMin && standardUnixMs <= reasonableMax) {
    return standardUnixMs;
  }

  // Some legacy/variant DBs store microseconds since 1601-01-01.
  const microUnixMs = Number((fileTime - 11644473600000000n) / 1000n);
  if (microUnixMs >= reasonableMin && microUnixMs <= reasonableMax) {
    return microUnixMs;
  }

  // If both are in the future, pick the nearer one.
  if (standardUnixMs > now && microUnixMs > now) {
    return standardUnixMs < microUnixMs ? standardUnixMs : microUnixMs;
  }
  if (standardUnixMs > now) return standardUnixMs;
  if (microUnixMs > now) return microUnixMs;

  return Number.MAX_SAFE_INTEGER;
}

export function decryptChromiumCookie(encrypted: Buffer, key: Buffer): string {
  if (encrypted.length < 3) {
    return "";
  }

  const prefix = encrypted.subarray(0, 3).toString("ascii");
  const iv = Buffer.alloc(16, 0x20);

  if (prefix === "v10" || prefix === "v11") {
    const payload = encrypted.subarray(3);
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
    const decrypted = Buffer.concat([decipher.update(payload), decipher.final()]);
    return stripChromePrefix(decrypted);
  }

  // Older/unprefixed values are sometimes stored directly.
  return encrypted.toString("utf8");
}

async function withCopiedDb<T>(dbPath: string, fn: (tempPath: string) => Promise<T>): Promise<T> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "odoosh-cookies-"));
  const tempPath = path.join(tempDir, "cookies.sqlite");

  try {
    fs.copyFileSync(dbPath, tempPath);
    return await fn(tempPath);
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

export interface ChromiumReadResult {
  cookies: CookieRecord[];
  keyError?: string;
  readError?: string;
}

export async function readChromiumCookies(
  dbPath: string,
  keychainService: string
): Promise<ChromiumReadResult> {
  let key: Buffer | undefined;
  let keyError: string | undefined;

  try {
    const password = await getKeychainPassword(keychainService);
    key = deriveKey(password);
  } catch (error) {
    keyError = error instanceof Error ? error.message : String(error);
  }

  return withCopiedDb(dbPath, async (tempPath) => {
    try {
      const buffer = fs.readFileSync(tempPath);
      const db = await loadDatabase(buffer);

      const result = db.exec(
        `SELECT host_key, name, path, value, encrypted_value, expires_utc, is_secure, is_httponly
         FROM cookies
         WHERE host_key LIKE '%odoo.sh%'`
      );

      const cookies: CookieRecord[] = [];
      const rows = result[0]?.values ?? [];

      for (const row of rows) {
        const hostKey = String(row[0]);
        const name = String(row[1]);
        const cookiePath = String(row[2]);
        const plainValue = String(row[3] ?? "");
        const encryptedValue = row[4] as number[] | null;
        const expiresUtc = Number(row[5] ?? 0);
        const isSecure = Boolean(row[6]);
        const isHttpOnly = Boolean(row[7]);

        let value = plainValue;
        if (!value && encryptedValue && key) {
          const encryptedBuffer = Buffer.from(encryptedValue);
          try {
            value = decryptChromiumCookie(encryptedBuffer, key);
          } catch (error) {
            value = "";
          }
        }

        if (!value) continue;

        cookies.push({
          domain: hostKey,
          name,
          path: cookiePath,
          value,
          expiry: chromeExpiryToUnixMs(expiresUtc),
          secure: isSecure,
          httpOnly: isHttpOnly,
        });
      }

      db.close();
      return { cookies, keyError };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { cookies: [], keyError, readError: message };
    }
  });
}
