# Project maintenance observations through December 26, 2026

These measurements describe individual checkouts. Do not add savings across
dates or interpret them as a disk budget. See the [current storage and retention
rules](../docs/project-architecture-organization.md#generated-disk-use) before
running any cleanup.

## December 26: keep Release warm

For local development, the native disk tool now includes the standalone
Rust SDK Lese adapter. `--superseded=debug` restricts the version cleanup to
superseded first-party debug libraries. The existing `--superseded` scope
also includes release artifacts; it was used for **inventory only**.

The initial warm pass removed 9,844 regenerable entries. A separate pass
removed 180 entries belonging to superseded debug builds. After regression
builds, a final warm pass removed 2,617 entries. Both the ordinary and
debug-only superseded previews then found zero candidates. The estimated
732.96 MiB of superseded Release blocks was **not** reclaimed.

The same `du -k -d 2 .` walk measured 35,779,500 KiB before and 29,615,076 KiB
at the post-regression checkpoint (34.12 to 28.24 GiB, down **5.88 GiB**).
The tool still counted 23.92 GiB of retained Cargo profiles. The metadata
inventory of tracked and non-ignored files matched across the last warm pass.
The saved study HTML also matched its pre-cleanup SHA-256.

After cleanup, a second run of both previews left identical content inventories
for 35,501 regular files in the macOS desktop, worker, operator template and
SDK Release profiles plus `dist`. The aggregate SHA-256 of sorted paths, sizes
and file digests was `5e471b7e76ff09773e8a4b0a75f76177e430c1802060fae0f3a38a0be907bf44`.
This verifies the repeat previews only, not a pre-cleanup content baseline.
Cargo can refresh build metadata when launching the cleaner.

No cold cleanup, installation changes or release pruning were requested.
Research outputs, the separate Git checkout under `tmp/`, the Lese build
inputs and runtime data were excluded.

The two [architecture check modes](../docs/testing-and-ci.md) agreed on the
missing retained 1M case: `extended-physics/electric-conduction-plane-quad-1m`.
The default stopped there; the keep-going pass reached the live operator test
and returned failure for that one gate (62 of 63 targets passed). This did
not run a new million-node study or qualify the solver.

## Earlier runs

These entries were moved from the project organization guide. Dates,
measurement methods and test qualifications belong to the individual runs.

### Previous Local Maintenance: December 22, 2026

On one macOS checkout, ordinary test cleanup, verified superseded-library
cleanup and an explicit cold debug pass reduced `du -k -d 3 .` from 29.76 to
15.21 GiB. The last pass kept the remaining Release caches warm: their file
paths and SHA-256 digests matched across that pass. The 4.74 GiB of identified
local release libraries was **retained**, not part of the 14.55 GiB reduction.
The cold pass forces the next debug build to compile dependencies again.

### Previous Local Maintenance: December 21, 2026

On this macOS checkout, the same `du -kd 1 .` walk measured 29,805,664 KiB
before maintenance, 19,332,160 KiB after ordinary cleanup and 17,302,396 KiB
after version cleanup, regression builds and final cache cleanup. Net reduction:
11.92 GiB (about 42%). These are checkout measurements, not free-space guarantees.

Version cleanup removed 161 superseded library sets. Both previews then had
zero candidates. The retained Cargo debug and release profiles still occupied
14.58 GiB, including 7.23 GiB of shared macOS packaging output. No cold cleanup
was applied. The 1,767 files under the macOS bundle directory and `dist`
matched their pre-pruning digests. The existing research archive passed its
1,086-file checksum check and offline SDK replay.

The standalone maintenance CLI built offline from an empty Cargo target with
cached dependency sources. A two-version Cargo fixture reused the newer library
without rebuilding, regenerated the old version on rollback and refused cleanup
while a real release build held the output lock.

### Previous Local Maintenance: December 12, 2026

The first warm cleanup removed 42,098 entries. A same-root `du -x -k -d 1 .`
walk changed from 30,649,992 to 18,788,604 KiB, a reduction of 11.31 GiB,
rather than the old logical count of 15.07 GiB. This was before further builds
and the newly covered standalone operator template. No installed runtime,
research library, distribution or Git history was pruned.

After regression tests, a second warm cleanup removed 3,025 entries, including
the template cache. The final walk reported 18,727,524 KiB (17.86 GiB), down
11.37 GiB overall. `make disk-usage` found no remaining warm-clean candidates.
The separate `./scripts/kyuubiki dev-disk --cold-debug` preview estimated a
further 6.31 GiB in rebuildable dependencies; these were kept to avoid a cold build.

Eleven redundant icon paths (9,071,391 bytes) matched retained files by SHA-256.
This reduces checkout size, not Git pack size. In a separate 10,000-node plate
fixture with a displacement field, Workbench ZIP output went from 291,676 to
239,744 bytes at the same compression level. All 24 file names and decoded
contents matched. This is a fixture result, not a guaranteed compression ratio.

### Previous Local Maintenance: December 2, 2026

Of the 38.33 GiB in the checkout, 29.83 GiB was under `workers/` before
cleanup. The existing native policy removed 37,479 regenerable entries
(11.06 GiB of logical file lengths). Before editing documentation or running
browser tests, the same allocated-size walk measured:

| Allocated KiB (`du -k -d 1 .`) | Before | After |
| --- | ---: | ---: |
| Whole checkout | 40,190,192 | 32,532,164 |
| `workers/` | 31,279,948 | 23,996,112 |
| `sdks/` | 819,332 | 764,264 |
| `apps/` | 896,360 | 577,236 |
| Shared `target/` | 6,746,312 | 6,746,312 |

Net checkout reduction: **7.30 GiB**. The volume's available space went from
6.03 to 13.16 GiB at those observations. Allocated size, filesystem free space
and the cleaner's logical byte count are distinct measurements. The aggregate
content digest of all tracked and non-ignored untracked files matched before
and after deletion. No installed services, release bundles, dependency
libraries, research data, Git objects or remote disks were cleaned.

The [compact architecture map](../docs/current-architecture-map.md#workbench-modeling-path)
now separates modeling commands, project declarations, native execution and
result checks. The 2D panel and 3D solid browser suites have separate entries
in the existing workflow test lane. No new service, crate or topology module
was needed. This maintenance pass does not change evidence grades.

Both browser suites passed (7 panel and 6 solid cases, fixture backends).
The native workflow runner also selected the new solid suite as its own
shard and passed all 6 cases with the offline WASM Python distribution.
After rebuilding the runner and removing regenerated caches, the final walk
reported 32,533,320 KiB (31.03 GiB); the native preview found no candidates.

### Previous Local Maintenance: November 13, 2026

The native cleanup removed 84,199 regenerable entries after the Agent tests and
builds finished. The preview's 23.00 GiB was logical size, not recovered space.
The same `du -x -k -d 1 .` measurement before and after removal gave:

| Measurement | Before | After |
| --- | ---: | ---: |
| Repository allocated size | 46.14 GiB | 29.76 GiB |
| Data-volume available space (`df -k .`) | 6.98 GiB | 23.96 GiB |

Repository allocated size fell by 16.38 GiB. Volume availability includes
concurrent activity outside the project and is not an isolated cleanup metric.
The combined content digest of tracked and non-ignored untracked files matched
across cleanup. Dependencies, release products, credentials, runtime/research
data, existing Store/SDK/Agent work and installed service processes were kept.
No new version, commit, installation or remote-server cleanup was performed.

The accompanying organization change nests child-only operator code under its
supervisor and updates the architecture map and Rust navigation. Local macOS
verification passed 337 Agent unit tests, nine live operator integration cases,
strict CLI Clippy, workspace formatting, and the focused organization,
topology/matrix/tensor, extension, documentation and Store contract checks.
This was not the full `architecture-check`, a whole-workspace test run or new
Linux/Windows qualification. Tensor maturity/evidence gaps remain unchanged.

The [November 4 organization record](architecture-disk-organization-20261104.md),
[October 28 record](architecture-disk-organization-20261028.md),
[October 23 record](architecture-disk-organization-20261023.md) and
[October 18 record](architecture-disk-organization-20261018.md)
remain historical evidence, not the current disk inventory. Cleanup totals are
observations, not a standing storage budget: retained dependencies and release
caches explain most remaining build output, and test linking grows it again.
