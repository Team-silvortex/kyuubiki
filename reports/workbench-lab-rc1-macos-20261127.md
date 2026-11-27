# Workbench Lab RC1: frozen macOS candidate (2026-11-27)

**Developer preflight passed. Independent installed-app acceptance pending.**
This candidate tests export and read-only reopen of existing results, not
physical measurements, new solves, live Installer/Agent services, or recovery of a mutable database.

## Handoff

Distribute the exact DMG and the operator card, not the developer's export.
The disk image contains the app, a shortcut to Applications and the same printable
HTML card. Copy it to an approved Apple Silicon Mac. There is no Developer ID
or Apple notarization; if local policy prevents launch, record the block rather
than changing the system's protections. Keep the regular Workbench installation.

- Artifact directory: `outputs/workbench-lab-3.7.8-rc1-macos-arm64/`
- DMG: `Kyuubiki-Workbench-3.7.8-lab-rc1-macos-arm64.dmg`
- Identifier: `com.kyuubiki.workbench.labrc1`; version 3.7.8, build 3070801, arm64.
- DMG SHA-256: `327c21a59c0c443cf36c2d24137f86bc9ee0e6177ca15990dda9228d4282c1d2`
- Operator card SHA-256: `8da51faeec350fd13b735c78f63e5e3d82a18692dfcc665ce7a371f0d13d9ab7`
- Mach-O SHA-256: `bc369a53749412745c4e14d9a716bfdcad74807bc9a04c5f6cc030f3354d3941`
- Embedded project.json SHA-256: `a9fb44d4012de1ae4fbb047a88d4cb8212bf3bf7db9e38ba1e76bf7f0da44ea4`

The frontend is the Workbench production static build. The candidate-only Rust
feature supplies a read-only catalog from the sealed Linux run. The project ZIP
exporter and archive reader are the existing frontend implementations. The
candidate can show unrelated unavailable-service messages; those surfaces are
not under test. No developer web server or running solver is required.

## Preflight and acceptance

On arm64 macOS 27.0.1, the native window exported the six cases through Project
ZIP. After quitting, a copy from the verified, ejected DMG read the new file via
Results · Read-only in the macOS file chooser. The reader showed 6 jobs, 6 results
and a signed tip value for T3-F1. The exported project, models, versions, job/result
records and the individual analysis entries matched the frozen input. The DMG
passed `hdiutil verify` and its copied app passed `codesign --verify --deep --strict`.
This was a private staging installation, not a test by an independent operator.

Use the [blank card](../docs/lab-workbench-rc1-card.html) on the installed app.
Collect the operator's own archive, completed card and screenshot. From repository
root, the reviewer can compare the returned archive (replace the final argument):

```sh
python3 scripts/verify-cantilever-rc1-export.py \
  "/Applications/Kyuubiki Workbench Lab RC1.app/Contents/Resources/pilot/project.json" \
  "returned-export.kyuubiki"
```

Content must match; ZIP timestamps may differ. Record the returned file's digest,
all six task IDs, units, signs and readings alongside the human observation. Do not
credit the independent or physical-validation gates until their own evidence exists.
Keep returned personal observations outside Git.
