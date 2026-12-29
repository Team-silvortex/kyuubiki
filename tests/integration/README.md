# Integration Tests

This directory holds cross-process integration tests that exercise multiple
Kyuubiki programs working together.

The first target focuses on the local workstation stack:

- unified launcher
- orchestrator API
- Rust solver agents
- real HTTP job submission and polling

Current orchestrated API smoke now includes:

- `axial_bar_1d`
- `thermal_bar_1d`
- `spring_1d`
- `spring_2d`
- `spring_3d`
- `thermal_beam_1d`
- `torsion_1d`
- `heat_bar_1d`
- `heat_plane_triangle_2d`
- `heat_plane_quad_2d`
- `frame_2d`
- `frame_3d`
- `truss_2d`
- `plane_triangle_2d`
- `truss_3d`
- `plane_quad_2d`
- `thermal_frame_2d`
- `thermal_plane_quad_2d`
- `thermal_plane_triangle_2d`
- `thermal_truss_2d`
- `thermal_frame_3d`
- `thermal_truss_3d`

The orchestrator API smoke entrypoint is intentionally small:

- `orchestrator-agent-api-smoke.test.mjs`
- `orchestrator-agent-api-smoke/axial-thermal-smoke.test.mjs`
- `orchestrator-agent-api-smoke/structural-smoke.test.mjs`
- `orchestrator-agent-api-smoke/frame-thermal-smoke.test.mjs`
- `orchestrator-agent-api-smoke/workflow-smoke.test.mjs`

Run with:

- `make test-integration`
- `make test-integration-api`
- `make test-integration-cluster`
- `make test-integration-direct-mesh`
- `make test-integration-benchmark-profile-index`
- `make test-integration-direct-mesh-docker`
- `make test-integration-remote-ssh-fixture`
- `make test-integration-direct-mesh-docker-compare`
- `make test-integration-direct-mesh-docker-report`
- `make test-integration-ui-mechanical`
- `make test-integration-ui-thermal`

`make test-integration-desktop-gui` also checks the complete desktop call-chain
contract before browser regression: declarative action routing, guarded
mutation allowlists, Tauri registration, command permissions, and main-window
capabilities for Hub, Workbench, and Installer.

Remote deployment SSH fixture scaffolding lives under:

- `tests/integration/remote-ssh-fixture/`

That fixture is manual-only for now. It binds `127.0.0.1:2222`, uses a
throwaway key under `tests/integration/remote-ssh-fixture/runtime/`, and is not
started by the default integration targets. Use it explicitly with:

- `make test-integration-remote-ssh-fixture`

Before executable runs, inspect the contracts with:

- `cargo run -p kyuubiki-installer -- remote-ssh-fixture`
- `cargo run -p kyuubiki-installer -- remote-ssh-fixture-plan`

For repeatable host-independent mesh baselines, prefer the Docker harness:

- `make test-integration-direct-mesh-docker REPEAT=3`

That path builds the dedicated benchmark image, runs the direct-mesh suite
inside the container, and exports machine-readable summaries under
`tmp/direct-mesh-benchmark-container/`. The Make target defaults
`DOCKER_RUN_NETWORK=host` so the container can discover LAN direct-mesh agents.

The current checked-in Docker baseline lives at:

- `tests/integration/benchmarks/direct-mesh-docker-baseline.json`

The current checked-in workflow catalog baseline lives at:

- `tests/integration/benchmarks/workflow-catalog-benchmark-baseline.json`

The benchmark profile index contract smoke is intentionally local-only. It
creates temporary retained-run summaries and verifies that the profile index
advisory gate reports `pass` for valid metrics, `warn` for an empty root, and
keeps indexing when a malformed retained summary is skipped. It also covers the
default benchmark coverage manifest plus a custom `--coverage-targets`
manifest so future physics matrices can add completeness checks without
changing the indexer code:

- `make test-integration-benchmark-profile-index`

To compare an existing workflow catalog benchmark report against that baseline:

- `./scripts/kyuubiki compare-workflow-catalog-benchmark --current tmp/workflow-catalog-benchmark.json --baseline tests/integration/benchmarks/workflow-catalog-benchmark-baseline.json --report-out tmp/workflow-catalog-benchmark.compare.md --json-out tmp/workflow-catalog-benchmark.compare.json`
- `make test-integration-workflow-catalog-compare CURRENT=tmp/workflow-catalog-benchmark.json`

To run a fresh workflow catalog benchmark and emit current-vs-baseline reports:

- `make test-integration-workflow-catalog-report`

To run the remote workflow catalog regression flow against `kyuubiki-lab`:

