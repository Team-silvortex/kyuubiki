# Release Snapshots

This directory stores lightweight version snapshots for shipped or staged
product points.

Optional [source revisions](../docs/version-line.md#source-revisions) are
tracked in the book manifest and changelog. They do not add a new package
snapshot or replace installation evidence for the numeric version.

The goal is not to archive a full source tree for every small version.
Instead, each snapshot records:

- version and line metadata
- source commit
- notable product/runtime capabilities
- released desktop bundle paths
- verification status at the time of the snapshot

## Layout

- `index.json`
  Machine-readable list of known snapshots.
- `snapshots/<version>.json`
  One structured snapshot manifest per version.
- `qualification-records/<version>.json`
  Staged qualification evidence records for a release. These bind candidate
  IDs to capture/check commands and evidence bundle paths before any operator
  is promoted beyond review.
- `qualification-evidence/<version>/<candidate>-release-evidence.json`
  Release-retained validation reports captured from the qualification commands.
  These files are checked back through the validation profile runner so the
  release record points at evidence that can be replayed without reopening the
  full workflow UI.
- `qualification-review-decisions/<version>/<candidate>-review-decision.json`
  Reviewer-authored decision records for qualification candidates. These bind
  the reviewer identity, decision, release version, evidence path, and review
  gate before a release record can move from pending sign-off to another review
  status.
- `usability-evidence/<version>/<platform>-installed-desktop-smoke.json`
  Host-installed desktop startup evidence. Retained paths must use portable
  `@external` or `@bundle-root` aliases and pass the native report verifier.
- `usability-evidence/<version>/workflow-branch-recovery-fault-injection.json`
  Deterministic engine evidence that a recoverable branch failure does not
  cascade, that the same fault fails fast without a recovery policy, and that
  Agent watchdog failure and stale-timeout recovery preserve explicit reasons.
- `usability-evidence/<version>/orchestra-agent-process-loss-fault-injection.json`
  Live TCP evidence for idempotent Agent failover, side-effect replay blocking,
  and checkpoint-authorized recovery after a post-dispatch process loss.
- `usability-evidence/<version>/installer-journal-replay-fault-injection.json`
  Native disk evidence for atomic journal recovery, first-incomplete-step
  replay, completed-prefix preservation, and digest-tamper rejection.
- `update-catalog.json`
  Generated channel-to-version registry that gives desktop and installer
  surfaces one unified update view.

## Preparing a checkpoint

1. Use the previous snapshot as a structural reference. Add the new source
   version to `index.json` and `snapshots/<version>.json`. Record the base
   commit explicitly; do not guess a future commit hash. Archive the previous
   entry without modifying its verification results.
2. Align the first-party manifests, lockfile package versions, brand,
   book, language packs, and the channel, integrity and disk-hygiene contracts
   in `deploy/`. Keep independent schema versions and sealed candidates pinned.
3. Regenerate the derived files and check the result from the repository root:

```sh
make sync-desktop-shared sync-doc-book-version
make build-update-catalog build-installation-docs
make check-version-line check-language-packs check-desktop-shared
make check-doc-book check-doc-inventory
make architecture-check
git diff --check
```

4. Record the actual host, version and checks for installed builds. An older
   receipt, a successful package build and a startup from the build tree are
   not installed evidence. Verify retained reports with the native checker.
   Changing the local catalog does not publish an installer or a registry package.

## Current policy

- add one snapshot per meaningful shipped or staged product point
- prefer updating the snapshot structure carefully rather than creating many
  one-off formats
- keep artifact paths and verification signals concrete
