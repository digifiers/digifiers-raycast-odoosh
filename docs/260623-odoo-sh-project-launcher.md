# Odoo.sh Project Launcher

## Summary

Build a Raycast extension command that lets a user open an Odoo.sh project from a searchable project list. The command fetches `https://www.odoo.sh/project` as the already-authenticated user by reusing local browser cookies, parses the server-rendered project cards, and opens the selected project URL in the user's default browser.

The target workflow is: open Raycast, run `Open Odoo.sh Project`, search a project such as `dacar`, press Enter, and open `https://www.odoo.sh/project/dacar`.

## Current State

- Source docs read: `docs/codexbar-cookie-architecture.md`.
- The repo currently contains docs only. There is no Raycast extension scaffold, package manifest, source directory, parser, or tests yet.
- The referenced cookie architecture doc describes how CodexBar reads authenticated browser sessions from Safari, Chromium browsers, and Firefox, including Chrome cookie decryption through macOS Keychain.
- The provided Odoo.sh project page HTML is server-rendered and contains project records in `.o_project_card_container` elements with stable attributes such as `data-name`, `data-subscription_code`, and `data-collaborators`.
- The provided HTML contains both kanban cards and list rows for the same projects, so parsing must deduplicate by project slug.

## Requirements

- Add a Raycast command named `Open Odoo.sh Project`.
- Fetch the authenticated user's Odoo.sh project index from `https://www.odoo.sh/project`.
- Use existing browser cookies for authentication. Do not ask the user for Odoo credentials or store Odoo credentials in the extension.
- Support Chromium-based browsers in v1: Google Chrome, Brave, Microsoft Edge, and Vivaldi.
- Support Firefox in v1 when a readable Firefox profile exists.
- Treat Safari as optional because `~/Library/Cookies/Cookies.binarycookies` requires Full Disk Access and a separate binary-cookie parser.
- Build a valid `Cookie` header only from cookies that match `https://www.odoo.sh/project` by domain, path, secure flag, and expiry.
- Validate candidate cookies by requesting the Odoo.sh project page and confirming the response is authenticated.
- Parse all visible projects from the project page and deduplicate duplicate kanban/list representations.
- Extract at minimum:
  - project slug/name
  - project URL
  - settings URL when present
  - GitHub repository URL when present
  - license
  - status
  - Odoo version
  - location
  - subscription code
  - collaborators
  - notification count when present
- Show a searchable Raycast list of projects.
- Pressing Enter on a project opens the project URL in the default browser.
- Include secondary actions for opening settings, opening the GitHub repository, copying the project URL, and refreshing the list.
- Cache the parsed project list with a short TTL so Raycast opens quickly after the first successful fetch.
- Do not log, display, or persist raw cookie values in normal extension storage.
- Show clear error states for unauthenticated users, missing supported browsers, locked browser databases, Keychain permission denial, network failures, and Odoo.sh HTML parse failures.

## Non-Goals

- Do not implement an Odoo.sh login flow.
- Do not automate login with a headless browser in v1.
- Do not modify Odoo.sh projects, settings, builds, branches, deployments, or collaborator data.
- Do not scrape per-project detail pages in v1.
- Do not require Safari support for v1.
- Do not support Windows or Linux in v1.
- Do not depend on a public Odoo.sh API unless one is discovered during implementation.

## Proposed Design

### Extension Shape

Scaffold a standard Raycast TypeScript extension in this repo. The first command should be:

```json
{
  "name": "open-odoo-sh-project",
  "title": "Open Odoo.sh Project",
  "mode": "view"
}
```

Suggested source layout:

```text
src/open-odoo-sh-project.tsx
src/odoo/types.ts
src/odoo/fetchProjects.ts
src/odoo/parseProjects.ts
src/auth/browserProfiles.ts
src/auth/chromiumCookies.ts
src/auth/firefoxCookies.ts
src/auth/cookieHeader.ts
src/cache/projectCache.ts
```

### Data Model

Use a typed project model shared by the parser, fetcher, cache, and UI:

```typescript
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
```

### Authentication Flow

Use direct HTTP requests with browser cookies instead of a headless browser. The supplied HTML shows the project list is available in the initial response, so JavaScript execution is not required.

Flow:

