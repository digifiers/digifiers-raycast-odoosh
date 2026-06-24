export interface OdooShProject {
  slug: string;
  name: string;
  projectUrl: string;
  settingsUrl?: string;
  githubUrl?: string;
  license?: string;
  status?: string;
  version?: string;
  location?: string;
  subscriptionCode?: string;
  collaborators: string[];
  notificationCount?: number;
}

export interface BrowserProfile {
  browser: string;
  profileName: string;
  type: "chromium" | "firefox" | "safari";
  cookieDbPath: string;
  keychainService?: string;
}

export interface CookieRecord {
  domain: string;
  name: string;
  path: string;
  value: string;
  expiry: number;
  secure: boolean;
  httpOnly: boolean;
}

export interface FetchResult {
  sourceBrowser: string;
  sourceProfile: string;
  projects: OdooShProject[];
}

export interface CachedProjects {
  fetchedAt: string;
  sourceBrowser: string;
  sourceProfile: string;
  projects: OdooShProject[];
}
