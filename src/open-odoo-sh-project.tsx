import { useEffect, useState } from "react";
import type { JSX } from "react";
import {
  Action,
  ActionPanel,
  Clipboard,
  Icon,
  List,
  open,
  showToast,
  Toast,
  getPreferenceValues,
} from "@raycast/api";
import { discoverProfiles, sortProfilesByPriority } from "./auth/browserProfiles";
import { fetchProjects, FetchError, ProfileDiagnostic } from "./odoo/fetchProjects";
import { OdooShProject } from "./odoo/types";
import { readCache, writeCache } from "./cache/projectCache";

interface Preferences {
  browserPriority: string;
  projectCacheTtlMinutes: string;
  hiddenProjectSlugs: string;
  enableSafari: boolean;
}

function usePreferences(): Preferences {
  return getPreferenceValues<Preferences>();
}

function normalizeCommaList(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
}

function openProjectUrl(project: OdooShProject): Promise<void> {
  return open(project.projectUrl);
}

function openSettingsUrl(project: OdooShProject): Promise<void> {
  if (!project.settingsUrl) {
    return Promise.resolve();
  }
  return open(project.settingsUrl);
}

function openGithubUrl(project: OdooShProject): Promise<void> {
  if (!project.githubUrl) {
    return Promise.resolve();
  }
  return open(project.githubUrl);
}

async function copyProjectUrl(project: OdooShProject): Promise<void> {
  await Clipboard.copy(project.projectUrl);
  await showToast({ title: "Copied project URL", style: Toast.Style.Success });
}

function getSearchKeywords(project: OdooShProject): string[] {
  return [
    project.slug,
    project.status,
    project.version,
    project.location,
    project.githubUrl,
    ...project.collaborators,
  ].filter((part): part is string => Boolean(part));
}

function ProjectListItem({
  project,
  onRefresh,
}: {
  project: OdooShProject;
  onRefresh: () => void;
}): JSX.Element {
  const accessories: List.Item.Accessory[] = [];

  if (project.license) {
    accessories.push({ tag: project.license });
  }
  if (project.notificationCount !== undefined && project.notificationCount > 0) {
    accessories.push({
      icon: Icon.Bell,
      text: String(project.notificationCount),
      tooltip: `${project.notificationCount} notification(s)`,
    });
  }

  const subtitle = [project.status, project.version, project.location]
    .filter(Boolean)
    .join(" · ");

  return (
    <List.Item
      title={project.name}
      subtitle={subtitle}
      accessories={accessories}
      keywords={getSearchKeywords(project)}
      actions={
        <ActionPanel>
          <Action title="Open Project" icon={Icon.Globe} onAction={() => openProjectUrl(project)} />
          <Action
            title="Open Settings"
            icon={Icon.Gear}
            onAction={() => openSettingsUrl(project)}
            shortcut={{ modifiers: ["cmd"], key: "," }}
          />
          <Action
            title="Open GitHub Repository"
            icon={Icon.Link}
            onAction={() => openGithubUrl(project)}
            shortcut={{ modifiers: ["cmd", "shift"], key: "g" }}
          />
          <Action
            title="Copy Project URL"
            icon={Icon.Clipboard}
            onAction={() => copyProjectUrl(project)}
            shortcut={{ modifiers: ["cmd"], key: "c" }}
          />
          <Action
            title="Refresh Projects"
            icon={Icon.ArrowClockwise}
            onAction={onRefresh}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
          />
        </ActionPanel>
      }
    />
  );
}

function formatDiagnostics(diagnostics: ProfileDiagnostic[]): string {
  return diagnostics
    .map((d) => {
      const parts = [
        `${d.browser}/${d.profile} (${d.dbPath})`,
        `rawCookies=${d.rawCookieCount}(${d.rawCookieNames.join(",")})`,
      ];
      if (d.decryptedCookies.length > 0) {
        parts.push(
          `decrypted=[${d.decryptedCookies
            .map((c) => `${c.name}@${c.host}(decrypted=${c.decrypted},filtered=${c.filtered})`)
            .join(",")}]`
        );
      }
      parts.push(
        `sent=${d.cookieCount}${d.cookieNames.length > 0 ? "(" + d.cookieNames.join(",") + ")" : ""}`
      );
      if (d.status !== undefined) parts.push(`status=${d.status}`);
      if (d.finalUrl) parts.push(`finalUrl=${d.finalUrl}`);
      if (d.authenticated !== undefined) parts.push(`authenticated=${d.authenticated}`);
      if (d.hasSessionInfo) parts.push(`sessionIsPublic=${d.sessionIsPublic ?? "unknown"}`);
      if (d.keychainError) parts.push(`keychainError=${d.keychainError}`);
      if (d.readError) parts.push(`readError=${d.readError}`);
      if (d.networkError) parts.push(`networkError=${d.networkError}`);
      return parts.join("\n  ");
    })
    .join("\n\n");
}

