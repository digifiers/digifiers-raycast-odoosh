import { parseProjects } from "../odoo/parseProjects";

function repoPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 218817,
    name: "dacar-odoo",
    owner: "enshift",
    odoo_branch: "17.0",
    project_name: "dacar",
    technical_name: "enshift-dacar-odoo-218817",
    project_url: "https://www.odoo.sh/project/dacar",
    subscription_validity: "valid",
    url: "https://github.com/enshift/dacar-odoo.git",
    production_build_id: [10692752, "enshift-dacar-odoo-main-10692752"],
    days_left: 0,
    user_is_admin: true,
    collaborators: ["hansds", "Davve03"],
    subscription_code: "M231129110357707",
    notification_counts: {
      unseen_count: 0,
      unseen_max_level: "info",
      count_by_level: { critical: 0, warning: 0, info: 0 },
      items: [],
    },
    geolocation: "Europe",
    ...overrides,
  };
}

describe("parseProjects", () => {
  it("maps each repo entry to a project", () => {
    const payload = {
      hosting_user_id: 83053,
      repos: [repoPayload(), repoPayload({ project_name: "crowngeneral" })],
    };

    const projects = parseProjects(payload);
    expect(projects).toHaveLength(2);
    expect(projects.map((p) => p.slug)).toEqual(["crowngeneral", "dacar"]);
  });

  it("extracts dacar with expected metadata", () => {
    const payload = {
      repos: [
        repoPayload({
          notification_counts: {
            unseen_count: 1,
            unseen_max_level: "warning",
            count_by_level: { critical: 0, warning: 2, info: 1 },
            items: [],
          },
        }),
      ],
    };

    const projects = parseProjects(payload);
    const dacar = projects[0];

    expect(dacar.slug).toBe("dacar");
    expect(dacar.name).toBe("dacar");
    expect(dacar.projectUrl).toBe("https://www.odoo.sh/project/dacar");
    expect(dacar.settingsUrl).toBe("https://www.odoo.sh/project/dacar/settings");
    expect(dacar.githubUrl).toBe("https://github.com/enshift/dacar-odoo");
    expect(dacar.license).toBe("valid");
    expect(dacar.version).toBe("17.0");
    expect(dacar.location).toBe("Europe");
    expect(dacar.subscriptionCode).toBe("M231129110357707");
    expect(dacar.collaborators).toEqual(["hansds", "Davve03"]);
    expect(dacar.notificationCount).toBe(1);
  });

  it("omits the notification count when there are no unseen notifications", () => {
    const projects = parseProjects({ repos: [repoPayload()] });
    expect(projects[0].notificationCount).toBeUndefined();
  });

  it("falls back to a derived project URL and keeps the git URL", () => {
    const projects = parseProjects({
      repos: [repoPayload({ project_url: undefined, url: "https://github.com/enshift/dacar-odoo.git" })],
    });

    expect(projects[0].projectUrl).toBe("https://www.odoo.sh/project/dacar");
    expect(projects[0].githubUrl).toBe("https://github.com/enshift/dacar-odoo");
  });

  it("tolerates an empty repos list", () => {
    expect(parseProjects({ repos: [] })).toEqual([]);
  });

  it("skips malformed repo entries", () => {
    const payload = {
      repos: [null, repoPayload({ project_name: "" }), repoPayload({ project_name: "valid-project" })],
    };

    const projects = parseProjects(payload);
    expect(projects).toHaveLength(1);
    expect(projects[0].slug).toBe("valid-project");
  });

  it("throws when the result is missing the repos list", () => {
    expect(() => parseProjects({ unexpected: true })).toThrow(/repos/i);
    expect(() => parseProjects(undefined)).toThrow(/result/i);
  });
});
