# Version Line: daji 3.x

The active product identity is defined by the
[version policy](../config/version-line-policy.json) and
[brand metadata](../assets/brand/brand.json).

## Formal Line Record

- codename: `daji`
- active line: `3.x`
- current development point: `daji 3.10.2`
- current documentation target: `daji 3.10.x` line
- source packaging target: `daji 3.10.2`; lab build configuration: 3080501, not an installed candidate
- last recorded macOS installation: `daji 3.10.2`, verified December 22, 2026 in the [installation snapshot](../releases/snapshots/3.10.2.json); the previous active runtime `3.10.0` and its revision-3 library are retained for rollback
- source base: `105fd870`; the independent `13d7a897` checkpoint predates the Lese 0.5.0 and model-guided trial integration
- sealed 3.8.4 candidate provenance: base `0e2ff1e4` plus lab version-alignment overlay, build 3080401
- first version: `3.0.0`
- terminal version: `3.20.9`
- cadence: minor positions `0..20`, patch positions `0..9`
- public launch channel: Reddit, subject to the retained readiness gates
- next line: not yet declared

## Transition Rules

Moxi 2.x and Tamamono 1.x are historical lines. Moxi's planned final
stabilization window is retained in `archived_lines`; it no longer constrains
the active Daji line. This transition does not assert that every planned moxi
patch was shipped.

Current development documentation follows `docs/book-manifest.json` and is
aligned on `3.10.2`. Desktop/runtime manifests, first-party SDK package metadata,
brand mirrors, the repository update catalog, and language-pack targets also use `3.10.2`.
Workbench's development server displays the book's development version. Ordinary
packaged builds use their package version; the fixed lab build uses its candidate
configuration. A change to the development badge does not retarget language packs.
The macOS rebuild, installation, three-shell startup checks and bounded
Workbench observation are tracked separately in the release snapshot. Registry publication
and public distribution are separate actions; this local acceptance does not
establish all-platform or complete GUI qualification.
Protocol/schema versions and persistent storage identifiers do not follow
product SemVer mechanically.

The [version/evidence ledger](current-line.md#version-and-evidence-ledger) owns
the active distinction between package metadata, recorded installation and
later source work. A commit subject alone does not reconcile those identities.

`make check-version-line` verifies the active policy rather than assuming
that the major must be 2. Historical snapshots and evidence keep their
original identity; a source version bump never promotes release readiness.

See [current-line.md](current-line.md), [daji-3.0.0.md](daji-3.0.0.md),
and [moxi-closeout.md](moxi-closeout.md).
