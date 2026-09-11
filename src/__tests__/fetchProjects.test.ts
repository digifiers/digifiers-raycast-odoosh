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

function rpcSuccess(result: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id: 0, result });
}

function rpcSessionExpired(): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: null,
    error: {
      code: 0,
      message: "Odoo Server Error",
      data: {
        name: "odoo.http.SessionExpiredException",
        debug: "",
        message: "Session expired",
        arguments: ["Session expired"],
        context: {},
      },
    },
  });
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

  it("treats a SessionExpiredException as unauthenticated", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/app/projects",
      text: async () => rpcSessionExpired(),
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.type).toBe("auth");
    }
  });

  it("posts the JSON-RPC payload to the projects endpoint with cookies", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/app/projects",
      text: async () => rpcSuccess({ repos: [] }),
    });
    global.fetch = fetchMock;

    const result = await fetchProjects([await makeProfile()]);

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://www.odoo.sh/app/projects");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ id: 0, jsonrpc: "2.0", method: "call", params: {} });
    expect(init.headers.Cookie).toContain("session_id=test-session");
    expect(init.headers["Content-Type"]).toBe("application/json");
  });

  it("returns parsed projects from an authenticated response", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/app/projects",
      text: async () =>
        rpcSuccess({
          hosting_user_id: 83053,
          repos: [
            {
              id: 218817,
              name: "dacar-odoo",
              owner: "enshift",
              odoo_branch: "17.0",
              project_name: "dacar",
              technical_name: "enshift-dacar-odoo-218817",
              project_url: "https://www.odoo.sh/project/dacar",
              subscription_validity: "valid",
              url: "https://github.com/enshift/dacar-odoo.git",
              production_build_id: [10692752, "enshift-dacar-odoo-main-10692752"],
              days_left: 0,
              user_is_admin: true,
              collaborators: ["hansds"],
              subscription_code: "M231129110357707",
              notification_counts: {
                unseen_count: 0,
                unseen_max_level: "info",
                count_by_level: {},
                items: [],
              },
              geolocation: "Europe",
            },
          ],
        }),
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.projects).toHaveLength(1);
      expect(result.data.projects[0].slug).toBe("dacar");
      expect(result.data.sourceBrowser).toBe("firefox");
    }
  });

  it("treats an authenticated zero-project response as valid", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/app/projects",
      text: async () => rpcSuccess({ hosting_user_id: 1, repos: [] }),
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.projects).toEqual([]);
    }
  });

  it("returns a parse error for a non-JSON response", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://www.odoo.sh/app/projects",
      text: async () => "<html>Gateway error</html>",
    });

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.type).toBe("parse");
    }
  });

  it("returns a network error when the request fails", async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error("getaddrinfo ENOTFOUND"));

    const result = await fetchProjects([await makeProfile()]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.type).toBe("network");
      expect(result.error.details).toContain("ENOTFOUND");
    }
  });
});