1. Check the short-lived parsed-project cache.
2. If the cache is missing or stale, discover browser profiles in priority order:
   - Chrome
   - Brave
   - Edge
   - Vivaldi
   - Firefox
   - Safari only if explicitly enabled later
3. For each profile, read cookies for `odoo.sh`, `.odoo.sh`, and `www.odoo.sh`.
4. Filter cookies using normal browser cookie rules for `https://www.odoo.sh/project`.
5. Build a candidate `Cookie` header from all matching cookies, not just a single hard-coded cookie name. Odoo commonly uses `session_id`, but the implementation should not fail if Odoo.sh adds companion cookies.
6. Request `GET https://www.odoo.sh/project` with the candidate header.
7. Accept the candidate when the response is HTTP 200 and authenticated.
8. Parse projects, cache the parsed project list, and render the Raycast list.
9. If a candidate fails with a login page, redirect, 401, or 403, continue to the next profile.
10. If all candidates fail, show an unauthenticated error with instructions to log into Odoo.sh in a supported browser and refresh.

Authentication validation should use multiple signals:

- Response URL or redirect target is not `/web/login`.
- HTML contains `odoo.__session_info__`.
- `odoo.__session_info__` indicates `is_public: false`.
- HTML contains the "Your Projects" page structure, even if the user has zero projects.

### Browser Cookie Reading

Reuse the CodexBar cookie architecture as the implementation model.

For Chromium browsers:

- Search both modern and legacy cookie database paths:
  - `~/Library/Application Support/Google/Chrome/*/Network/Cookies`
  - `~/Library/Application Support/Google/Chrome/*/Cookies`
  - equivalent paths for Brave, Edge, and Vivaldi
- Copy the cookie DB to a temp location before reading to avoid `SQLITE_BUSY` and WAL consistency issues.
- Use `sql.js` for SQLite reads to avoid native Node dependencies.
- Query rows where `host_key` can match Odoo.sh:

```sql
SELECT host_key, name, path, value, encrypted_value, expires_utc, is_secure, is_httponly
FROM cookies
WHERE host_key LIKE '%odoo.sh%'
```

- If `value` is non-empty, use it.
- Otherwise decrypt `encrypted_value` with the browser-specific macOS Keychain service:
  - Chrome: `Chrome Safe Storage`
  - Brave: `Brave Safe Storage`
  - Edge: `Microsoft Edge Safe Storage`
  - Vivaldi: `Vivaldi Safe Storage`
- Derive the AES key using PBKDF2-HMAC-SHA1 with salt `saltysalt`, 1003 iterations, and a 16-byte key.
- Decrypt `v10` values with AES-128-CBC and a 16-byte space-filled IV.
- Strip Chrome's host digest prefix only when present, so the helper remains compatible across cookie DB versions.

For Firefox:

- Search `~/Library/Application Support/Firefox/Profiles/*.default*/cookies.sqlite`.
- Copy the SQLite DB to temp before reading.
- Query:

```sql
SELECT host, name, path, value, expiry, isSecure, isHttpOnly
FROM moz_cookies
WHERE host LIKE '%odoo.sh%'
```

For Safari:

- Leave out of v1 unless implementation time permits.
- If added later, read `~/Library/Cookies/Cookies.binarycookies` with a real parser and document the Full Disk Access requirement in the Raycast error state.

### Odoo.sh Fetching

Use the Node runtime `fetch` or a small HTTP helper. Request headers should be boring and browser-like:

```text
GET /project HTTP/1.1
Host: www.odoo.sh
Accept: text/html,application/xhtml+xml
Cookie: <validated browser cookie header>
```

Use manual redirect handling or inspect the final URL so login redirects are not treated as valid empty project lists.

Do not send cookies to any host except `www.odoo.sh`.

### HTML Parsing

Use `cheerio` or another structured HTML parser. Do not parse the Odoo.sh page with regular expressions.

Parsing rules:

