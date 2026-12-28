# Desktop Shared

`desktop-shared/` holds source-of-truth frontend assets and helpers shared by
the desktop Tauri app family:

- [hub-gui](../hub-gui)
- [installer-gui](../installer-gui)
- [workbench-gui](../workbench-gui)

This directory is intentionally not used directly as a Tauri `frontendDist`.
Instead, shared files are synchronized into each app's local `ui/` tree so
packaging remains predictable and app-local.

## What ships in each shell

[The native manifest](../../workers/rust/crates/script-runner/src/desktop_shared_sync.rs)
lists consumers in `SHARED_UI_FILES`. Write TypeScript in `src/`, not in a
generated JS mirror. Workbench's runtime-served editor imports sources directly;
that does not make its imports dependencies of the Workbench desktop shell.

| Feature | Desktop consumers |
| --- | --- |
| Action menu, command palette, preferences and runtime status | All three shells |
| Study planning, model diagnostics and guided study copy | Hub |
| Lese navigation and observation | Hub and Installer, with separate per-shell grants |
| Model handoff | Installer and Workbench |
| Execution journal, recovery, panel layout and Store bridges | Workbench |

For a new shared module, import it from its actual consumers, list those shells
in the manifest, then run `make sync-desktop-shared` and `make check-desktop-shared`.
The [call-chain test](../../tests/integration/desktop-gui-call-chain-contract.test.mjs)
starts from each shell's HTML and follows local imports, re-exports and literal
dynamic imports. Missing files, unused JavaScript mirrors and import cycles
fail the test. Multiple consumers of an acyclic dependency are allowed.
Run it with `node --test tests/integration/desktop-gui-call-chain-contract.test.mjs`
from the repository root, or use `make test-integration-desktop-gui` for the full suite.

## Source and build guide

- `src/platform.ts`
  TypeScript source for shared desktop platform normalization, labels, and
  release-root helpers. It compiles to `ui/platform.js` before synchronization.
- `src/tauri-bridge.ts`
  TypeScript source for desktop-safe Tauri invoke/listen helpers, language
  preference sync, brand loading, and shared desktop state styling.
- `src/desktop-preferences.ts`
  Shared settings dialog and keyboard entry. The language field is global.
  Each shell supplies its own controls; settings links select existing UI,
  never a service command.
- `src/command-palette.ts`
  Local page search for the three shells and the embedded editor. The
  focused document owns its palette. Page changes use the same navigation
  actions as GUI automation; settings and model control call local panel
  openers after the search closes. Search text never becomes an action ID
  or payload. Do not expose the general automation catalog here.
- `src/action-menu.ts`
  A toolbar owns one `details[data-action-menu]`, with a summary and a div
  containing the original action buttons. Use `mountShellActionMenus()` after
  static markup is ready, or `bindActionMenu(details)` with its returned
  cleanup in the React editor. Keep the button IDs and handlers on the
  original controls. The menu handles placement and focus, not dispatch.
- `src/editor-preferences.ts`
  Workbench-only display bridge. The editor supplies localized labels and
  owns theme and shortcut-hint persistence. The shell never reads the
  editor's complete settings or stores a second copy.
- `src/runtime-status-model.ts`
  TypeScript source for the shared runtime/mesh status model, filters, and
  detail selection contract used by the desktop status plane.
- `src/runtime-status-copy.ts`
  Localizes service cards, not IDs, filter keys, diagnostics or saved reports.
  Keep its compact label rows in sync with the Hub packs. The desktop shell
  regression checks all selectable languages against Hub's label projection.
- `src/runtime-status-summary.ts`
  TypeScript source for formatting and rendering the shared runtime status
  plane from the typed model contract. Installer and Workbench use
  `createRuntimeStatusView` to change language without fetching new observations.
- `ui/desktop-shell.css`
  Shared desktop shell tokens plus runtime status, mesh topology, and shell
  surface styles. All three shells get the identical file. Keep app-specific
  layout rules in the app, not in the asset sync step.
- `ui/desktop-shell-runtime-mesh.css`
  Runtime mesh, filter, and topology presentation layer imported by the shared
  desktop shell stylesheet.
- `ui/platform.js`
  Generated JavaScript consumed by installer, hub, and workbench shells.
- `ui/tauri-bridge.js`
  Generated JavaScript bridge consumed by installer, hub, and workbench shells.
- `ui/runtime-status-model.js`
  Generated JavaScript runtime status model consumed by the shared renderer.
- `ui/runtime-status-summary.js`
  Generated JavaScript runtime status renderer consumed by desktop shells.
- `make sync-desktop-shared`
  Compiles shared TypeScript, then refreshes lightweight app-local wrappers,
  language packs, and the canonical brand manifest into each desktop app.
- `make check-desktop-shared`
  Uses the native Rust runner and a temporary compile directory to verify
  generated files, app-local mirrors, language packs, shared stylesheets, and
  stale mirror entries without writing product assets.

Language resources are mirrored by the surface each shell actually consumes:

- Hub and Installer ship the `hub` surface.
- Workbench ships the `workbench` surface.
- Workbench locale fragments are fetched and merged only after that locale is selected.

This keeps the Tauri `frontendDist` directories self-contained without copying both
language surfaces into every desktop bundle.

The native desktop dev, build, package, and release entrypoints run this sync
automatically. A multi-shell host build prepares shared assets once before building
all three shells; raw `npm run tauri:*` commands remain low-level escape hatches.

Canonical brand data still lives under:

- [assets/brand/brand.json](../../assets/brand/brand.json)
