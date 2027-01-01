# Version Line: daji 3.x

The active product identity is defined by the
[version policy](../config/version-line-policy.json) and
[brand metadata](../assets/brand/brand.json).

## Formal Line Record

- codename: `daji`
- active line: `3.x`
- current development point: `daji 3.10.6`
- current source revision: `daji 3.10.6.c`
- current documentation target: `daji 3.10.x` line
- source packaging target: `daji 3.10.6`; lab build configuration: 3080501, not an installed candidate
- verified macOS installation: `daji 3.10.6`, December 27, 2026. See the [three startup receipts](../releases/usability-evidence/3.10.6/macos-installed-desktop-smoke-atomic.json). The previous `3.10.5` runtime and its revision-4 library are retained for rollback.
- source revision base: `502e07af` (3.10.6.b). The [3.10.6 packaging snapshot](../releases/snapshots/3.10.6.json) records the earlier baseline.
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
aligned on `3.10.6`. Desktop/runtime manifests, first-party SDK package metadata,
brand mirrors, the repository update catalog, and language-pack targets also use `3.10.6`.
The fixed lab build uses its candidate version even when built from a newer source revision.
The macOS checks cover native startup, a separate read-only browser session
and [installed model-authored studies](../reports/installed-optical-3106.md).

## Source revisions

Use a single lowercase letter for a small follow-up to an existing patch:
`3.10.6` → `3.10.6.a` → `3.10.6.b` → `3.10.6.c`, up to `.e` only if needed. Go directly
to the next numeric patch for a separately installable update. A revision is
not a prerelease, a new compatibility target or proof of an installed build.

Set `current_source_revision` in the [book manifest](book-manifest.json) and
`sourceRevision` in the [brand](../assets/brand/brand.json) and its
[web copy](../apps/frontend/public/brand.json). Add a matching entry to the
[changelog](../CHANGELOG.md). Remove both fields for a fresh numeric patch.
Run `make sync-desktop-shared` and `make check-version-line`. Only matching
display labels inherit the suffix. Keep the numeric version for packages,
language packs, update ordering and the research library.
Results are scoped to the builds and inputs recorded there, not other platforms.
Registry publication and public binary distribution are separate actions.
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
