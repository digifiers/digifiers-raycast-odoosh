import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CookieRecord } from "../odoo/types";
import { loadDatabase } from "./sqlJsLoader";

function firefoxExpiryToUnixMs(expiry: number): number {
  if (expiry === 0) return 0;
  return expiry * 1000;
}

async function withCopiedDb<T>(dbPath: string, fn: (tempPath: string) => Promise<T>): Promise<T> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "odoosh-firefox-"));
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

export async function readFirefoxCookies(dbPath: string): Promise<CookieRecord[]> {
  return withCopiedDb(dbPath, async (tempPath) => {
    const buffer = fs.readFileSync(tempPath);
    const db = await loadDatabase(buffer);

    const result = db.exec(
      `SELECT host, name, path, value, expiry, isSecure, isHttpOnly
       FROM moz_cookies
       WHERE host LIKE '%odoo.sh%'`
    );

    const cookies: CookieRecord[] = [];
    const rows = result[0]?.values ?? [];

    for (const row of rows) {
      const host = String(row[0]);
      const name = String(row[1]);
      const cookiePath = String(row[2]);
      const value = String(row[3] ?? "");
      const expiry = Number(row[4] ?? 0);
      const isSecure = Boolean(row[5]);
      const isHttpOnly = Boolean(row[6]);

      if (!value) continue;

      cookies.push({
        domain: host,
        name,
        path: cookiePath,
        value,
        expiry: firefoxExpiryToUnixMs(expiry),
        secure: isSecure,
        httpOnly: isHttpOnly,
      });
    }

    db.close();
    return cookies;
  });
}
