# Desktop Release Checklist

Use this checklist when preparing desktop-facing `kyuubiki` deliverables.

Use this page as the execution checklist:

- preflight review
- platform-by-platform verification
- release ordering
- final artifact naming and publication checks

Do not use this page as the main source for:

- runtime mode selection
- packaging architecture explanation
- generated output ownership rules

Those belong to:

- [operations.md](operations.md)
- [packaging-and-deployment.md](packaging-and-deployment.md)

It covers:

- `hub-gui`
- `installer-gui`
- `workbench-gui`
- `macos`
- `linux`
- `windows`

## Release naming convention

Use a predictable versioned prefix for all desktop-facing outputs:

- `kyuubiki-installer-v<version>-<platform>-<bundle>`
- `kyuubiki-hub-v<version>-<platform>-<bundle>`
- `kyuubiki-workbench-v<version>-<platform>-<bundle>`

Examples for the current Daji workspace-prep line:

- `kyuubiki-installer-v2.0.0-macos-dmg`
- `kyuubiki-hub-v2.0.0-linux-appimage`
- `kyuubiki-workbench-v2.0.0-linux-appimage`
- `kyuubiki-installer-v2.0.0-windows-msi`

Keep these names aligned with:

- the `dist/<platform>/desktop/.../manifest.json` descriptors
- release notes
- uploaded artifacts in CI or manual releases

## Shared preflight

- Choose the correct build class:
  - `desktop-build-host` creates local developer bundles and does not claim
    distribution trust.
  - `desktop-release <host-platform>` creates a distribution candidate and
    fails closed when signing, notarization, or installed-runtime payload
    requirements are missing.
- Review current readiness:
  - `./scripts/kyuubiki desktop-status all`
- If the release includes workflow builder, operator search, package-import,
  dataset editor, or workflow integrity UI changes:
  - start `./scripts/kyuubiki start-local` from the repository root
  - run `./scripts/kyuubiki workflow-preflight`
- Confirm brand assets exist under:
  - [assets/icons/app](../assets/icons/app)
- Confirm desktop icon copies exist under:
  - [apps/hub-gui/src-tauri/icons](../apps/hub-gui/src-tauri/icons)
  - [apps/installer-gui/src-tauri/icons](../apps/installer-gui/src-tauri/icons)
  - [apps/workbench-gui/src-tauri/icons](../apps/workbench-gui/src-tauri/icons)
- Confirm runtime scaffold exists:
  - `./scripts/kyuubiki package-runtime`
- Confirm `dist/<platform>/manifests/service-launch.json` declares only
  Installer-owned relative commands. Installed desktop shells never fall back
  to source-tree `npm run dev`, `mix run`, or `cargo run`.
- Confirm the frontend service executes `bin/kyuubiki-runtime serve-frontend`,
  `services/frontend/index.html` exists, and no Node executable is packaged.
- Restage over a legacy fixture at least once; Installer staging must remove
  `runtimes/<platform>/node`, `services/frontend/server.js`, and old frontend
  `node_modules` before sealing the payload.
- Force one prerequisite build failure in a disposable fixture and confirm the
  previously staged payload remains untouched; assembly must build first and
  mutate staging only after all inputs are ready.
- Confirm `services/orchestrator/releases` and the packaged
  `lib/kyuubiki_web-*` tree contain only the shipping version after assembly.
- Confirm every declared service command and working directory is populated.
  A manifest-only scaffold is valid for planning, but `desktop-release` rejects
  it as an incomplete distribution runtime.
- Confirm desktop manifests exist:
  - `./scripts/kyuubiki package-desktop all`

## macOS

Expected desktop bundle kinds:

- `.app`
- `.dmg`

Icon inputs:

- `.png`
- `.icns`

Typical commands:

- `./scripts/kyuubiki build-installer-gui macos`
- `./scripts/kyuubiki build-hub-gui macos`
- `./scripts/kyuubiki build-workbench-gui macos`
- `./scripts/kyuubiki package-desktop macos`
- `./scripts/kyuubiki desktop-verify macos`

Staged descriptor paths:

- [dist/macos/desktop/hub-gui](../dist/macos/desktop/hub-gui)
- [dist/macos/desktop/installer-gui](../dist/macos/desktop/installer-gui)
- [dist/macos/desktop/workbench-gui](../dist/macos/desktop/workbench-gui)

Suggested verification:

- confirm `.icns` is present in each Tauri icon directory
- confirm staged manifest declares `app` and `dmg`
- confirm runtime scaffold exists under `dist/macos`
- configure `APPLE_SIGNING_IDENTITY` with a Developer ID Application identity
- configure either the Apple ID notarization triplet or App Store Connect API
  key variables
- require `codesign --verify`, `xcrun stapler validate`, and `spctl --assess`
  to pass for every `.app`; notarized `.dmg` files are validated too

## Linux

Expected desktop bundle kinds:

- `AppImage`
- `deb`
- `rpm`

Icon inputs:

- `.png`

Typical commands:

