import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { OdooShProject } from "./types";

const BASE_URL = "https://www.odoo.sh";

function normalizeSlug(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, "-");
}

function parseTableRowByLabel(
  $: cheerio.CheerioAPI,
  $card: cheerio.Cheerio<AnyNode>,
  label: string
): string | undefined {
  const $table = $card.find("table.o_project_card_infos");
  const $row = $table.find("tr").filter((_: number, el: AnyNode) => {
    const text = $(el).find("td").first().text().trim().toLowerCase();
    return text === label.toLowerCase();
  });
  const value = $row.find("td").eq(1).text().trim();
  return value || undefined;
}

function parseListRowColumns(
  $: cheerio.CheerioAPI,
  $row: cheerio.Cheerio<AnyNode>
): {
  license?: string;
  status?: string;
  version?: string;
  location?: string;
} {
  const cells = $row.find("td").toArray();
  const textByIndex = cells.map((cell: AnyNode) => $(cell).text().trim());

  // List rows typically contain: name, subscription, status, version, location, etc.
  return {
    license: undefined, // license is usually not shown in list rows
    status: textByIndex[2] || undefined,
    version: textByIndex[3] || undefined,
    location: textByIndex[4] || undefined,
  };
}

function parseCollaborators(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function cssEscapeString(value: string): string {
  return value.replace(/([\\"'])/g, "\\$1");
}

function findProjectLink(
  $: cheerio.CheerioAPI,
  $scope: cheerio.Cheerio<AnyNode>,
  slug: string
): string | undefined {
  const escapedSlug = cssEscapeString(slug);
  const exactHrefs = [`/project/${escapedSlug}`, `/project/${escapedSlug}/`];
  for (const exact of exactHrefs) {
    const $exact = $scope.find(`a[href="${exact}"]`).first();
    if ($exact.length > 0) {
      return $exact.attr("href");
    }
  }

  const projectHref = $scope
    .find("a[href^='/project/']")
    .filter((_: number, el: AnyNode) => {
      const href = $(el).attr("href") || "";
      return href.includes(`/project/${slug}`) && !href.includes("/settings");
    })
    .first()
    .attr("href");

  return projectHref;
}

function extractProjectFromCard(
  $: cheerio.CheerioAPI,
  $card: cheerio.Cheerio<AnyNode>
): OdooShProject | undefined {
  const rawName = $card.attr("data-name") || "";
  const slug = normalizeSlug(rawName);
  if (!slug) return undefined;
  if (slug === "create" || $card.find('a[href*="/project/create"]').length > 0) {
    return undefined;
  }

  const name = rawName.trim() || slug;

  const projectHref = findProjectLink($, $card, slug);
  const projectUrl = projectHref
    ? new URL(projectHref, BASE_URL).toString()
    : new URL(`/project/${slug}`, BASE_URL).toString();

  const $settingsLink = $card.find("a[href$='/settings']").first();
  const settingsHref = $settingsLink.attr("href");
  const settingsUrl = settingsHref ? new URL(settingsHref, BASE_URL).toString() : undefined;

  const $githubLink = $card.find("a[href*='github.com']").first();
  const githubUrl = $githubLink.attr("href");

  const license = parseTableRowByLabel($, $card, "License");
  const status = parseTableRowByLabel($, $card, "Status");
  const version = parseTableRowByLabel($, $card, "Version");
  const location = parseTableRowByLabel($, $card, "Location");

  const subscriptionCode = $card.attr("data-subscription_code") || undefined;
  const collaborators = parseCollaborators($card.attr("data-collaborators"));

  const notificationText = $card.find(".o_sh_notification_badge").first().text().trim();
  const notificationCount = notificationText ? parseInt(notificationText, 10) || undefined : undefined;

  return {
    slug,
    name,
    projectUrl,
    settingsUrl,
    githubUrl,
    license,
    status,
    version,
    location,
    subscriptionCode,
    collaborators,
    notificationCount,
  };
}

function extractProjectFromListRow(
  $: cheerio.CheerioAPI,
  $row: cheerio.Cheerio<AnyNode>
): OdooShProject | undefined {
  const rawName = $row.attr("data-name") || "";
  const slug = normalizeSlug(rawName);
  if (!slug) return undefined;
  if (slug === "create") return undefined;

  const name = rawName.trim() || slug;

  const projectHref = findProjectLink($, $row, slug);
  const projectUrl = projectHref
    ? new URL(projectHref, BASE_URL).toString()
    : new URL(`/project/${slug}`, BASE_URL).toString();

  const $settingsLink = $row.find("a[href$='/settings']").first();
  const settingsHref = $settingsLink.attr("href");
  const settingsUrl = settingsHref ? new URL(settingsHref, BASE_URL).toString() : undefined;

  const $githubLink = $row.find("a[href*='github.com']").first();
  const githubUrl = $githubLink.attr("href");

  const listColumns = parseListRowColumns($, $row);
  const subscriptionCode = $row.attr("data-subscription_code") || undefined;
  const collaborators = parseCollaborators($row.attr("data-collaborators"));

  return {
    slug,
    name,
    projectUrl,
    settingsUrl,
    githubUrl,
    subscriptionCode,
    collaborators,
    ...listColumns,
  };
}

export function parseProjects(html: string): OdooShProject[] {
  const $ = cheerio.load(html);
  const projectsBySlug = new Map<string, OdooShProject>();

  // Prefer kanban cards because they carry richer metadata.
  $(".o_project_card_container[data-name]").each((_: number, el: AnyNode) => {
    const project = extractProjectFromCard($, $(el));
    if (project) {
      projectsBySlug.set(project.slug, project);
    }
  });

  // Merge list rows without overwriting richer card data.
  $("tr[data-name]").each((_: number, el: AnyNode) => {
    const project = extractProjectFromListRow($, $(el));
    if (!project || projectsBySlug.has(project.slug)) return;
    projectsBySlug.set(project.slug, project);
  });

  return Array.from(projectsBySlug.values()).sort((a, b) => a.name.localeCompare(b.name));
}
