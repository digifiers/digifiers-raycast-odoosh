# CodexBar Cookie Architecture — Raycast Extension Reference

Based on [steipete/CodexBar](https://github.com/steipete/CodexBar) (Swift, macOS 14+, MIT).

## Overview

CodexBar reads existing authenticated browser sessions from disk to hit providers' usage APIs. No separate login flow needed — it piggybacks on cookies stored by Chrome, Safari, and Firefox.

---

## Browser Cookie Locations

| Browser | Path | Format | Encrypted |
|---------|------|--------|-----------|
| **Safari** | `~/Library/Cookies/Cookies.binarycookies` | Apple binary format | No |
| **Chrome** | `~/Library/Application Support/Google/Chrome/*/Network/Cookies` | SQLite | **Yes** (AES-CBC via Keychain) |
| **Brave / Edge / Vivaldi** | `~/Library/Application Support/<Browser>/*/Network/Cookies` | SQLite | Yes (same scheme) |
| **Firefox** | `~/Library/Application Support/Firefox/Profiles/*.default/cookies.sqlite` | SQLite | No |

---

## Chrome Cookie Decryption (the hard one)

Chrome encrypts `encrypted_value` with AES-128-CBC. The key is derived from the **"Chrome Safe Storage"** password in the macOS Keychain.

### Step-by-step

1. **Fetch the password** from Keychain:
   ```
   security find-generic-password -s "Chrome Safe Storage" -w
   ```
   This triggers a macOS permission prompt on first call. After "Always Allow", subsequent calls are silent.

2. **Derive AES key** (PBKDF2-HMAC-SHA1):
   ```
   salt = "saltysalt"    # hardcoded by Chrome
   iterations = 1003     # hardcoded by Chrome
   key = PBKDF2(password, salt, 1003, 16, "sha1")
   ```

3. **Decrypt each cookie** (AES-128-CBC):
   ```
   iv = 0x20 * 16            # 16 bytes of space (0x20)
   payload = encrypted_value.dropFirst(3)  # strip "v10" prefix
   plaintext = AES-CBC-Decrypt(key, iv, payload)
   plaintext = plaintext.dropFirst(32)     # strip Chrome's internal prefix
   ```

4. **Fallback**: Chrome may also store smaller cookies in the plaintext `value` column (non-encrypted). Check that first.

### For other Chromium forks

Each browser has its own Keychain service label. Examples:

| Browser | Keychain service |
|---------|-----------------|
| Chrome | `Chrome Safe Storage` |
| Brave | `Brave Safe Storage` |
| Microsoft Edge | `Microsoft Edge Safe Storage` |
| Vivaldi | `Vivaldi Safe Storage` |

The algorithm is identical. Just change the service name in the `security` call.

---

## Safari Binary Cookies

Safari stores cookies in a proprietary binary format at:
```
~/Library/Cookies/Cookies.binarycookies
```

The format:
- **Header**: `cook` magic bytes + page count + page sizes
- **Pages**: Each page has `numCookies`, cookie data offsets
- **Cookie entries**: `name`, `value`, `domain`, `path`, `expiry`, flags, `port`

This requires Full Disk Access permission on macOS. A pure-JS parser is feasible but non-trivial (~200 LOC). Consider skipping Safari support if you're building a minimal v1.

---

## Firefox (Gecko) Cookies

Firefox stores cookies in plain SQLite:
```
~/Library/Application Support/Firefox/Profiles/*.default/cookies.sqlite
```

Query:
```sql
SELECT host, name, path, value, expiry, isSecure, isHttpOnly
FROM moz_cookies
WHERE host LIKE '%domain.com'
```

No decryption needed. Use `sql.js` in Node.js.

---

## Cookie to API call flow

For each provider (Cursor, Claude, etc.):

1. **Cache check** — See if a validated cookie header exists in the Keychain cache (CodexBar caches via `SecItemAdd`). In a Raycast extension, you'd cache in `localStorage` or a JSON file.

2. **Browser scan** — Iterate browsers in priority order (Safari → Chrome → Firefox), querying cookies for the provider's domain(s).

3. **Known cookie names** — Each provider has specific required cookies:

   | Provider | Required cookie(s) | API endpoint(s) |
   |----------|-------------------|-----------------|
   | Cursor | `WorkosCursorSessionToken`, `__Secure-next-auth.session-token` | `cursor.com/api/usage-summary` |
   | Claude | `sessionKey` (prefix `sk-ant-...`) | `claude.ai/api/organizations/{id}/usage` |
   | ChatGPT/Codex | session cookies for `chatgpt.com` | `chatgpt.com/backend-api/wham/usage` |
   | Grok | session cookies for `grok.com` | `grok.com/api/billing` |

4. **API request** — Send cookies as `Cookie:` header:
   ```
   GET https://cursor.com/api/usage-summary
   Cookie: WorkosCursorSessionToken=<token>
   ```

5. **On success** — Cache the header for reuse on next refresh. On 401/403 — clear cache, retry browser import.

---

## macOS permissions summary

| Permission | Why needed | Raycast workaround |
|------------|-----------|-------------------|
| **Keychain access** | Chrome cookie decryption ("Chrome Safe Storage") | Use `security` CLI via `child_process` — triggers the same system dialog |
| **Full Disk Access** | Safari cookie file reading | Inherently needed for Safari; skip Safari to avoid this |
| **Files & Folders** | Local SQLite databases | None — extensions can read `~/Library/Application Support/` without special permission (Raycast has TCC consent) |

---

## Implementation notes for a Raycast extension (Node.js/TypeScript)

### Dependencies

- `sql.js` — Pure JS SQLite (no native binary) for reading Chrome/Firefox cookie DBs
- No native addons needed — Chrome decryption uses Node's built-in `crypto` module

### Chrome + Firefox readers

```typescript
import initSqlJs, { Database } from "sql.js";

// Chrome — reads from Network/Cookies or Cookies
async function readChromeCookies(dbPath: string): Promise<CookieRow[]> {
  const buffer = fs.readFileSync(dbPath);
  const SQL = await initSqlJs();
  const db = new SQL.Database(buffer);
  const results = db.exec(
    `SELECT host_key, name, path, value, encrypted_value
     FROM cookies WHERE host_key LIKE '%cursor.com%'`
  );
  return results;
}

// Firefox — reads from cookies.sqlite
async function readFirefoxCookies(dbPath: string): Promise<CookieRow[]> {
  // Same pattern, query: SELECT host, name, path, value FROM moz_cookies ...
}
```

### Chrome decryption helper

```typescript
import crypto from "node:crypto";
import { execSync } from "node:child_process";

function getChromeKey(): Buffer {
  const password = execSync(
    `security find-generic-password -s "Chrome Safe Storage" -w`
  ).toString().trim();
  return crypto.pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
}

function decryptChromeCookie(encrypted: Buffer, key: Buffer): string {
  const iv = Buffer.alloc(16, 0x20); // 16 bytes of 0x20
  const payload = encrypted.subarray(3); // strip "v10"
  const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
  const decrypted = Buffer.concat([
    decipher.update(payload),
    decipher.final(),
  ]);
  return decrypted.subarray(32).toString("utf8"); // strip Chrome prefix
}
```

### Important edge cases

- **WAL/SHM files** — Chrome's cookie DB may have Write-Ahead Log (`.sqlite-wal`) and Shared Memory (`.sqlite-shm`) files. Always **copy the DB to a temp file** before reading to avoid corruption or locked-database errors (`SQLITE_BUSY`).
- **Keychain prompt handling** — The `security` CLI call will display a macOS dialog the first time. You can't suppress it from Node.js. Consider pre-warming by calling it once at activation.
- **DB format changes** — Chrome switches between `Cookies` (legacy) and `Network/Cookies`. Check both paths. On macOS 14+, the default is `Network/Cookies`.

---

## Source files in CodexBar (for deeper reference)

| File | What it contains |
|------|-----------------|
| `Sources/CodexBarCore/BrowserCookieImportOrder.swift` | Browser enum, import order, Keychain usage flags |
| `Sources/CodexBarCore/BrowserDetection.swift` | Browser installation + profile data detection with TTL cache |
| `Sources/CodexBarCore/CookieHeaderCache.swift` | Keychain-backed cookie cache with concurrency-safe display snapshots |
| `Sources/CodexBarCore/CookieHeaderNormalizer.swift` | Strips `-H 'Cookie: ...'` wrappers, validates syntax |
| `Sources/CodexBarCore/Providers/Cursor/CursorStatusProbe.swift` | Full example: cookie import → API call → cache → fallback chain for Cursor |
| `SweetCookieKit/Sources/SweetCookieKit/ChromeCookieImporter.swift` | Chrome decryption: Keychain fetch → PBKDF2 → AES-CBC |
| `SweetCookieKit/Sources/SweetCookieKit/SafariCookieImporter.swift` | Safari binary cookie parser |
| `SweetCookieKit/Sources/SweetCookieKit/GeckoCookieImporter.swift` | Firefox SQLite cookie reader |
