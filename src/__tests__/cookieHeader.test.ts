import { buildCookieHeader, filterCookiesForRequest } from "../auth/cookieHeader";
import { CookieRecord } from "../odoo/types";

function makeCookie(overrides: Partial<CookieRecord> = {}): CookieRecord {
  return {
    domain: "www.odoo.sh",
    name: "session_id",
    path: "/",
    value: "abc123",
    expiry: Number.MAX_SAFE_INTEGER,
    secure: true,
    httpOnly: true,
    ...overrides,
  };
}

describe("filterCookiesForRequest", () => {
  it("includes matching www.odoo.sh cookies", () => {
    const cookies = [makeCookie()];
    const filtered = filterCookiesForRequest(cookies, "https://www.odoo.sh/project");
    expect(filtered).toHaveLength(1);
  });

  it("includes .odoo.sh subdomain cookies", () => {
    const cookies = [makeCookie({ domain: ".odoo.sh" })];
    const filtered = filterCookiesForRequest(cookies, "https://www.odoo.sh/project");
    expect(filtered).toHaveLength(1);
  });

  it("excludes cookies for unrelated domains", () => {
    const cookies = [makeCookie({ domain: "example.com" })];
    const filtered = filterCookiesForRequest(cookies, "https://www.odoo.sh/project");
    expect(filtered).toHaveLength(0);
  });

  it("excludes expired cookies", () => {
    const past = Date.now() - 1000;
    const cookies = [makeCookie({ expiry: past })];
    const filtered = filterCookiesForRequest(cookies, "https://www.odoo.sh/project");
    expect(filtered).toHaveLength(0);
  });

  it("excludes cookies whose path does not cover the request path", () => {
    const cookies = [makeCookie({ path: "/api" })];
    const filtered = filterCookiesForRequest(cookies, "https://www.odoo.sh/project");
    expect(filtered).toHaveLength(0);
  });

  it("excludes secure cookies for non-https requests", () => {
    const cookies = [makeCookie({ secure: true })];
    const filtered = filterCookiesForRequest(cookies, "http://www.odoo.sh/project");
    expect(filtered).toHaveLength(0);
  });
});

describe("buildCookieHeader", () => {
  it("joins cookies deterministically", () => {
    const cookies = [
      makeCookie({ name: "b", value: "2" }),
      makeCookie({ name: "a", value: "1" }),
    ];
    const header = buildCookieHeader(cookies);
    expect(header).toBe("a=1; b=2");
  });
});
