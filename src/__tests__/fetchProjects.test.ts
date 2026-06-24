import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fetchProjects } from "../odoo/fetchProjects";
import { BrowserProfile } from "../odoo/types";
import { loadDatabase } from "../auth/sqlJsLoader";

async function createFirefoxCookieDb(
  dbPath: string,
  cookies: Array<{
    host: string;
    name: string;
    path: string;
    value: string;
  }>
): Promise<void> {
  const db = await loadDatabase(Buffer.alloc(0));
  db.run(
    `CREATE TABLE moz_cookies (
      id INTEGER PRIMARY KEY,
      host TEXT,
      name TEXT,
      path TEXT,
      value TEXT,
      expiry INTEGER,
      isSecure INTEGER,
      isHttpOnly INTEGER
    )`
  );

  const stmt = db.prepare(
    `INSERT INTO moz_cookies (host, name, path, value, expiry, isSecure, isHttpOnly)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  for (const cookie of cookies) {
    stmt.run([
      cookie.host,
      cookie.name,
      cookie.path,
      cookie.value,
      Math.floor(Date.now() / 1000) + 3600,
      1,
      1,
    ]);
  }
  stmt.free();

  const data = db.export();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.writeFileSync(dbPath, Buffer.from(data));
  db.close();
}

describe("fetchProjects", () => {
  const originalFetch = global.fetch;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "odoosh-test-"));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  async function makeProfile(): Promise<BrowserProfile> {
    const dbPath = path.join(tempDir, "cookies.sqlite");
    await createFirefoxCookieDb(dbPath, [
      { host: "www.odoo.sh", name: "session_id", path: "/", value: "test-session" },
    ]);
    return {
      browser: "firefox",
      profileName: "test",
      type: "firefox",
      cookieDbPath: dbPath,
    };
  }

  it("returns no-profiles when no profiles are provided", async () => {
    const result = await fetchProjects([]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.type).toBe("no-profiles");
    }
  });

  it("treats a login redirect as unauthenticated", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/web/login?redirect=/project",
      text: async () => "<html></html>",
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.type).toBe("auth");
    }
  });

  it("treats is_public true as unauthenticated", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/project",
      text: async () => `
        <html>
          <script>odoo = {}; odoo.__session_info__ = {"is_public": true};</script>
        </html>
      `,
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.type).toBe("auth");
    }
  });

  it("treats an authenticated zero-project page as valid", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/project",
      text: async () => `
        <html>
          <script>odoo = {}; odoo.__session_info__ = {"is_public": false};</script>
          <h1>Your Projects</h1>
        </html>
      `,
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.projects).toEqual([]);
    }
  });

  it("returns parsed projects from an authenticated page", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/project",
      text: async () => `
        <html>
          <script>odoo = {}; odoo.__session_info__ = {"is_public": false};</script>
          <div class="o_project_card_container" data-name="dacar">
            <a href="/project/dacar">dacar</a>
          </div>
        </html>
      `,
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.projects).toHaveLength(1);
      expect(result.data.projects[0].slug).toBe("dacar");
    }
  });
});
