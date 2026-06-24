import fs from "node:fs";
import path from "node:path";
import { parseProjects } from "../odoo/parseProjects";

describe("parseProjects", () => {
  const fixtureHtml = fs.readFileSync(
    path.join(__dirname, "fixtures", "odoo-sh-project-page.html"),
    "utf-8"
  );

  it("returns one project per slug despite kanban/list duplicates", () => {
    const projects = parseProjects(fixtureHtml);
    expect(projects).toHaveLength(2);
    const slugs = projects.map((p) => p.slug).sort();
    expect(slugs).toEqual(["dacar", "demo-project"]);
  });

  it("extracts dacar with expected metadata", () => {
    const projects = parseProjects(fixtureHtml);
    const dacar = projects.find((p) => p.slug === "dacar");

    expect(dacar).toBeDefined();
    expect(dacar?.name).toBe("dacar");
    expect(dacar?.projectUrl).toBe("https://www.odoo.sh/project/dacar");
    expect(dacar?.settingsUrl).toBe("https://www.odoo.sh/project/dacar/settings");
    expect(dacar?.githubUrl).toBe("https://github.com/enshift/dacar-odoo.git");
    expect(dacar?.license).toBe("Valid");
    expect(dacar?.status).toBe("Production");
    expect(dacar?.version).toBe("17.0");
    expect(dacar?.location).toBe("Europe");
    expect(dacar?.subscriptionCode).toBe("SUB-12345");
    expect(dacar?.collaborators).toEqual(["alice@example.com", "bob@example.com"]);
    expect(dacar?.notificationCount).toBe(3);
  });

  it("extracts optional fields for projects without badges", () => {
    const projects = parseProjects(fixtureHtml);
    const demo = projects.find((p) => p.slug === "demo-project");

    expect(demo).toBeDefined();
    expect(demo?.license).toBe("Trial");
    expect(demo?.status).toBe("Development");
    expect(demo?.version).toBe("16.0");
    expect(demo?.location).toBe("Americas");
    expect(demo?.notificationCount).toBeUndefined();
  });

  it("tolerates empty authenticated zero-project page", () => {
    const html = `
      <html>
        <script>odoo = {}; odoo.__session_info__ = {"is_public": false};</script>
        <div class="o_project_kanban_view"></div>
      </html>
    `;
    const projects = parseProjects(html);
    expect(projects).toEqual([]);
  });

  it("excludes create project cards", () => {
    const html = `
      <div class="o_project_card_container" data-name="create">
        <a href="/project/create">Create</a>
      </div>
      <div class="o_project_card_container" data-name="real-project">
        <a href="/project/real-project">Real</a>
      </div>
    `;
    const projects = parseProjects(html);
    expect(projects).toHaveLength(1);
    expect(projects[0].slug).toBe("real-project");
  });
});
