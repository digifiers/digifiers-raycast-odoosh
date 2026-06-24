import { LocalStorage } from "@raycast/api";
import { CachedProjects } from "../odoo/types";
import { readCache, writeCache, isCacheFresh } from "../cache/projectCache";

const mockStorage = new Map<string, string>();

(LocalStorage.getItem as jest.MockedFunction<typeof LocalStorage.getItem>).mockImplementation(
  async (key: string) => mockStorage.get(key) ?? undefined
);
(LocalStorage.setItem as jest.MockedFunction<typeof LocalStorage.setItem>).mockImplementation(
  async (key: string, value: LocalStorage.Value) => {
    mockStorage.set(key, String(value));
  }
);
(LocalStorage.removeItem as jest.MockedFunction<typeof LocalStorage.removeItem>).mockImplementation(
  async (key: string) => {
    mockStorage.delete(key);
  }
);

function makeCache(date: Date): CachedProjects {
  return {
    fetchedAt: date.toISOString(),
    sourceBrowser: "firefox",
    sourceProfile: "test",
    projects: [
      {
        slug: "dacar",
        name: "dacar",
        projectUrl: "https://www.odoo.sh/project/dacar",
        collaborators: [],
      },
    ],
  };
}

describe("projectCache", () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  it("returns fresh cache immediately when within TTL", async () => {
    const cached = makeCache(new Date());
    await writeCache(cached);

    const result = await readCache("10");
    expect(result.isFresh).toBe(true);
    expect(result.data).toEqual(cached);
  });

  it("ignores expired cache on normal load", async () => {
    const cached = makeCache(new Date(Date.now() - 20 * 60 * 1000));
    await writeCache(cached);

    const result = await readCache("10");
    expect(result.isFresh).toBe(false);
    expect(result.isStale).toBe(true);
    expect(result.data).toEqual(cached);
  });

  it("can display stale cache when refresh fails", async () => {
    const cached = makeCache(new Date(Date.now() - 20 * 60 * 1000));
    await writeCache(cached);

    const result = await readCache("10");
    expect(result.isStale).toBe(true);
    expect(result.data?.projects).toHaveLength(1);
  });

  it("isCacheFresh respects TTL minutes preference", () => {
    const fresh = makeCache(new Date());
    expect(isCacheFresh(fresh, "10")).toBe(true);

    const stale = makeCache(new Date(Date.now() - 2 * 60 * 1000));
    expect(isCacheFresh(stale, "1")).toBe(false);
  });
});
