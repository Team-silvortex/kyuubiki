# Workbench 3.8.4 Lab RC1: frozen macOS candidate (2026-11-27)

**Developer preflight passed. Independent installed-app acceptance pending.**
This candidate tests export and read-only reopen of existing results, not
physical measurements, new solves, live Installer/Agent services, or recovery of a mutable database.

## Handoff

Distribute the exact DMG and the operator card, not the developer's export.
The disk image contains the app, a shortcut to Applications and the same printable
HTML card. Copy it to an approved Apple Silicon Mac. There is no Developer ID
or Apple notarization; if local policy prevents launch, record the block rather
than changing the system's protections. Keep the regular Workbench installation.

- Artifact directory: `outputs/workbench-lab-3.8.4-rc1-macos-arm64/`
- DMG: `Kyuubiki-Workbench-3.8.4-lab-rc1-macos-arm64.dmg`
- Identifier: `com.kyuubiki.workbench.labrc1`; version 3.8.4, build 3080401, arm64.
- DMG SHA-256: `7d79bbb3a791b3efa6aa5de45e513541e5119af79b3b9003562b5d7199640277`
- Operator card SHA-256: `c46c6015ac513dbf1c2adfc6c9ff525e7282994ee74a2984789d4a6051a620bd`
- Mach-O SHA-256: `001b50842dbe9d19292239a9d89f4969573ea8ba76700143489c9bce237bdd56`
- Embedded project.json SHA-256: `a9fb44d4012de1ae4fbb047a88d4cb8212bf3bf7db9e38ba1e76bf7f0da44ea4`

Do not distribute the superseded 3.7.8 / 3070801 image (SHA-256
`327c21a59c0c443cf36c2d24137f86bc9ee0e6177ca15990dda9228d4282c1d2`).
This replacement uses Git checkpoint `0e2ff1e4` plus the lab alignment changes;
the simulation input and original Linux results did not change.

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
The window title and page rail both showed 3.8.4. The freshly exported file
hashed to `0495e9070ccdc12d1fe977d802d41a36a373daee7ca0caf916448df42cb7dc17`.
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

### Handoff recheck (2026-12-07, developer only)

The unchanged RC1 DMG and operator card match the hashes above. The image passed
`hdiutil verify` and the staged app passed strict code-signature verification.
Using its pinned six-case project as input, the current Workbench exporter
produced a 60,882-byte rehearsal archive. In a separate process, the Workbench
read-only parser recovered all six jobs and all six results, identical to the
reference. This checks the archive code path, not launching the DMG or operating
the installed UI. The reviewer now also rejects missing, conflicting or extra
JSON records in either set of job/result paths, and boolean values substituted
for numbers. Run `make test-lab-cantilever-evidence` for the regression checks.

**Next action:** give only the pinned DMG and blank operator card to someone
outside development. Do not provide a rehearsal export or the reference results.
A matching archive digest or a successful reviewer check does not establish who
exported the file or whether they could reopen it. Independent acceptance remains pending.