function ErrorEmptyState({
  error,
  onRefresh,
}: {
  error: FetchError;
  onRefresh: () => void;
}): JSX.Element {
  const icon: Icon =
    error.type === "no-profiles"
      ? Icon.Binoculars
      : error.type === "keychain"
        ? Icon.Lock
        : error.type === "cookie-read"
          ? Icon.LockUnlocked
          : error.type === "auth"
            ? Icon.Person
            : error.type === "network"
              ? Icon.Cloud
              : Icon.Bug;

  const details = [error.details, error.diagnostics ? formatDiagnostics(error.diagnostics) : undefined]
    .filter(Boolean)
    .join("\n\n");

  async function copyDiagnostics() {
    const report = [
      `Type: ${error.type}`,
      `Message: ${error.message}`,
      `Details: ${error.details ?? "none"}`,
      error.diagnostics ? `Diagnostics:\n${formatDiagnostics(error.diagnostics)}` : undefined,
    ]
      .filter(Boolean)
      .join("\n");
    await Clipboard.copy(report);
    await showToast({ title: "Copied diagnostics", style: Toast.Style.Success });
  }

  return (
    <List.EmptyView
      icon={icon}
      title={error.message}
      description={details}
      actions={
        <ActionPanel>
          <Action title="Refresh" icon={Icon.ArrowClockwise} onAction={onRefresh} />
          {error.type === "auth" && (
            <Action
              title="Open Odoo.sh"
              icon={Icon.Globe}
              onAction={() => open("https://www.odoo.sh/project")}
            />
          )}
          {error.diagnostics && (
            <Action
              title="Copy Diagnostics"
              icon={Icon.Clipboard}
              onAction={() => copyDiagnostics()}
              shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
            />
          )}
        </ActionPanel>
      }
    />
  );
}

export default function OpenOdooShProjectCommand(): JSX.Element {
  const preferences = usePreferences();
  const [projects, setProjects] = useState<OdooShProject[]>([]);
  const [error, setError] = useState<FetchError | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [sourceBrowser, setSourceBrowser] = useState<string | undefined>(undefined);

  const browserPriority = normalizeCommaList(preferences.browserPriority);
  const hiddenSlugs = new Set(normalizeCommaList(preferences.hiddenProjectSlugs));

  const load = async (forceRefresh = false): Promise<void> => {
    setIsLoading(true);
    setError(undefined);

    try {
      if (!forceRefresh) {
        const cached = await readCache(preferences.projectCacheTtlMinutes);
        if (cached.isFresh && cached.data) {
          setProjects(cached.data.projects);
          setSourceBrowser(cached.data.sourceBrowser);
          setIsLoading(false);
          return;
        }
      }

      const profiles = sortProfilesByPriority(
        discoverProfiles(preferences.enableSafari),
        browserPriority
      );

      const result = await fetchProjects(profiles);

      if (!result.ok) {
        const cached = await readCache(preferences.projectCacheTtlMinutes);
        if (cached.data && cached.isStale) {
          setProjects(cached.data.projects);
          setSourceBrowser(cached.data.sourceBrowser);
          await showToast({
            title: "Using stale project list",
            message: result.error.message,
            style: Toast.Style.Failure,
          });
        } else {
          setError(result.error);
        }
        return;
      }

      setProjects(result.data.projects);
      setSourceBrowser(result.data.sourceBrowser);

      await writeCache({
        fetchedAt: new Date().toISOString(),
        sourceBrowser: result.data.sourceBrowser,
        sourceProfile: result.data.sourceProfile,
        projects: result.data.projects,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleProjects = projects.filter(
    (project) => !hiddenSlugs.has(project.slug.toLowerCase())
  );

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Search Odoo.sh projects..."
      navigationTitle={sourceBrowser ? `Odoo.sh · ${sourceBrowser}` : "Odoo.sh"}
      actions={
        <ActionPanel>
          <Action title="Refresh Projects" icon={Icon.ArrowClockwise} onAction={() => load(true)} />
        </ActionPanel>
      }
    >
      {error && !isLoading && visibleProjects.length === 0 ? (
        <ErrorEmptyState error={error} onRefresh={() => load(true)} />
      ) : (
        visibleProjects.map((project) => (
          <ProjectListItem key={project.slug} project={project} onRefresh={() => load(true)} />
        ))
      )}
    </List>
  );
}