- `./scripts/kyuubiki build-installer-gui linux`
- `./scripts/kyuubiki build-hub-gui linux`
- `./scripts/kyuubiki build-workbench-gui linux`
- `./scripts/kyuubiki package-desktop linux`
- `./scripts/kyuubiki desktop-verify linux`

Expected staged descriptor paths after packaging; these generated directories
are not retained documentation or guaranteed files in a clean checkout:

- `dist/linux/desktop/hub-gui`
- `dist/linux/desktop/installer-gui`
- `dist/linux/desktop/workbench-gui`

Suggested verification:

- On Ubuntu, `desktop-verify linux` and `desktop-release linux` unpack all three
  release debs without installing them. Each must match the shipping version
  and host architecture, and contain its own visible desktop launcher, executable
  and role-badged H/I/W icons at 32, 48, 128, 256 and 1024 px in hicolor.
  The native install command also checks the staged debs before invoking apt.
- To exercise packaging without any release binaries: on Ubuntu install the
  locked Hub build dependencies (`npm ci --prefix apps/hub-gui`) and ensure
  Rust, dpkg and `desktop-file-validate` are available; run
  `make test-linux-deb-launchers`. This bundles an inert 0.0.0 fixture with
  each real Tauri configuration, checks package metadata, and rejects swapped
  or missing icons and misdirected launchers. It does not launch a GUI or
  qualify the production runtime. No root privileges are needed for the test.
- The Linux PNG sizes are checked in. After changing a canonical role badge,
  regenerate them on the asset-authoring Mac with
  `./scripts/kyuubiki generate-desktop-icon-variants --linux-sizes`.
- confirm staged manifest declares `appimage`, `deb`, and `rpm`
- confirm runtime scaffold exists under `dist/linux`

## Windows

Expected desktop bundle kinds:

- `msi`
- `nsis`

Icon inputs:

- `.png`
- `.ico`

Typical commands:

- `./scripts/kyuubiki build-installer-gui windows`
- `./scripts/kyuubiki build-hub-gui windows`
- `./scripts/kyuubiki build-workbench-gui windows`
- `./scripts/kyuubiki package-desktop windows`
- `./scripts/kyuubiki desktop-verify windows`

Expected staged descriptor paths after packaging; these generated directories
are not retained documentation or guaranteed files in a clean checkout:

- `dist/windows/desktop/hub-gui`
- `dist/windows/desktop/installer-gui`
- `dist/windows/desktop/workbench-gui`

Suggested verification:

- confirm `.ico` is present in each Tauri icon directory
- confirm staged manifest declares `msi` and `nsis`
- confirm runtime scaffold exists under `dist/windows`

## Suggested release order

When preparing a release, keep the order stable:

1. Update version notes and changelog.
   Review the [English](../README.md) and [Chinese](README.zh-CN.md) homepages
   together. For a visible change, show the user outcome with a real screenshot
   or a short replay linked to a reproducible example. Label simulations and
   keep earlier evidence tied to its original build. Check links, narrow screens
   and the static view with reduced motion. Keep the existing visuals for
   maintenance releases if they still represent the product.
2. Inspect readiness and missing pieces:
   `./scripts/kyuubiki desktop-status all`
3. If the release touches workflow-heavy frontend surfaces, run:
   `./scripts/kyuubiki workflow-preflight`
4. Refresh runtime scaffold:
   `./scripts/kyuubiki desktop-stage all`
5. Refresh desktop manifests:
   `./scripts/kyuubiki desktop-verify all`
6. Build the current host-platform desktop bundles:
   - `./scripts/kyuubiki desktop-build-host`
7. Run the host release wrapper:
   - `./scripts/kyuubiki desktop-release <host-platform>`
8. Review staged host artifacts:
   - `dist/<host-platform>/desktop/<app>/artifacts`
   - `dist/<host-platform>/desktop/<app>/artifacts.json`
   - `dist/<host-platform>/desktop/artifacts-summary.json`
   - `dist/<host-platform>/desktop/build-summary.json`
   - interpret `build-summary.json` as:
     - `built`: expected bundle kinds are all present
     - `partial`: some host bundle kinds staged, but not the full expected set
     - `failed`: no host bundle staged
   - on macOS, distinguish:
     - `automated session result`: good for validating `.app` bundling and artifact indexing
     - `full desktop terminal result`: the authoritative confirmation that `.dmg` creation also works
9. Verify icon inputs and manifest bundle targets for all three supported platforms.
10. Publish artifacts using the naming convention above.

## Notes

- On a host that does not match the requested platform, `kyuubiki` stages the
  desktop packaging descriptors and directory layout without pretending to
  perform a full cross-platform bundle build.
- The source of truth for bundle metadata is:
  - [docs/packaging-and-deployment.md](packaging-and-deployment.md)
  - [releases/README.md](../releases/README.md)
- Release-mode Workbench resolves its runtime from
  `KYUUBIKI_RUNTIME_ROOT` when explicitly supplied, otherwise from the
  Installer-owned `runtime/current` directory in the platform application-data
  root. Debug builds use the source workspace unless an explicit runtime root
  is supplied.