- Select `.o_project_card_container[data-name]`.
- Exclude `/project/create`.
- Use `data-name` as the canonical slug.
- Deduplicate by slug because kanban cards and list rows both appear in the same HTML.
- Build `projectUrl` with `new URL("/project/" + slug, "https://www.odoo.sh").toString()`.
- Prefer explicit anchor hrefs when they match `/project/<slug>`.
- Extract `settingsUrl` from links ending in `/settings`.
- Extract `githubUrl` from anchors whose href contains `github.com`.
- Extract `subscriptionCode` from `data-subscription_code`.
- Extract collaborators by splitting `data-collaborators` on commas and trimming empty values.
- Extract `license`, `status`, `version`, and `location` from the kanban card table by row label where possible.
- Fall back to the list table columns when the kanban table is absent.
- Extract notification count from `.o_sh_notification_badge` when present.

The parser should tolerate missing optional fields and still return the project with its slug and URL.

### Raycast UI

The command should render a `List`:

- Search should match project name, slug, collaborators, GitHub org/repo, status, version, and location.
- Title: project name.
- Subtitle: status, version, and location when available.
- Accessories: license and notification count when available.
- Primary action: open project URL.
- Secondary actions:
  - Open settings URL
  - Open GitHub repository
  - Copy project URL
  - Refresh projects

Suggested preferences:

- `browserPriority`: comma-separated browser order, default `chrome,brave,edge,vivaldi,firefox`.
- `projectCacheTtlMinutes`: default `10`.
- `hiddenProjectSlugs`: optional comma-separated slugs to hide from the list.
- `enableSafari`: default `false`.

The hidden-project preference resolves the "projects I have enabled" workflow without requiring a separate Odoo.sh data source. Default behavior should list all active projects returned by Odoo.sh.

### Caching

Cache only parsed project data in Raycast `LocalStorage`.

Recommended cache shape:

```typescript
interface CachedProjects {
  fetchedAt: string;
  sourceBrowser: string;
  projects: OdooShProject[];
}
```

Do not persist raw cookies in `LocalStorage`. If cookie caching is later required for performance, store it in macOS Keychain through the `security` CLI under a dedicated service such as `digifiers-raycast-odoosh`, and clear it on any auth failure.

### Error Handling

Use Raycast toast messages and list empty states:

- No supported browser profiles found: ask the user to log into Odoo.sh in Chrome, Brave, Edge, Vivaldi, or Firefox.
- Keychain denied: explain that Chromium cookie decryption needs the browser's "Safe Storage" Keychain item.
- Browser DB locked or unreadable: retry with copied DB; if still failing, continue to the next profile.
- Auth failed: tell the user to visit `https://www.odoo.sh/project` in a supported browser and sign in.
- Parse failed: show a stable error that the Odoo.sh page structure changed and include a refresh action.
- Network failed: show retry action and keep stale cached projects visible when available.

## Implementation Plan

- Scaffold the Raycast TypeScript extension in this repo, including `package.json`, `tsconfig.json`, Raycast command metadata, and the initial `src/open-odoo-sh-project.tsx` command.
- Add runtime dependencies for structured parsing and SQLite reads, likely `cheerio` and `sql.js`.
- Add `src/odoo/types.ts` with `OdooShProject`, browser profile, cookie row, and cache types.
- Add `src/auth/browserProfiles.ts` to discover supported browser profile cookie database paths on macOS.
- Add `src/auth/chromiumCookies.ts` to copy Chromium cookie databases, query Odoo.sh cookie rows, decrypt encrypted values, and normalize cookie records.
- Add `src/auth/firefoxCookies.ts` to copy Firefox cookie databases, query Odoo.sh cookie rows, and normalize cookie records.
- Add `src/auth/cookieHeader.ts` to filter cookies for `https://www.odoo.sh/project`, sort them deterministically, and build candidate `Cookie` headers without exposing values in logs.
- Add `src/odoo/fetchProjects.ts` to iterate cookie candidates, fetch the Odoo.sh project page, validate authentication, parse projects, and return the source browser/profile metadata.
- Add `src/odoo/parseProjects.ts` to parse the Odoo.sh HTML with `cheerio`, deduplicate duplicate kanban/list entries, and return `OdooShProject[]`.
- Add `src/cache/projectCache.ts` to read/write parsed project cache entries with TTL and stale fallback support.
- Implement `src/open-odoo-sh-project.tsx` with Raycast `List`, loading state, refresh action, error states, and open/copy actions.
- Add extension preferences for browser priority, cache TTL, hidden project slugs, and Safari enablement.
- Add a fixture containing the provided Odoo.sh project page HTML for parser tests.
- Add unit tests for cookie matching, parser extraction, deduplication, authentication validation, and cache expiry.
- Add a short README section describing supported browsers, first-run Keychain prompts, and how to refresh after logging into Odoo.sh.

