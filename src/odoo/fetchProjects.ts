import { BrowserProfile, CookieRecord, FetchResult } from "./types";
import { readChromiumCookies } from "../auth/chromiumCookies";
import { readFirefoxCookies } from "../auth/firefoxCookies";
import { buildCookieHeader, filterCookiesForRequest } from "../auth/cookieHeader";
import { parseProjects } from "./parseProjects";

const ODOO_SH_PROJECT_URL = "https://www.odoo.sh/project";
const FETCH_TIMEOUT_MS = 15_000;

export interface FetchError {
  type: "no-profiles" | "keychain" | "cookie-read" | "auth" | "network" | "parse";
  message: string;
  details?: string;
  diagnostics?: ProfileDiagnostic[];
}

export interface ProfileDiagnostic {
  browser: string;
  profile: string;
  dbPath: string;
  rawCookieCount: number;
  rawCookieNames: string[];
  decryptedCookies: Array<{ name: string; host: string; decrypted: boolean; filtered: boolean }>;
  cookieCount: number;
  cookieNames: string[];
  status?: number;
  finalUrl?: string;
  authenticated?: boolean;
  keychainError?: string;
  readError?: string;
  networkError?: string;
  hasSessionInfo?: boolean;
  sessionIsPublic?: boolean;
}

export type FetchProjectsResult =
  | { ok: true; data: FetchResult }
  | { ok: false; error: FetchError };

function parseSessionInfo(html: string): { is_public?: boolean } | undefined {
  const startMarker = "odoo.__session_info__";
  const startIdx = html.indexOf(startMarker);
  if (startIdx === -1) return undefined;

  const assignmentIdx = html.indexOf("=", startIdx + startMarker.length);
  if (assignmentIdx === -1) return undefined;

  let braceDepth = 0;
  let inString: string | undefined;
  let escapeNext = false;
  let contentStart = -1;

  for (let i = assignmentIdx + 1; i < html.length; i++) {
    const char = html[i];

    if (escapeNext) {
      escapeNext = false;
      continue;
    }

    if (inString) {
      if (char === "\\") {
        escapeNext = true;
      } else if (char === inString) {
        inString = undefined;
      }
      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      inString = char;
      continue;
    }

    if (char === "{") {
      if (braceDepth === 0) {
        contentStart = i;
      }
      braceDepth++;
      continue;
    }

    if (char === "}") {
      braceDepth--;
      if (braceDepth === 0 && contentStart !== -1) {
        const jsonText = html.slice(contentStart, i + 1);
        try {
          return JSON.parse(jsonText) as { is_public?: boolean };
        } catch {
          return undefined;
        }
      }
    }
  }

  return undefined;
}

function isAuthenticated(html: string, finalUrl: string): boolean {
  if (finalUrl.includes("/web/login")) return false;

  const sessionInfo = parseSessionInfo(html);
  if (sessionInfo) {
    if (sessionInfo.is_public === false) return true;
    if (sessionInfo.is_public === true) return false;
  }

  // Structural check for the authenticated project list page.
  const hasProjectsStructure =
    html.includes('class="o_project_card_container"') ||
    html.includes("Your Projects") ||
    html.includes("data-name=");

  return hasProjectsStructure;
}

function getBrowserUserAgent(browser: string): string {
  // Chrome 126 on macOS Sonoma
  const chromeUa =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  if (browser === "edge") {
    return chromeUa.replace("Chrome/126.0.0.0", "Edg/126.0.0.0");
  }
  if (browser === "brave") {
    return chromeUa;
  }
  if (browser === "vivaldi") {
    return chromeUa;
  }
  // Firefox
  return "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:127.0) Gecko/20100101 Firefox/127.0";
}

