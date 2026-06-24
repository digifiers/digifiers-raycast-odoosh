import { LocalStorage } from "@raycast/api";
import { CachedProjects } from "../odoo/types";

const CACHE_KEY = "odoo-sh-projects";

export interface CacheReadResult {
  data?: CachedProjects;
  isFresh: boolean;
  isStale: boolean;
}

function parseTtl(minutes: string | undefined): number {
  const parsed = Number(minutes);
  if (Number.isNaN(parsed) || parsed <= 0) return 10;
  return parsed;
}

export function isCacheFresh(cached: CachedProjects, ttlMinutes: string | undefined): boolean {
  const fetchedAt = new Date(cached.fetchedAt).getTime();
  if (Number.isNaN(fetchedAt)) return false;
  return Date.now() - fetchedAt < parseTtl(ttlMinutes) * 60 * 1000;
}

export async function readCache(ttlMinutes: string | undefined): Promise<CacheReadResult> {
  const raw = await LocalStorage.getItem<string>(CACHE_KEY);
  if (!raw) return { isFresh: false, isStale: false };

  try {
    const parsed = JSON.parse(raw) as CachedProjects;
    const fresh = isCacheFresh(parsed, ttlMinutes);
    return {
      data: parsed,
      isFresh: fresh,
      isStale: !fresh,
    };
  } catch {
    return { isFresh: false, isStale: false };
  }
}

export async function writeCache(data: CachedProjects): Promise<void> {
  await LocalStorage.setItem(CACHE_KEY, JSON.stringify(data));
}

export async function clearCache(): Promise<void> {
  await LocalStorage.removeItem(CACHE_KEY);
}
