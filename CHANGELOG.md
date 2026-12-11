# Changelog

## Unreleased — beta preparation

- Added a default-on confirmation before running SQL that may change data or database objects. The confirmation can be turned off in **Preferences → Execution**.

- Added server-engine security-principal inspection, role membership and privilege views, and copyable manual SQL previews for role, membership and table privilege changes. PostgreSQL, MySQL, MariaDB, SQL Server, Azure SQL and Oracle also support reviewed role and account changes, with engine-specific grant and removal rules.

- Added reviewed database lifecycle and maintenance actions with engine-specific availability, permission checks, and outcome reporting.
- Added performance and lock diagnostics, reviewed SQL Server Agent and Oracle scheduler controls, and window-scoped operation history for query and administration work.

- Added editor SQL diagnostics, scoped completion, catalog signatures, definition and reference navigation, and reviewed alias rename.
- Extended plan trees across engines and added captured-plan comparison, saved ER diagram layouts and a SQL project-folder browser.

- Added scoped schema inventories and focused definition review, larger exact data comparisons, dependency ordering for reviewed table drops, and reviewed JSON synchronization plans.

- Added server-side catalog search, forward/backward object pages and lazy table children, with targeted inspection beyond the completion preview. Existing permissions, session ownership and metadata limits remain explicit.

Package version 0.2.6 remains a developer preview. Signed distribution and the beta release are pending the [release gates](docs/PLAN.md#beta-release-checklist).

- Added guided backup/restore configuration and advisory checks, native file/tools-folder choices with remembered folders, clearer server-side locations, searchable job history and explicit connections to successful restored targets without SQL replay. Existing target, transaction, cancellation and recovery protections remain in force.

- Expanded safe table editing with parameterized SQL previews, row duplication, spreadsheet paste, full-value text and JSON editing, PostgreSQL/DuckDB hexadecimal binary editing, and fresh source-table editing for eligible simple queries. Original-value and transaction checks remain in force.

- D2 adds named compatible import mappings, reviewed new-table creation from conservative file samples, exact string/null JSON Lines, and one-shot captured copies between independent connections. Imports retain explicit transaction settlement, cancellation/rollback, changed-file/schema checks and connection safeguards. See [transfer workflows](docs/USER_GUIDE.md#data-import-and-export).

- Shortened the SQL opened by Browse data to `SELECT *`, retaining identifier quoting, sorting and paging. Browser display conversions still preserve exact values.
- Added SQL Server Windows Authentication with the current Windows account, using the Windows SQL client without storing a password. This mode requires a direct connection and uses the Windows certificate store for TLS.
- Added experimental Azure SQL browser sign-in using an existing Microsoft Entra desktop app registration, with in-memory tokens and same-account renewal for new physical connections. Live Azure qualification is pending.
- Added **Help → About Db Commander**, showing the actual running version and a short application description.

- Updated the workbench with the VS Code 2026 Dark theme, Material file/object icons, a Windows title-bar application menu, clearer typography and a compact results toolbar.
- Added drag, Shift-click and keyboard cell-range selection, copying with or without column headers, and an active saved-connection highlight alongside green connected indicators.
- Added Connect, Disconnect, Edit and Delete to saved-connection context menus. Saved connections connect directly with stored credentials and show a warning with an edit action on failure.
- Browse data now opens a tab named after the table with its generated SQL. New query and browse tabs reuse the existing connection while retaining separate buffers, results and table snapshots; transactions and running operations are shared by that connection.
- Added application-wide tabbed Preferences, optional tab-close and database-switch confirmations, and Close other tabs / Close all tabs actions. Empty tabs display No connection instead of a placeholder server name.

- Moved CI and gated release builds to GitHub Actions, removed Azure DevOps pipeline configuration, and rewrote the README for fork-based development. Detailed application instructions now live in the user guide.

- Added startup and daily GitHub release checks, a dismissible version banner and **Help → Check for updates**. Release notes and downloads open in the browser; installation and restart remain manual.

- Renamed the app to Db Commander across its desktop identity, packages, tools and documentation, with a new database-and-command icon. Existing workspaces, saved passwords and portable exports remain accessible. CI configuration and environment-variable names are unchanged.

- Established daily SQL workflows across PostgreSQL, MySQL, MariaDB, SQL Server, SQLite, DuckDB and Oracle Thin mode, with explicit transactions, cancellation, precise result values and separate query-tab buffers and results. Azure SQL remains experimental with local profile coverage only.
- Added saved connection organization, optional OS password storage, verified TLS/SSH routing, SQL files and workspace recovery, multiple windows and split editors, settings, snippets and bound parameters.
- Included schema, table editing, comparison, diagram, plan, import/export and engine-specific administration workflows within their documented limits. Full-result export is separate from the bounded result preview.
- Hardened startup, native packaging, Windows installer refusal/retry behavior, workspace and whole-profile disk-full recovery, large SQL buffers and large catalogs. Fixed MariaDB metadata collection scaling with 20,000-table local benchmarks.
- Refined visual hierarchy, both themes, keyboard/focus behavior, accessibility descriptions and zoom. Automated checks do not substitute for human assistive-technology qualification.
- Added opt-in minimize to tray, replaced the default application icon and fixed retained editor state after closing scratch tabs.
- Added packaged dependency inventories, complete unpacked-file hashes and notice sidecars. Installed verification rejects missing or extra unpacked files and redirected paths. Oracle packages include the supported Thin implementation and exclude unused Thick-mode binaries. Electron's upstream license/notices are now included and verified in application payloads. Native/vendor composition and redistribution review remain open.

Automatic updates are deferred. Preview, workspace, recovery, engine and authentication limits are documented in [beta notes](docs/BETA_NOTES.md). Updates are manual, and downgrade compatibility is not guaranteed. Support and private reporting use [post@detego.no](mailto:post@detego.no); see [support guidance](SUPPORT.md).
