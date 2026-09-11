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

export interface OdooShRepoPayload {
  id: number;
  name: string;
  owner: string;
  odoo_branch: string;
  project_name: string;
  technical_name: string;
  project_url: string;
  subscription_validity: string;
  url: string;
  production_build_id: [number, string];
  days_left: number;
  user_is_admin: boolean;
  collaborators: string[];
  subscription_code: string;
  notification_counts?: {
    unseen_count: number;
    unseen_max_level: string;
    count_by_level: Record<string, number>;
    items: unknown[];
  };
  geolocation: string;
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
