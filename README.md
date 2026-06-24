# Odoo.sh Project Launcher

A Raycast extension that lists your Odoo.sh projects and opens them in the browser. It reuses the browser session you already have, so you never need to enter Odoo credentials inside Raycast.

## Supported browsers

- Google Chrome
- Brave
- Microsoft Edge
- Vivaldi
- Firefox

Safari is disabled by default because reading its cookies requires Full Disk Access. You can enable it in the extension preferences, but it is not fully implemented in v1.

## First run

1. Sign in to [https://www.odoo.sh/project](https://www.odoo.sh/project) in one of the supported browsers.
2. Open Raycast and run **Open Odoo.sh Project**.
3. If you use a Chromium browser, macOS asks for Keychain access to decrypt the browser's Safe Storage. Choose **Always Allow**.
4. Select a project and press Enter to open it.

## Commands

- **Open Odoo.sh Project** — Search your Odoo.sh projects and open the selected project URL.

## Actions

- Open project URL (Enter)
- Open project settings (⌘ ,)
- Open GitHub repository (⌘ ⇧ G)
- Copy project URL (⌘ C)
- Refresh project list (⌘ R)

## Preferences

- **Browser Priority** — Comma-separated order in which browser profiles are scanned.
- **Cache TTL (minutes)** — How long the project list is kept before refreshing.
- **Hidden Project Slugs** — Comma-separated slugs to hide from the list.
- **Enable Safari Support** — Attempt to read Safari cookies (requires Full Disk Access; not fully implemented).

## Refreshing after login

If the command reports that you are not signed in, sign in to Odoo.sh in a supported browser, then press ⌘ R inside the command to refresh.

## Development

```bash
npm install
npm test
```

## Security notes

- Raw cookie values are never logged or persisted in Raycast `LocalStorage`.
- Only parsed project metadata is cached.
- Cookies are sent only to `https://www.odoo.sh`.
