/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** Browser Priority - Comma-separated browser order used to find an authenticated Odoo.sh session. */
  "browserPriority": string,
  /** Cache TTL (minutes) - How long to keep the project list before refreshing. */
  "projectCacheTtlMinutes": string,
  /** Hidden Project Slugs - Comma-separated project slugs to hide from the list. */
  "hiddenProjectSlugs": string,
  /** Enable Safari Support - Attempt to read Safari cookies (requires Full Disk Access). */
  "enableSafari": boolean
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `open-odoo-sh-project` command */
  export type OpenOdooShProject = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `open-odoo-sh-project` command */
  export type OpenOdooShProject = {}
}