- `./scripts/run-workflow-catalog-benchmark-regression.sh`
- `make test-integration-workflow-catalog-nightly`

To compare an existing Docker summary against that baseline:

- `make test-integration-direct-mesh-docker-compare CURRENT=tmp/direct-mesh-benchmark-container/latest/summary.json`

To run a fresh repeat-3 Docker benchmark and emit current-vs-baseline reports:

- `make test-integration-direct-mesh-docker-report REPEAT=3`

To run the remote regression flow against `kyuubiki-lab` and fail on threshold
regressions:

- `make test-integration-direct-mesh-docker-nightly`

The repository also includes `.github/workflows/direct-mesh-docker-nightly.yml`
for self-hosted runners on the same LAN. It is gated behind
`vars.KYUUBIKI_DIRECT_MESH_SELF_HOSTED == 'true'` so public GitHub runners do
not try to reach the private lab machine. The remote regression wrapper also
expects passwordless `sudo` on the lab host for the benchmark command path.

The repository also includes `.github/workflows/workflow-catalog-nightly.yml`
for self-hosted runners on the same LAN. It is gated behind
`vars.KYUUBIKI_WORKFLOW_CATALOG_SELF_HOSTED == 'true'` so public GitHub runners
do not try to reach the private lab machine.

To check [pending saves](../../docs/tutorial-recovery.html#unconfirmed-saves) without services,
run `node --test tests/integration/workbench-ui-checkpoint-documents.test.mjs`
from the repository root with the frontend dependencies and Chromium available.
Three consecutive browser processes share one disposable profile, not your regular profile.
The test mounts the real recovery panel and reads its IndexedDB journal.
Before any local binding it rejects a changed revision, a complete reply for another
request and a reply without version evidence. A correct reply can still be checked.
Document IDs, the connectivity action and receipt responses are fixtures; this
does not qualify an installed desktop build, a remote library or billing.

For offline draft, handoff and selection regressions, run from the same directory:

```sh
node --test tests/integration/workbench-ui-handoff-documents.test.mjs tests/integration/workbench-ui-group-labels.test.mjs
```

These suites mount Workbench components with synthetic records, no execution
service and no network access. Chromium downloads and reopens two distinct
Chinese drafts. A controlled file host holds other replies across manual edits,
cancellation and selection changes. The tests check that an incomplete embedded
draft cannot silently lose rows, and that labels or empty space cannot trigger
a file operation, switch a category or arm a connection. They do not exercise
native file dialogs.

The ordinary desktop CI group includes the offline selection suite. The
workflow shards cover the draft, handoff, project-file and label suites.
For drafts, study inputs, receipts and results, hold the first host reply, edit or switch away, then try
the same filename on the same document host. It must stay busy until the
reply settles. A different filename remains available; no late reply certifies
the new edit and only an explicit action may retry. A reservation lives in
one host session, not on disk or across independent application processes.

For the desktop selection, file history and project text regression pass:

```sh
node --test tests/integration/desktop-offline-selection.test.mjs tests/integration/workbench-ui-project-files.test.mjs apps/hub-gui/test/hub-project-history.test.mjs apps/hub-gui/test/hub-bundle-creation.test.mjs apps/installer-gui/test/overview.test.mjs apps/installer-gui/test/runtime-log-panel.test.mjs
```

Chromium loads the local UI modules in an isolated offline context. Hub exercises
history imports, favorites and delayed file receipts. A late file chooser
must leave the current path, focus and message intact, even after A to B to A.
Exercise typed edits, recent paths and restored history actions separately.
The desktop shell preview also checks that restoring an action selects the
recorded path without running that action again.
A successful creation still belongs in history, but cannot change that newer
selection or jump to inspection. Installer checks inventory and keyboard
navigation. All three copies of the command palette see late
replies after dismissal. The Workbench editor reads synthetic text files and
saves to an in-memory revision store. No script executes. These checks do not
exercise the system file picker, start desktop services or certify an installed
build.

Compare the saved **bytes** with the original, not just the text on screen.
The browser can display LF, CR and CRLF identically. The fixtures cover editing
at the file limit, cancelled file selections, a missing save receipt, and
undo across an in-place save versus a successful reread of a new revision.
The latter starts a new edit session, even if its text looks identical.

For the shell previews and a same-path archive reread, use local loopback:

```sh
node --test --test-concurrency=1 --test-name-pattern="Hub shared history|Hub mixed history|Hub keyboard:|Workbench keyboard:|wizard returns|read-only preview can reopen" tests/integration/desktop-shell-regression.test.mjs tests/integration/desktop-gui-layout-priority.test.mjs tests/integration/workbench-shell-regression.test.mjs tests/integration/desktop-deployment-update-closure.test.mjs tests/integration/workbench-ui-archive-reopen.test.mjs
```

The two Hub pages share a temporary browser profile. A stale click must not
export or erase an unseen change. Check the refreshed row, then retry explicitly.
If two older favorites point at the same path and have changed order, a second
Enter must not edit the other favorite. Focus returns to the active filter;
the user must select a row again. This covers ordered edits, not simultaneous
storage transactions. Check the **visible focus target** and the next key.

Compare the failed badges, the filtered download and the rows left by
**Keep failed only**. Their identities must agree even for older status text
with whitespace. Inspect the downloaded JSON, not the shortened note shown
on a card. Importing unrelated history must not truncate a note or invent an
execution time. A malformed file cannot partially replace history. A clipboard
or history failure has its own notice; the file receipt is not a status area
for these operations. The clipboard in this test is an in-memory substitute.

The archive preview reads a disposable file, cancels, rejects a damaged
revision and opens its replacement without adding it to the library. It also
delays a completed read until the next revision at that path has opened,
failed or been closed. Neither the old text nor its error can take over.

For Installer receipt recovery in the isolated desktop fixture:

```sh
node --import ./apps/frontend/test/support/register-alias-loader.mjs --test --test-reporter=spec --test-concurrency=1 tests/integration/desktop-installer-action-recovery.test.mjs tests/integration/desktop-deployment-update-closure.test.mjs apps/installer-gui/test/smoke.test.mjs
```

Check the visible receipt as well as the action event. A confirmed write
can still have pending reads. Retry the reads, not the write. Switching from
`stable` to `daji:latest` must not clear a pending plan or preview for
`stable`. Switching languages should rename the record buttons and the
current action receipt without reading the record again or changing the
original output. All service and update responses here are synthetic.

To exercise selection through a saved-record read and project import:

```sh
node --import ./apps/frontend/test/support/register-alias-loader.mjs --test apps/frontend/test/workflow/workbench-saved-navigation-recovery.test.ts apps/frontend/test/workflow/workbench-project-store-bundle-roundtrip.test.ts
node --test --test-name-pattern="Workbench project import preserves" tests/integration/workbench-ui-project-boundaries.test.mjs
```

The first command uses the workspace's synchronous selection setters. A
subscriber should see the remapped record, not an empty intermediate selection
in the previous project. The second uses an isolated loopback preview and holds
the version-list reply. With or without a workspace snapshot, the saved row
stays busy, a scripted save must be refused without a write, and a save after
the reply must append exactly once to the selected revision.

To cross-check an actual browser download against the Rust SDK, use the default
Cargo target directory and cached dependencies. From the repository root:

```sh
cargo build --offline --locked --manifest-path sdks/rust/Cargo.toml --example study_session
KYUUBIKI_STUDY_SDK_FILE_CHECK=1 node --test --test-name-pattern="session files:" tests/integration/workbench-ui-checkpoint-documents.test.mjs
```

This runs `--check` on the downloaded bytes and on an inconsistent revision.
The browser reopens the file in a fresh page. Only the in-memory read port
advances to revision 2; neither the browser nor the SDK submits work here.
Use the [live regression](workbench-study-session-live.mjs) for service handoffs.

On macOS, `node tests/integration/workbench-checkpoint-documents-macos.mjs --isolated`
requires the local frontend and desktop build dependencies, Swift and an APFS-cloneable
`target/desktop-cache/macos/release`. It builds a disposable native Workbench with a
private home, an isolated app ID and a loopback document library. The library accepts
two text saves and interrupts both replies. The test sends SIGKILL only to its own
child, twice with a busy panel and pending GET (before and after clearing B) and
once after the native journal has bound B but before the panel has received that
result. A wrong first version, missing evidence, a 422 index conflict, a reply
for a different request and a swapped document must leave Open and Clear disabled.
Later responses with a consistent but changed identity must still fail against
the local binding. Check the five visits, opened text,
version IDs, journal hashes and exactly two writes in
`outputs/document-receipt-cut-*/receipt.json`. Neither a system install nor a live
project library is needed. This does not simulate a disk losing power.

The Workbench UI smoke suite is split by domain so failures are easier to triage:

- `workbench-ui-mechanical-smoke.test.mjs`
- `workbench-ui-thermal-smoke.test.mjs`

These smoke tests intentionally target the product-owned UI automation
contract instead of localized labels. Before changing Workbench rail buttons,
library tabs, sample cards, loaded-model state, runtime panels, viewport
panels, or control-mode windows, run `make check-ui-automation-contract`.
