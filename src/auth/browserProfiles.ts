import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { BrowserProfile } from "../odoo/types";

const HOME = os.homedir();

const CHROMIUM_BROWSERS: Array<{
  browser: string;
  dirName: string;
  keychainService: string;
}> = [
  { browser: "chrome", dirName: "Google/Chrome", keychainService: "Chrome Safe Storage" },
  { browser: "brave", dirName: "BraveSoftware/Brave-Browser", keychainService: "Brave Safe Storage" },
  { browser: "edge", dirName: "Microsoft Edge", keychainService: "Microsoft Edge Safe Storage" },
  { browser: "vivaldi", dirName: "Vivaldi", keychainService: "Vivaldi Safe Storage" },
];

function listDir(fullPath: string): string[] {
  try {
    return fs.readdirSync(fullPath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function fileExists(fullPath: string): boolean {
  try {
    fs.accessSync(fullPath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function discoverChromiumProfiles(browser: string, dirName: string, keychainService: string): BrowserProfile[] {
  const basePath = path.join(HOME, "Library/Application Support", dirName);
  const profiles = listDir(basePath);
  const result: BrowserProfile[] = [];

  for (const profile of profiles) {
    const modernDb = path.join(basePath, profile, "Network/Cookies");
    const legacyDb = path.join(basePath, profile, "Cookies");

    if (fileExists(modernDb)) {
      result.push({
        browser,
        profileName: profile,
        type: "chromium",
        cookieDbPath: modernDb,
        keychainService,
      });
    } else if (fileExists(legacyDb)) {
      result.push({
        browser,
        profileName: profile,
        type: "chromium",
        cookieDbPath: legacyDb,
        keychainService,
      });
    }
  }

  return result;
}

function discoverFirefoxProfiles(): BrowserProfile[] {
  const basePath = path.join(HOME, "Library/Application Support/Firefox/Profiles");
  const profiles = listDir(basePath);
  const result: BrowserProfile[] = [];

  for (const profile of profiles) {
    const dbPath = path.join(basePath, profile, "cookies.sqlite");
    if (fileExists(dbPath)) {
      result.push({
        browser: "firefox",
        profileName: profile,
        type: "firefox",
        cookieDbPath: dbPath,
      });
    }
  }

  return result;
}

function discoverSafariProfile(): BrowserProfile | undefined {
  const dbPath = path.join(HOME, "Library/Cookies/Cookies.binarycookies");
  if (fileExists(dbPath)) {
    return {
      browser: "safari",
      profileName: "default",
      type: "safari",
      cookieDbPath: dbPath,
    };
  }
  return undefined;
}

export function discoverProfiles(includeSafari = false): BrowserProfile[] {
  const profiles: BrowserProfile[] = [];

  for (const { browser, dirName, keychainService } of CHROMIUM_BROWSERS) {
    profiles.push(...discoverChromiumProfiles(browser, dirName, keychainService));
  }

  profiles.push(...discoverFirefoxProfiles());

  if (includeSafari) {
    const safari = discoverSafariProfile();
    if (safari) {
      profiles.push(safari);
    }
  }

  return profiles;
}

export function sortProfilesByPriority(profiles: BrowserProfile[], priority: string[]): BrowserProfile[] {
  const priorityMap = new Map(priority.map((name, index) => [name.toLowerCase(), index]));

  return [...profiles].sort((a, b) => {
    const pa = priorityMap.get(a.browser.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
    const pb = priorityMap.get(b.browser.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    return a.profileName.localeCompare(b.profileName);
  });
}
