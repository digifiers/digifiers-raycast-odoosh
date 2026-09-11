import { OdooShProject } from "./types";

const BASE_URL = "https://www.odoo.sh";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function optionalCount(raw: Record<string, unknown>): number | undefined {
  const counts = raw.notification_counts;
  if (!isRecord(counts)) return undefined;
  const unseen = counts.unseen_count;
  if (typeof unseen !== "number" || unseen <= 0) return undefined;
  return unseen;
}

function normalizeRepo(raw: unknown): OdooShProject | undefined {
  if (!isRecord(raw)) return undefined;

  const rawName = optionalString(raw, "project_name");
  if (!rawName) return undefined;

  const slug = rawName.toLowerCase();

  const projectUrl =
    optionalString(raw, "project_url") ||
    new URL(`/project/${slug}`, BASE_URL).toString();

  const gitUrl = optionalString(raw, "url");
  const githubUrl = gitUrl ? gitUrl.replace(/\.git$/, "") : undefined;

  const collaborators = Array.isArray(raw.collaborators)
    ? raw.collaborators.filter((collaborator): collaborator is string => typeof collaborator === "string")
    : [];

  return {
    slug,
    name: rawName,
    projectUrl,
    settingsUrl: `${projectUrl.replace(/\/$/, "")}/settings`,
    githubUrl,
    license: optionalString(raw, "subscription_validity"),
    version: optionalString(raw, "odoo_branch"),
    location: optionalString(raw, "geolocation"),
    subscriptionCode: optionalString(raw, "subscription_code"),
    collaborators,
    notificationCount: optionalCount(raw),
  };
}

export function parseProjects(payload: unknown): OdooShProject[] {
  if (!isRecord(payload)) {
    throw new Error("Odoo.sh API returned no result object.");
  }
  if (!Array.isArray(payload.repos)) {
    throw new Error('Odoo.sh API result is missing the "repos" list.');
  }

  const projects = payload.repos
    .map(normalizeRepo)
    .filter((project): project is OdooShProject => project !== undefined);

  return projects.sort((a, b) => a.name.localeCompare(b.name));
}
