import { CookieRecord } from "../odoo/types";

const ODOO_SH_HOSTS = ["www.odoo.sh", ".odoo.sh", "odoo.sh"];

function isExpired(cookie: CookieRecord): boolean {
  if (cookie.expiry === 0) return false;
  return cookie.expiry < Date.now();
}

function domainMatches(host: string, cookieDomain: string): boolean {
  const normalizedHost = host.toLowerCase();
  const normalizedCookieDomain = cookieDomain.toLowerCase();

  if (normalizedCookieDomain === normalizedHost) return true;
  if (normalizedCookieDomain.startsWith(".")) {
    const suffix = normalizedCookieDomain.slice(1);
    return normalizedHost === suffix || normalizedHost.endsWith("." + suffix);
  }
  // A cookie set for "odoo.sh" should also apply to "www.odoo.sh".
  if (normalizedHost === normalizedCookieDomain || normalizedHost.endsWith("." + normalizedCookieDomain)) {
    return true;
  }
  return false;
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (!cookiePath) return true;
  const cp = cookiePath.endsWith("/") ? cookiePath : cookiePath + "/";
  return requestPath === cookiePath || requestPath.startsWith(cp);
}

export function filterCookiesForRequest(
  cookies: CookieRecord[],
  requestUrl: string
): CookieRecord[] {
  const url = new URL(requestUrl);

  return cookies.filter((cookie) => {
    if (isExpired(cookie)) return false;
    if (!ODOO_SH_HOSTS.some((host) => domainMatches(url.hostname, cookie.domain))) {
      return false;
    }
    if (!pathMatches(url.pathname, cookie.path)) return false;
    if (cookie.secure && url.protocol !== "https:") return false;
    return true;
  });
}

export function buildCookieHeader(cookies: CookieRecord[]): string {
  const sorted = [...cookies].sort((a, b) => {
    if (a.domain !== b.domain) return a.domain.localeCompare(b.domain);
    if (a.path !== b.path) return b.path.localeCompare(a.path); // more specific first
    return a.name.localeCompare(b.name);
  });

  return sorted.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}