async function fetchWithCookies(
  cookieHeader: string,
  browser: string
): Promise<{
  ok: boolean;
  html: string;
  finalUrl: string;
  status: number;
  error?: string;
}> {
  try {
    const response = await fetch(ODOO_SH_PROJECT_URL, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": getBrowserUserAgent(browser),
        "Upgrade-Insecure-Requests": "1",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        Cookie: cookieHeader,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    const html = await response.text();
    return {
      ok: response.ok,
      html,
      finalUrl: response.url,
      status: response.status,
    };
  } catch (error) {
    return {
      ok: false,
      html: "",
      finalUrl: "",
      status: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function readCookiesForProfile(profile: BrowserProfile): Promise<{
  cookies: CookieRecord[];
  keyError?: string;
  readError?: string;
}> {
  if (profile.type === "chromium" && profile.keychainService) {
    const result = await readChromiumCookies(profile.cookieDbPath, profile.keychainService);
    return { cookies: result.cookies, keyError: result.keyError, readError: result.readError };
  }

  if (profile.type === "firefox") {
    const cookies = await readFirefoxCookies(profile.cookieDbPath);
    return { cookies };
  }

  return { cookies: [] };
}

export async function fetchProjects(profiles: BrowserProfile[]): Promise<FetchProjectsResult> {
  if (profiles.length === 0) {
    return {
      ok: false,
      error: {
        type: "no-profiles",
        message:
          "No supported browser profiles found. Log into Odoo.sh in Chrome, Brave, Edge, Vivaldi, or Firefox.",
      },
    };
  }

  const diagnostics: ProfileDiagnostic[] = [];
  let lastKeychainError: string | undefined;
  let lastReadError: string | undefined;
  let lastAuthError: string | undefined;
  let lastNetworkError: string | undefined;

  for (const profile of profiles) {
    const diag: ProfileDiagnostic = {
      browser: profile.browser,
      profile: profile.profileName,
      dbPath: profile.cookieDbPath,
      rawCookieCount: 0,
      rawCookieNames: [],
      decryptedCookies: [],
      cookieCount: 0,
      cookieNames: [],
    };
    diagnostics.push(diag);

    let cookies: CookieRecord[];

    try {
      const readResult = await readCookiesForProfile(profile);
      cookies = readResult.cookies;
      diag.rawCookieCount = cookies.length;
      diag.rawCookieNames = cookies.map((c) => c.name);
      diag.decryptedCookies = cookies.map((c) => ({
        name: c.name,
        host: c.domain,
        decrypted: c.value.length > 0,
        filtered: false,
      }));
      if (readResult.keyError) {
        diag.keychainError = readResult.keyError;
        lastKeychainError = `${profile.browser} keychain: ${readResult.keyError}`;
        continue;
      }
      if (readResult.readError) {
        diag.readError = readResult.readError;
        lastReadError = `${profile.browser} cookie DB: ${readResult.readError}`;
        continue;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diag.readError = message;
      lastAuthError = message;
      continue;
    }

    const filtered = filterCookiesForRequest(cookies, ODOO_SH_PROJECT_URL);
    const filteredNames = new Set(filtered.map((c) => c.name));
    diag.decryptedCookies = cookies.map((c) => ({
      name: c.name,
      host: c.domain,
      decrypted: c.value.length > 0,
      filtered: filteredNames.has(c.name),
    }));
    diag.cookieCount = filtered.length;
    diag.cookieNames = filtered.map((c) => c.name);
    if (filtered.length === 0) continue;

    const cookieHeader = buildCookieHeader(filtered);
    const fetchResult = await fetchWithCookies(cookieHeader, profile.browser);
    diag.status = fetchResult.status;
    diag.finalUrl = fetchResult.finalUrl;
    diag.authenticated = isAuthenticated(fetchResult.html, fetchResult.finalUrl);
    diag.hasSessionInfo = fetchResult.html.includes("odoo.__session_info__");
    if (diag.hasSessionInfo) {
      diag.sessionIsPublic = parseSessionInfo(fetchResult.html)?.is_public;
    }

    if (!fetchResult.ok) {
      diag.networkError = fetchResult.error || `HTTP ${fetchResult.status}`;
      lastNetworkError = diag.networkError;
      continue;
    }

    if (!isAuthenticated(fetchResult.html, fetchResult.finalUrl)) {
      diag.authenticated = false;
      lastAuthError = `Profile ${profile.browser}/${profile.profileName} returned an unauthenticated page.`;
      continue;
    }

    try {
      const projects = parseProjects(fetchResult.html);
      return {
        ok: true,
        data: {
          sourceBrowser: profile.browser,
          sourceProfile: profile.profileName,
          projects,
        },
      };
    } catch (error) {
      return {
        ok: false,
        error: {
          type: "parse",
          message: "Could not parse the Odoo.sh project page. The page structure may have changed.",
          details: error instanceof Error ? error.message : String(error),
          diagnostics,
        },
      };
    }
  }

  if (lastKeychainError) {
    return {
      ok: false,
      error: {
        type: "keychain",
        message: "Could not decrypt Chromium cookies. Allow Keychain access for the browser's Safe Storage item.",
        details: lastKeychainError,
        diagnostics,
      },
    };
  }

  if (lastReadError) {
    return {
      ok: false,
      error: {
        type: "cookie-read",
        message: "Could not read the browser's cookie database. Make sure the browser is not locking its cookie file.",
        details: lastReadError,
        diagnostics,
      },
    };
  }

  if (lastAuthError) {
    return {
      ok: false,
      error: {
        type: "auth",
        message: "You are not signed into Odoo.sh. Visit https://www.odoo.sh/project in a supported browser and sign in.",
        details: lastAuthError,
        diagnostics,
      },
    };
  }

  return {
    ok: false,
    error: {
      type: "network",
      message: "Could not reach Odoo.sh. Check your connection and try again.",
      details: lastNetworkError,
      diagnostics,
    },
  };
}