## Tests

- Parser fixture test: using the provided HTML, returns one project per slug despite kanban/list duplicates.
- Parser fixture test: extracts `dacar` with `https://www.odoo.sh/project/dacar`, license `Valid`, status `Production` or `Prod`, version `17.0`, location `Europe`, and GitHub URL `https://github.com/enshift/dacar-odoo.git`.
- Parser fixture test: extracts optional fields for projects with notification badges and projects without badges.
- Cookie matcher unit test: includes only non-expired cookies matching `www.odoo.sh`, `.odoo.sh`, or `odoo.sh` with compatible path and secure rules.
- Chromium decrypt unit test: verifies the AES/PBKDF2 helper with a deterministic encrypted test vector or mocked decrypt boundary.
- Fetch/auth unit test: treats login redirects or `is_public: true` session info as unauthenticated.
- Fetch/auth unit test: treats an authenticated zero-project page as valid and returns an empty project list.
- Cache unit test: returns fresh cache immediately, ignores expired cache on normal load, and can display stale cache when a refresh fails.
- Raycast UI manual test: after logging into Odoo.sh in Chrome, running the command lists projects and pressing Enter opens the selected project in the browser.
- Raycast UI manual test: with no browser session, the command shows an actionable sign-in error rather than an empty project list.
- Raycast UI manual test: denying the Keychain prompt for Chrome falls back to another browser profile or shows a Keychain-specific error.

## Risks

- Odoo.sh does not expose a stable public project-list API, so HTML scraping can break if Odoo changes classes, attributes, or page structure.
- Chromium cookie encryption and SQLite schemas can change across browser versions.
- Raycast packaging of `sql.js` and its WASM asset may need explicit bundler configuration.
- macOS privacy prompts can make first-run behavior feel broken if errors are not specific.
- Reading browser cookies is sensitive. The extension must avoid logging raw cookie values and should not persist them in normal app storage.
- Users with many browser profiles may have multiple Odoo.sh sessions. The browser priority preference should make the chosen source predictable.
- Odoo.sh may introduce bot protection, MFA checks, or short-lived sessions that make direct cookie requests fail even when the browser appears logged in.

## Acceptance Criteria

- A logged-in user with an Odoo.sh session in Chrome can run `Open Odoo.sh Project` and see their project list.
- Selecting `dacar` opens `https://www.odoo.sh/project/dacar` in the default browser.
- The project list is deduplicated even though the Odoo.sh HTML contains both card and list markup.
- The command can show project metadata from the sample HTML: license, status, version, location, settings URL, GitHub URL, collaborators, and notification count.
- The extension does not require the user to type Odoo credentials into Raycast.
- The extension does not log or persist raw cookie values in Raycast `LocalStorage`.
- If the user is not authenticated, the command reports that they need to log into `https://www.odoo.sh/project` in a supported browser.
- If Odoo.sh changes the project page markup, tests fail at the parser boundary rather than silently returning an empty list.

## Unresolved Questions

- Should "enabled projects" mean all projects currently active for the authenticated Odoo.sh user, or a separate user-managed allow-list inside Raycast? This plan defaults to all active Odoo.sh projects with an optional `hiddenProjectSlugs` preference.

# Implementation Notes

## Progress

- Scaffolded a standard Raycast TypeScript extension with `package.json`, `tsconfig.json`, `raycast-env.d.ts`, and `src/open-odoo-sh-project.tsx`.
- Added dependencies: `cheerio`, `sql.js`, `@types/sql.js`, `jest`, `ts-jest`, and React/Node types.
- Implemented source layout:
  - `src/odoo/types.ts`
  - `src/odoo/parseProjects.ts`
  - `src/odoo/fetchProjects.ts`
  - `src/auth/browserProfiles.ts`
  - `src/auth/chromiumCookies.ts`
  - `src/auth/firefoxCookies.ts`
  - `src/auth/cookieHeader.ts`
  - `src/cache/projectCache.ts`
