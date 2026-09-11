import { BrowserProfile, CookieRecord, FetchResult } from "./types";
import { readChromiumCookies } from "../auth/chromiumCookies";
import { readFirefoxCookies } from "../auth/firefoxCookies";
import { buildCookieHeader, filterCookiesForRequest } from "../auth/cookieHeader";
import { parseProjects } from "./parseProjects";

const ODOO_SH_API_URL = "https://www.odoo.sh/app/projects";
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
  rpcError?: string;
}

export type FetchProjectsResult =
  | { ok: true; data: FetchResult }
  | { ok: false; error: FetchError };

interface JsonRpcError {
  code?: number;
  message?: string;
  data?: { name?: string; message?: string };
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | null;
  result?: unknown;
  error?: JsonRpcError;
}

function isSessionExpired(error: JsonRpcError): boolean {
  const name = error.data?.name || "";
  const message = error.data?.message || error.message || "";
  return name === "odoo.http.SessionExpiredException" || message.includes("Session expired");
}

function describeRpcError(error: JsonRpcError): string {
  const name = error.data?.name || error.message || "Unknown JSON-RPC error";
  const detail = error.data?.message && error.data.message !== name ? `: ${error.data.message}` : "";
  return `${name}${detail}`;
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

async function fetchProjectsApi(
  cookieHeader: string,
  browser: string
): Promise<{
  ok: boolean;
  body: string;
  finalUrl: string;
  status: number;
  error?: string;
}> {
  try {
    const response = await fetch(ODOO_SH_API_URL, {
      method: "POST",
      headers: {
        Accept: "*/*",
        "Content-Type": "application/json",
        "User-Agent": getBrowserUserAgent(browser),
        Origin: "https://www.odoo.sh",
        Referer: ODOO_SH_PROJECT_URL,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({ id: 0, jsonrpc: "2.0", method: "call", params: {} }),
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    const body = await response.text();
    return {
      ok: response.ok,
      body,
      finalUrl: response.url,
      status: response.status,
    };
  } catch (error) {
    return {
      ok: false,
      body: "",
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
  let lastParseError: string | undefined;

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

    const filtered = filterCookiesForRequest(cookies, ODOO_SH_API_URL);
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
    const fetchResult = await fetchProjectsApi(cookieHeader, profile.browser);
    diag.status = fetchResult.status;
    diag.finalUrl = fetchResult.finalUrl;

    if (!fetchResult.ok) {
      diag.networkError = fetchResult.error || `HTTP ${fetchResult.status}`;
      lastNetworkError = diag.networkError;
      continue;
    }

    let payload: JsonRpcResponse;
    try {
      payload = JSON.parse(fetchResult.body) as JsonRpcResponse;
    } catch {
      diag.rpcError = "Response was not valid JSON";
      lastParseError = `Profile ${profile.browser}/${profile.profileName} returned a non-JSON response.`;
      continue;
    }

    if (payload.error) {
      diag.rpcError = describeRpcError(payload.error);
      diag.authenticated = false;
      if (isSessionExpired(payload.error)) {
        lastAuthError = `Profile ${profile.browser}/${profile.profileName} has an expired Odoo.sh session.`;
      } else {
        lastNetworkError = `Odoo.sh API error: ${describeRpcError(payload.error)}`;
      }
      continue;
    }

    diag.authenticated = true;

    try {
      const projects = parseProjects(payload.result);
      return {
        ok: true,
        data: {
          sourceBrowser: profile.browser,
          sourceProfile: profile.profileName,
          projects,
        },
      };
    } catch (error) {
      diag.rpcError = error instanceof Error ? error.message : String(error);
      lastParseError = `Could not parse the Odoo.sh API response. The API may have changed. ${diag.rpcError}`;
      continue;
    }
  }

  if (lastParseError) {
    return {
      ok: false,
      error: {
        type: "parse",
        message: "Could not parse the Odoo.sh API response. The API structure may have changed.",
        details: lastParseError,
        diagnostics,
      },
    };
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