- Implemented the Raycast command UI with searchable list, accessories, primary/secondary actions, and error empty states.
- Added extension preferences for browser priority, cache TTL, hidden project slugs, and Safari enablement.
- Created a synthetic HTML fixture at `src/__tests__/fixtures/odoo-sh-project-page.html` because no fixture file was supplied in the repo.
- Added unit tests for parsing, cookie matching, Chromium decryption, fetch/auth validation, and cache TTL.
- Added a 512×512 `assets/command-icon.png`.
- Copied `node_modules/sql.js/dist/sql-wasm.wasm` into `assets/sql-wasm.wasm` and created `src/auth/sqlJsLoader.ts` to load it from `environment.assetsPath` at runtime.
- Added `.gitignore`.
- Added `README.md` with usage instructions.

## Verification

- `npm run typecheck` passes (`tsc --noEmit`).
- `npm test` passes with 25 tests across 5 suites.
- `npx ray lint` passes.
- `npx ray build -e dist -o ./dist` succeeds and the output includes `dist/assets/sql-wasm.wasm`.

## Decisions and Deviations

- **Cookie expiry normalization:** The plan described filtering by expiry but did not prescribe where to convert browser-specific expiry formats. I normalized Chromium `expires_utc` (Windows FILETIME) and Firefox `expiry` (Unix seconds) to Unix milliseconds inside the cookie readers, so `cookieHeader.ts` can compare all cookies uniformly.
- **`searchText` removed:** Raycast's `List.Item` does not expose a `searchText` prop; search is driven by `title`, `subtitle`, and `keywords`. I replaced the proposed `searchText` with `keywords` covering slug, status, version, location, GitHub URL, and collaborators.
- **No `@raycast/utils`:** The plan suggested `@raycast/utils`; it was removed because the command uses plain React hooks instead of `usePromise`.
- **Synthetic fixture:** The plan referenced a "provided Odoo.sh project page HTML", but no such file existed in the repo. I authored a synthetic fixture that matches the documented selectors and includes both kanban cards and list rows.
- **Test isolation:** Tests run with `--runInBand` because parallel workers loading `sql.js` concurrently triggered `database is locked` errors on Node v25. A `NODE_OPTIONS=--localstorage-file=...` flag is also required on Node 25 because Jest's Node environment exposes `localStorage`.
- **Cookie domain matching:** Treat a bare `odoo.sh` cookie domain as matching `www.odoo.sh`, because Chrome normalizes some domain cookies differently.
- **Request headers:** Added a realistic `User-Agent` and other browser-like `Sec-Fetch-*` headers; some sites (including Odoo.sh) reject or redirect requests without a plausible browser UA.
- **Session info parsing:** Replaced the fragile regex with a brace-balancing parser so nested `odoo.__session_info__` JSON is parsed correctly.
- **Debug logging:** Added console logs for each profile attempt showing cookie count, response status, final URL, and auth-detection signals (visible in Raycast's command log).
- **Chromium prefix handling:** Refined `stripChromePrefix` to handle both 16- and 32-byte host digests by validating that the stripped value looks like a printable cookie value of reasonable length.
- **WASM bundling:** `sql.js` loads `sql-wasm.wasm`. I copied the WASM into `assets/sql-wasm.wasm` and added `src/auth/sqlJsLoader.ts`, which reads the WASM from `environment.assetsPath` (falling back to `node_modules/sql.js/dist` in tests) and passes it to `initSqlJs({ wasmBinary })`. The Raycast build copies `assets/` into `dist/assets/`, so the bundled extension includes the WASM.
- **Package manifest fixes:** `ray lint` required a valid Raycast author, a `label` on checkbox preferences, and a 512×512 icon in the `assets/` folder. These were adjusted accordingly.
- **Safari:** Safari support is limited to profile discovery when `enableSafari` is true. Binary-cookie parsing is not implemented; it is treated as having zero matching cookies.

## Blockers

- None.

## Tradeoffs

- Chromium cookie decryption uses the synchronous `crypto.pbkdf2Sync` path from the CodexBar reference. This is acceptable for a short list of cookies but could be made async if needed.
- The HTML parser is tolerant of missing optional fields but does not attempt to recover if Odoo.sh removes `.o_project_card_container[data-name]` entirely; in that case the parser returns an empty list and the fetcher reports a parse error.
