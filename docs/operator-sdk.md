# Operator SDK

This document defines the intended extension contract for new operator
capabilities in the `daji 3.x` line.

The goal is not to create a plugin marketplace first. The goal is to stop
adding new operators as one-off vertical slices and instead give them a stable
shape across:

- solver/runtime execution
- protocol exposure
- orchestration
- workflow composition
- validation

## Why this exists

Kyuubiki now has enough operator breadth that adding one more solver family is
not the hard part anymore.

The hard part is making sure each new capability can:

- describe itself clearly
- run through a stable runtime boundary
- emit predictable progress and results
- compose with other operators
- carry a verification story from the start

That is what the operator SDK is for.

## Design goals

An operator added through the Kyuubiki SDK should be:

- explicit
  no hidden assumptions about domain, family, or runtime mode
- composable
  outputs should be usable as workflow inputs
- headless-first
  operator definition should work before any specific UI exists
- validation-aware
  benchmark and smoke expectations should attach to the operator family early
- transport-stable
  protocol/runtime boundaries should not be re-invented per operator

## Core operator contract

Every operator should declare the following metadata:

- `id`
  stable unique operator identifier such as `solve.frame_3d`
- `version`
  operator-contract version, not just the repo release version
- `domain`
  `mechanical`, `thermal`, `thermo_mechanical`, or a future explicit domain
- `family`
  a stable family identifier such as `frame_3d`, `heat_plane_quad_2d`
- `kind`
  one of:
  - `solver`
  - `transform`
  - `extract`
  - `export`
  - `workflow_bridge`
- `summary`
  short human-facing description
- `capability_tags`
  stable tags such as `sparse`, `structured_mesh`, `result_projection`,
  `temperature_field`, `headless_safe`
- `input_schema`
  structured input contract reference
- `output_schema`
  structured output contract reference

For multi-operator chains, these schema refs should also be reusable from a
workflow dataset contract so that cross-operator intermediate values are not
described only by ad-hoc JSON convention. See
[workflow-dataset.md](workflow-dataset.md).

## Runtime contract

Each operator should expose one stable run interface:

- `input`
  typed payload matching the declared input schema
- `context`
  runtime context such as:
  - current project/model identity
  - execution mode
  - orchestrated vs direct-mesh
  - artifact/cache policy
- `progress`
  typed progress events rather than free-form strings
- `result`
  typed summary payload plus optional chunked detail payloads
- `error`
  typed failure model with operator-stable error codes

That gives every operator the same broad lifecycle:

1. validate input
2. advertise execution intent
3. emit progress
4. produce typed result
5. optionally publish chunked result details

Result identity is an admission rule, not a display label. `OperatorRegistry::run`,
`JsonOperatorAdapter::run` and the `execute_operator_json_abi` wrapper require
`result.operator_id` to equal the requested ID exactly. Empty, different,
case-changed or whitespace-padded IDs are rejected, never silently relabeled.
The shared check belongs to the Operator SDK, not GUI or Agent-specific policy.
Calling a custom handler directly outside these entrypoints bypasses this check.

A successful JSON ABI response must contain a result and no non-null `error`
field; even an empty error string is contradictory. Existing valid packages keep
the same ABI. Native Agent rejection uses `operator_package_dispatch_failed`,
retains the original task/operator identity and requires inspection before an
explicit rerun. This checks attribution and response consistency, not numerical
accuracy or rollback of side effects already performed by the operator. See the
[native result admission evidence](operator-store-integration.html#native-result-admission).

## Operator classes

### Semantic kind versus execution ABI

`kind: solver` describes what an operator does, not necessarily how it runs.
Registered built-in RPC solvers keep `kyuubiki.solver-rpc/v1`, `solver_rpc` and
`solver_method`. An external solver with an explicit nonempty `bundle://` or
`orchestra://` package reference and version can use
`kyuubiki.operator-execution/v1`, `operator_task` and `operator_id`. Its entrypoint
name must equal the operator ID; mirror, digest, authority, package identity and
host-readiness checks still apply. It cannot substitute this ABI for an existing
native solver. The reserved names include RPCs with no public workflow node
and both wire and catalog spellings of the Stokes methods. Reservation is
not a promise that a particular Agent advertises or executes the method.

Choose the binding **before** dispatch. The same operator ID can exist under
different authorities:

- **Central**: `OperatorTaskIR.build_from_descriptor/4` takes an explicit
  `execution.package_ref` of `orchestra://operator-package/<operator_id>`.
  Supply a concrete version and the entrypoint SHA-256 for a downloadable
  package. A placeholder (`library-managed`) is not an external solver pin.
  The descriptor, program and routing hints cannot silently change a pin.
  For a **native** workflow node, use `OperatorTaskIR.build/4` with its catalog
  ID instead. A made-up version on a central package is not a request to
  execute the same-named native handler.
- **Project**: install, inspect, enable the exact pin and prepare the task
  using `ProjectOperatorOperation`. Submit it directly to the bound Agent
  with that package activated. Orchestra can verify a `bundle://` envelope
  but its execution endpoint returns `operator_task_requires_bound_agent`;
  it cannot pick a pooled Agent or substitute an in-process implementation.

A library pin is a digest of the **entrypoint bytes**, not the task digest
or the manifest digest. Descriptor input accepts `execution.integrity.sha256`
or the explicit algorithm/digest pair. In the program use only
`package_integrity: {"algorithm":"sha256","digest":"…"}` (64 lowercase hex
digits), a concrete version, a package reference and the `operator_task` ABI.
A built-in RPC cannot satisfy a library pin. Recomputing a task digest does
not repair a disagreement with a pin in its descriptor. Identity checks
within a document are not publisher authentication.

For cross-language tasks, preserve `integrity.task_digest_encoding` as issued.
The explicit `kyuubiki.task-digest/typed-ieee754-v2` encoding requires a peer
that advertises it. Omitting the field selects `kyuubiki.task-digest/fixed15-v1`,
not automatic detection. Do not change the encoding to make a peer eligible.

Project manifests accept the five TaskIR kinds. The older pin spelling
`solve` stays intact in the project record but compiles to `solver`.
A new package does not need a catalog entry to run this way. This does
not make it discoverable in every editor or eligible for arbitrary graphs.

To check the distinction with the repository template, run from
`workers/rust` with test dependencies for `apps/web` installed:

```sh
cargo build --locked --manifest-path templates/operator-crate-template/Cargo.toml
cargo test --locked -p kyuubiki-cli --test headless_live external_descriptor_runs_through -- --ignored
cargo test --locked -p kyuubiki-cli --test headless_live real_rust_and_elixir_typed_tasks -- --nocapture
```

The first test uses real local Orchestra and Agent processes with a loopback
package fixture. The ID must be absent from both the Web catalog and the
engine registry. A mismatched version or library digest must fail before
the first package request. For the valid task, check the receipt for
`external_operator_package_executed`, `bound_orchestra_fetch`, the downloaded
entrypoint digest and the original task digest, not just a successful HTTP
status. The second checks the advertised solver names against SDK and HTTP
preflight, then compares real native results from both authoring languages.
Neither test exercises store login or remote publication.

The optional `operator.thermal-q9-rect` package demonstrates this split without
adding a Q9 branch to the engine. It remains partially validated: supplied nodal
temperatures, conforming axis-aligned rectangles, linear plane stress and bounded
mesh size only. Its package-owned `workflow_bridge.heat_to_thermal_q9_rect_2d`
accepts native Q4 heat results in Kelvin, with identical node identities and four
heat subcells per Q9 cell; it does not interpolate arbitrary meshes. See the
[HTML package guide](research-model-driven.html#q9-package) and
[bridge contract](../schemas/heat-to-thermal-q9-nodal.schema.json).
Real-Agent heat/bridge/mechanics sequencing is tested independently from the native
solver. This does not qualify durable workflow recovery, dynamic-package
cancellation/progress propagation, or arbitrary multi-material interfaces.

The first useful SDK split is by operator class.

### `solver`

Examples:

- `solve.axial_bar_1d`
- `solve.frame_3d`
- `solve.solid_tetra_3d`
- `solve.thermal_plane_quad_2d`

These consume a study/model payload and produce result summaries plus detailed
element/node fields.

### `transform`

Examples:

- mesh generation from a higher-level model recipe
- result projection from heat into thermo-mechanical input
- model normalization

These consume one typed artifact and produce another typed artifact.

### `extract`

Examples:

- hotspot extraction
- result-table extraction
- selected-field summary extraction

These should be cheap, stable, and workflow-friendly.

### `export`

Examples:

- JSON export
- CSV export
- future report/package exports

These should be treated as operators too, not as UI-only side effects.

### `workflow_bridge`

Examples:

- `heat -> thermo_mechanical`
- future chained post-processing bridges

These should declare both their upstream accepted output shape and downstream
produced input shape.

## Minimum validation payload

A new operator should not be treated as real support until it has:

- a formal family baseline in
  [accuracy-baselines.md](accuracy-baselines.md)
- at least one official sample or fixture
- at least one orchestrated or direct-mesh smoke path
- a stable result summary shape

The SDK should make this visible, not leave it implied.

Suggested validation metadata per operator family:

- `baseline_status`
  `verified`, `partial`, or `unverified`
- `baseline_cases`
  named benchmark/sample references
- `smoke_paths`
  orchestrated, direct-mesh, UI, or workflow paths
- `tolerance_profile`
  pointer to family-level tolerance expectations

## Packaging model

The SDK should support three operator origins:

- `built_in`
  ships in the repository and runtime by default
- `external_local`
  added from a local bundle, workspace, or extension path
- `external_remote`
  discovered through a trusted remote catalog or runtime registry

`daji 3.x` should prioritize `built_in` and `external_local` first.

Remote operator discovery should only be added when:

- trust and signing rules are explicit
- capability negotiation is stable
- failure modes are understandable

## Current Rust-side shape

The operator SDK now has a Rust-first representation because the runtime
contract already lives closest to the Rust data plane.

This SDK is the Rust-only surface for extending operators. It is intentionally
separate from the headless SDKs, which are for UI-free control and execution.
The closest frontend analogue is that wasm Python DSL authoring is not the same
thing as headless Python automation.

The current shape includes:

- `OperatorDescriptor`
- `OperatorPortDescriptor`
- `OperatorValidationProfile`
- `OperatorValidationStatus`
- `OperatorSchemaRef`
- `OperatorRunRequest`
- `OperatorRunResult`
- `OperatorArtifactRef`

### Architecture And Tensor Status

The machine-readable module owner is `sdk-operator`. It owns
`workers/rust/crates/operator-sdk` and `workers/rust/templates`; Installer owns
admission and deployment actions but no longer owns the SDK itself. Engine and
Installer depend on this module through explicit topology edges.

The `sdk_operator` tensor paradigm is distinct from `sdk_headless`. Current
authoring, manifest, readiness, host-policy, workflow-extension, fuzz, and
dynamic-library evidence qualifies the Rust extension contract. Dynamic
packages now cross the host boundary through `kyuubiki.operator-json-c/v1`:
only UTF-8 JSON bytes and a fixed C buffer struct cross the library boundary;
Rust trait objects, registries, `serde_json::Value`, and allocator ownership do
not. A real Agent
loads both external-local and Installer-managed packages, dispatches over the
TaskIR RPC boundary, rejects package-integrity substitution, and executes again
after rejection. The bound-Orchestra path now resolves and serves exactly one
current-target package, while Installer downloads, verifies, and atomically
installs it. The Agent consumes the same contract automatically for admitted
`orchestra_fetch` TaskIR, hot-loads the package, and distinguishes a first fetch
from a verified cache hit. The complete six-stage journey passes natively on
macOS aarch64 and physical Linux x86_64 with retained content-bound evidence.
The current JSON C ABI also has retained GitHub-hosted Windows
x86_64-pc-windows-msvc operational evidence. Its v2 report binds the current
source tree, stable C ABI, six execution stages, two attachments, CI provenance,
tamper recovery, Installer lifecycle, and residue cleanup. This closes the
Windows Operator SDK operational tensor coordinate without implying Windows
desktop-shell distribution qualification.
`cache_scope: none` causes
immediate post-dispatch eviction through a new host-leased generation, and
same-package version rotation is isolated from in-flight tasks. A focused
release qualification now measures dynamic activation, first dispatch, compact
and medium steady dispatch, and concurrent throughput without borrowing general
solver numbers. A two-physical-host qualification also proves a real
Elixir Orchestra dispatching two disposable package tasks to an
Installer-managed Linux Agent, with two complete authenticated fetch sequences,
two executions, two evictions, a later refetch, and zero retained package or
qualification residue.

### Author-facing crate

The first author-facing Rust SDK crate now also exists in
`workers/rust/crates/operator-sdk` and provides:

- `OperatorHandler`
  low-level trait for fully custom operator handlers
- `JsonOperator`
  typed JSON-input helper trait for most operator authors
- `OperatorRegistry`
  in-process registration, descriptor lookup, and run dispatch
- `OperatorSdkError`
  duplicate-registration, decode, and handler failure surface
- `OperatorDescriptorBuilder`
  builder-style descriptor assembly so authors do not need to hand-write large
  `OperatorDescriptor` structs
- `operator_summary_result`
  helper for common summary-only operator outputs
- `operator_descriptor_readiness(...)`
  pure Rust author-side self-check for descriptor completeness before runtime
  loading is involved
- `operator_package_manifest_readiness(...)`
  manifest-only readiness report for external-local packages
- `operator_package_descriptor_readiness(...)`
  package/descriptor alignment check so manifest operators cannot silently drift
  away from the registered Rust descriptors
- `operator_sdk_surface_manifest()`
  machine-readable index of the Rust-only operator authoring, runtime,
  readiness, package-manifest, package-loading, and platform ABI surfaces

There is now also a minimal example operator at
`workers/rust/crates/operator-sdk/examples/minimal_operator.rs` that shows:

- declaring a descriptor with ports and validation metadata
- implementing `JsonOperator` with a typed input struct
- registering the operator in `OperatorRegistry`
- running it through the shared `OperatorRunRequest` path

There is also a more domain-shaped example at
`workers/rust/crates/operator-sdk/examples/electrostatic_peak_field_operator.rs`
showing a real electromagnetic post-processing operator that accepts
`SolveElectrostaticPlaneQuad2dResult` and emits a compact peak-field summary.

### External-local packaging

For external-local authoring, there is now a copyable starter crate at
`workers/rust/templates/operator-crate-template/` with:

- a ready-to-rename `Cargo.toml`
- a minimal typed operator in `src/lib.rs`
- a tiny runnable `src/main.rs`
- a crate-local smoke test so authors start with a feedback loop immediately
- a `kyuubiki-operator.json` manifest for external-local discovery using
  `{lib_prefix}` / `{lib_extension}` placeholders for cross-platform library
  naming
- required package-level industrialization fields:
  `sdk_api_version`, `execution_abi`, `minimum_host_version`,
  `validation_status`, and `validation_notes`
- strict manifest validation, so packages that do not declare their SDK
  contract or verification posture fail before runtime activation

The current package manifest contract is:

```json
{
  "schema_version": "kyuubiki.operator-package/v1",
  "sdk_api_version": "kyuubiki.operator-sdk/v1",
  "execution_abi": "kyuubiki.operator-json-c/v1",
  "package_id": "operator.template.summary",
  "package_version": "0.1.0",
  "minimum_host_version": "1.15.0",
  "validation_status": "partial",
  "validation_notes": "Describe smoke, baseline, or qualification evidence.",
  "runtime": "rust_crate",
  "entrypoint": "target/debug/{lib_prefix}my_operator.{lib_extension}",
  "operators": [
    {
      "operator_id": "extract.my_summary",
      "kind": "extract",
      "entry_symbol": "run_my_operator_json"
    }
  ]
}
```

For `daji 3.x`, `validation_status` should normally stay `partial` unless the
operator family has explicit baseline evidence and release checks.
The template keeps `minimum_host_version` at `1.15.0` as a backward-compatible
floor for the sample package; new moxi-only packages may raise that floor to
the first host line they actually require.
The engine host checks `minimum_host_version` before activation, so an operator
package built for a newer host line fails at load time instead of reaching an
undefined runtime path.
It also requires `execution_abi: kyuubiki.operator-json-c/v1` at manifest,
distribution, resolution, preflight, installed-receipt, and Agent execution
boundaries. The host serializes `OperatorRunRequest`, invokes the operator's
declared JSON entry symbol, decodes directly from the borrowed plugin-owned
response buffer, and returns that buffer exactly once to the same library through
`kyuubiki_operator_json_free` with an RAII guard. This remains valid when the
host and package use different Rust or `serde_json` versions because no
Rust-layout value or cross-allocator ownership crosses the ABI.
Successful activation also produces a package admission summary with the host
version, SDK API version, execution ABI, validation status, validation notes,
runtime, and operator ids so Installer and future CLI/UI surfaces can explain what was
accepted without reparsing the full package manifest.
Hosts can also call the external-operator preflight path to collect accepted
and rejected package summaries without activating dynamic code. Runtime loading
remains fail-fast, while preflight is the user-facing explanation surface.
Agent deployments now invoke this loader inside a supervised child for startup
validation and each external call, rather than loading native code into the
Agent control process. The same Agent executable hosts the child; the package
ABI is unchanged. Do not rely on process-global plugin state surviving between
tasks. Direct Engine embedding remains in-process. See the
[isolation contract and tested limits](operator-store-integration.html#native-process-isolation).
The installer exposes the same read-only path as machine-readable JSON:

```bash
cargo run -p kyuubiki-installer -- operator-package-preflight ./operator-packages
cargo run -p kyuubiki-installer -- operator-package-preflight ./operator-packages --out tmp/operator-package-preflight.json
cargo run -p kyuubiki-installer -- operator-package-preflight ./operator-packages --fail-on-rejected
cargo run -p kyuubiki-installer -- operator-package-preflight ./operator-packages --fail-on-readiness-warnings
```

After preflight, Installer can own the package instead of asking Agent to load
from an authoring tree:

```bash
cargo run -p kyuubiki-installer -- install-operator-package ./operator-packages/example
cargo run -p kyuubiki-installer -- fetch-operator-package http://127.0.0.1:4000 operator.example 0.1.0
cargo run -p kyuubiki-installer -- operator-package-status
cargo run -p kyuubiki-installer -- uninstall-operator-package operator.example
```

The default store is the platform preference directory under
`kyuubiki/operator-packages`; every command accepts `--store-root path` for an
explicit isolated store. Installation first applies strict package readiness,
then copies only the manifest and current-platform dynamic library into a
staging directory, records SHA-256 provenance, verifies the staged package,
and atomically activates `packages/<package_id>`. Status re-verifies installed
content and exposes the exact `packages_root` that Agent should use. Uninstall
removes the selected package and prunes an empty store, so package lifecycle
does not leave a hidden authoring-tree or cache burden.
If a partial installation or damaged receipt is encountered, uninstall still
removes the validated package-ID target and reports `receipt_verified: false`
plus the receipt error instead of trapping the user with an unremovable store.

The same package ID is idempotent only when version, manifest, and binary
digests match. Different content requires an explicit uninstall before
replacement. The current lifecycle intentionally has no multi-version slots or
rollback yet; cross-platform packages must also carry a valid entrypoint for
each platform on which they are installed.

### Orchestra-owned distribution

Prepare release candidates with the native Installer API
`prepare_operator_distribution(manifest_path, artifacts, output)` or
`kyuubiki-installer prepare-operator-distribution <manifest> <output> <rust-target>=<library> ...`.
This copies already-built target libraries, checks bounded binary headers, and
generates the existing distribution index from actual sizes and hashes. It does
not load, sign, approve or publish code. Output directories must be new; targets
are explicit, not inferred from the packager's host. See the
[cross-platform release guide and backend handoff](operator-store-integration.html#release-build).

Publish-time platform variants use
`kyuubiki.operator-package-distribution/v1`, separate from the execution
manifest. The index lives at
`<package-id>/<version>/kyuubiki-operator-distribution.json` under the directory
configured by `KYUUBIKI_OPERATOR_PACKAGE_DISTRIBUTIONS`. Each target such as
`linux-x86_64` or `macos-aarch64` names a package manifest and dynamic library by
strict relative path, exact byte size, and lowercase SHA-256 digest.
Both the distribution and resolved response declare the same execution ABI as
the inner package manifest, so Installer rejects incompatible packages before
downloading executable bytes and verifies the declaration again after download.

Orchestra resolves one exact target as
`kyuubiki.operator-package-resolution/v1`. It never substitutes another target
and serves only the indexed manifest and entrypoint. Installer disables HTTP
redirects, limits response sizes, rechecks identity, path, size, and digest, then
passes the materialized package through the same preflight and atomic managed
store used for local installation. If the control plane requires authentication,
the command reads `KYUUBIKI_ORCHESTRA_TOKEN`; tokens are not accepted as command
arguments and are not written to package receipts.

The schemas and portable examples are:

- `schemas/operator-package-distribution.schema.json`
- `schemas/examples.operator-package-distribution.json`
- `schemas/operator-package-resolution.schema.json`
- `schemas/examples.operator-package-resolution.json`

TaskIR emits `kyuubiki.operator-package-fetch-request/v1`. During `execute`, an
Agent configured with one `--orchestrator-url`, its cluster token, and a managed
`--operator-packages-root <store>/packages` now consumes that request directly.
It accepts an empty package directory, serializes concurrent misses, rechecks the
cache after acquiring the fetch lock, invokes the native Installer library API
without a subprocess, and builds each miss in an owner-marked
`<store>/agent-runtime-generations/sessions/<session>/generations/<generation>`
store. Existing verified packages other than the replaced package are carried
into the candidate generation. The Agent probes the complete candidate in an
isolated child and identity-checks it before atomically swapping the host binding.

An in-flight task retains its generation through an `Arc` lease until its child
is stopped and reaped. The retired generation is deleted only after the final
lease is released, not while another call still uses its library. This design
supports sequential same-package upgrades without explicit uninstall; current
Windows process-tree qualification remains separate. The execution receipt reports
`bound_orchestra_fetch` together with `fetched_and_activated` or
`verified_cache_hit`. Preflight performs no download.

Each Agent session holds an exclusive cross-platform file lease. Startup probes
older session leases: unlocked sessions are validated and removed, locked live
sessions are retained, and malformed or symlinked sessions are retained
fail-closed. Pre-session unleased generation directories are also counted as
invalid and never guessed safe to delete while an older Agent may still be alive.
After old Agents stop, Installer cleanup may remove that visible legacy residue.
The `cache_generation` execution receipt exposes all three counts
through `kyuubiki.agent-operator-generation-execution/v1`; its schema and example
are `schemas/agent-operator-generation-execution.schema.json` and
`schemas/examples.agent-operator-generation-execution.json`.

For `cache_scope: none`, successful or failed dispatch now attempts an immediate
generation switch that excludes the requested package. The old generation stays
leased until every in-flight child call releases it; the response embeds
`kyuubiki.agent-operator-cache-eviction/v1` with the policy, disposition,
remaining package count, and replacement generation receipt. Successful
responses place it under `operator_package_execution.cache_eviction`; failed
dispatch places it under `operator_task_failure_receipt.cache_eviction`. Its
schema and example are `schemas/agent-operator-cache-eviction.schema.json` and
`schemas/examples.agent-operator-cache-eviction.json`.

For `cache_scope: job`, every execute RPC must include a visible `job_id`. The
Orchestra must send `release_operator_package_job` only after all task RPCs for
that job have settled. The Agent tracks package ownership in both directions,
retains packages shared with another job or a `session`/`agent` scope, and uses
one generation switch to evict every package owned only by the terminal job.
Repeated release is idempotent, and `cancel_job` invokes the same release path
after registering cancellation. The portable receipt is
`kyuubiki.agent-operator-job-cache-release/v1`; its schema and example are
`schemas/agent-operator-job-cache-release.schema.json` and
`schemas/examples.agent-operator-job-cache-release.json`.

Qualified native dynamic-library evidence exists on macOS aarch64 and physical
Linux x86_64. The current ABI has also passed a native GitHub-hosted Windows
run; its v2 retained rerun remains explicit rather than being inferred from the
Unix hosts or promoted from historical evidence.

For the repository template package, use the Make target:

```bash
make operator-package-preflight
make operator-package-preflight OUT=tmp/operator-package-preflight.json
make operator-package-preflight FAIL_ON_REJECTED=1
make operator-package-dynamic-smoke
make check-operator-package-dynamic-smoke IN=tmp/operator-package-dynamic-smoke.json
make qualify-operator-sdk-multihost-operational-remote REMOTE=kyuubiki-lab
make check-operator-sdk-multihost-operational-qualification
make qualify-operator-package-acquisition-operational-remote REMOTE=kyuubiki-lab
make check-operator-package-acquisition-operational-qualification
make qualify-operator-sdk-performance
make check-operator-sdk-performance-qualification \
  REPORT=releases/usability-evidence/2.19.0/operator-sdk-performance-qualification.json
make qualify-operator-sdk-windows-operational
make check-operator-sdk-windows-operational-qualification
```

The JSON schema is `kyuubiki.operator-package-preflight/v1` and includes
accepted package summaries, rejected package reasons, host version, registry
kind, package readiness issues, readiness warning/error counts, and a safety
block that confirms dynamic libraries were not loaded. Use
`--fail-on-readiness-warnings` in CI when a package should be release-ready
rather than merely discoverable.

`make operator-package-dynamic-smoke` goes one step further for the repository
template package: it runs the template crate tests, runs strict package
preflight, builds the template `cdylib`, executes the engine host dynamic
loading smoke, then starts a package-enabled Agent and dispatches the operator
through RPC. The Agent stage also rejects a TaskIR whose package digest does not
match the activated entrypoint and proves recovery with a subsequent valid run.
The final stage installs the same package into an isolated Installer-managed
store, repeats the Agent execution/tamper/recovery journey, uninstalls it, and
requires the store to be residue-free.
It writes
`tmp/operator-package-dynamic-smoke.json` by default; override with
`OUT=tmp/custom.json`. Use it when changing the SDK host, package manifest,
template, or dynamic-library activation path.
`make check-operator-package-dynamic-smoke` validates the retained report
schema, package/operator summary, stage order, stage descriptions,
repo-local working directories, reproducible command vectors, stage success,
and repo-local evidence paths.
The retained report contract is also documented as
[operator-package-dynamic-smoke.schema.json](../schemas/operator-package-dynamic-smoke.schema.json)
with a fixture at
[examples.operator-package-dynamic-smoke.json](../schemas/examples.operator-package-dynamic-smoke.json).
The retained `v3` contract has six ordered stages, ending in
`installer_managed_agent_lifecycle`. Repository-local paths in retained
preflight evidence are normalized to project-relative paths with portable `/`
separators on every host.

`make qualify-operator-sdk-performance` builds both the host and official
template in release mode, activates the real package layout, and verifies that
exactly one traceable dynamic operator was loaded before measuring it. The
retained macOS aarch64 report records zero errors, a 9.208 microsecond compact
p95, a 366.042 microsecond p95 for a 4096-value request, and about 516,407
dispatches per second across four workers. First dispatch is 0.411 ms. The
source-bound cold activation is 429.674 ms, while five activations with the
dynamic library already resident have a 0.417 ms p95. Separating those two
signals prevents release-build load from being mistaken for repeated Engine
work. The report also binds the zero host-side response-copy path, cached
built-in registry clone, singleton per-library registry, and same-library RAII
release contract to a source-tree digest.

The multihost target runs that same six-stage contract in an isolated local
staging root and a unique remote Linux work root, then removes both. Its combined
report binds the macOS and Linux smoke/preflight attachments by SHA-256, checks
package, operator, host-version, and SDK API parity, and records completed and
deferred platforms separately. Current retained evidence lives under
`releases/usability-evidence/2.16.4/`; it records macOS and Linux as complete,
Windows as deferred, and `release_complete: false`.

The Windows lane is a separate native qualification rather than an inferred
third row in that report. It requires x86_64 Windows with the MSVC ABI, runs all
six dynamic-package stages, requires a `.dll` entrypoint, binds the dynamic
smoke and preflight attachments by SHA-256, and records either GitHub Actions or
explicit self-hosted provenance. The repository workflow
`.github/workflows/operator-sdk-windows-qualification.yml` can be dispatched
manually and uploads `operator-sdk-windows-operational-evidence`. A physical
Windows host can run the same native command after setting the five visible
`KYUUBIKI_QUALIFICATION_*` provenance variables. Reviewed GitHub-hosted evidence
under `releases/usability-evidence/2.15.0/` remains historical proof for the
earlier dynamic boundary. Current-line v2 evidence is retained under
`releases/usability-evidence/2.19.0/`; it reports
`kyuubiki.operator-json-c/v1` in the top-level report, dynamic smoke, and
Installer preflight, and records the originating GitHub Actions run and source
commit.
The current v2 qualification contract requires the top-level report, dynamic
smoke attachment, and Installer preflight package to agree on
`kyuubiki.operator-json-c/v1`. The workflow captures into an isolated `tmp/`
directory and verifies that exact fresh report before upload; it cannot pass by
re-reading historical evidence bundled with the repository. Repository
retention rebases only the two attachment paths, recomputes their SHA-256
bindings, and revalidates the complete report.

The current two-host acquisition report lives at
`releases/usability-evidence/2.19.0/operator-package-acquisition-operational-qualification.json`.
It uses a real Elixir Orchestra on macOS and an Installer-managed release Agent
on physical Linux. The operator package exists centrally only, the remote build
artifact is removed before Agent startup, both `cache_scope: none` dispatches
resolve/download/execute/evict independently, and the retained report is
sanitized of host identity, address, credentials, SSH aliases, and absolute
paths.

The Rust operator SDK now defines the first external-local manifest,
discovery, and activation-boundary helpers:

- `OPERATOR_PACKAGE_SCHEMA_VERSION`
  stable schema id for external-local package manifests
- `OPERATOR_PACKAGE_MANIFEST_FILE`
  canonical manifest filename
- `OperatorPackageManifest`
  external-local package manifest contract
- `read_operator_package_manifest(...)`
  single-manifest parser and validator
- `discover_operator_packages(...)`
  scans a directory tree for `kyuubiki-operator.json`
- `OperatorPackageLoadPlan`
  resolved activation plan with manifest, root directory, and entrypoint path
- `OperatorPackageActivator`
  runtime-host hook that turns a load plan into registered operators
- `discover_and_activate_operator_packages(...)`
  convenience path for discovery plus host-driven activation
- `operator_package_descriptor_readiness(...)`
  non-loading readiness gate that checks manifest fields, Rust-only runtime
  declaration, descriptor fields, validation evidence, port shape, and
  manifest/descriptor id alignment

This means external-local support has now moved past simple discovery and into
an explicit activation boundary:

1. discover package roots
2. parse stable manifests
3. run non-loading readiness checks
4. resolve package entrypoints into load plans
5. let the runtime host activate those plans into an `OperatorRegistry`
6. bind the activated registry to the Agent and dispatch matching TaskIR

### Agent package execution

When `operator_packages_root` is configured, Agent startup now creates the real
dynamic host before publishing its descriptor. The descriptor reports the
actual activated package count; an empty root, load failure, or configured-count
mismatch fails startup rather than advertising a host that cannot execute.

External-local TaskIR uses the same protocol request as built-ins, with an
`OperatorTaskInputEnvelope` containing separate `payload` and `config` values.
Before dispatch, the Agent requires all of the following to match the activated
manifest and binary:

- `package_ref` is exactly `bundle://<package_id>`
- package version and operator kind match the manifest
- `package_integrity.algorithm` is `sha256`
- `package_integrity.digest` matches the activated entrypoint bytes

Successful execution returns a path-free package receipt with package, SDK,
runtime, operator, validation, and entrypoint digest identity. Failures return a
typed stage and recovery action. The retained integration test
`live_agent_loads_executes_rejects_tamper_and_recovers` proves valid execution,
fail-closed digest handling, and post-failure recovery through the Agent RPC
surface.

What remains intentionally host-owned is platform policy, not the full loading
mechanism. The SDK still does not hardcode one universal desktop/headless
loading policy, but the engine runtime now has a real dynamic-library host for
trusted local packages. The final mount-and-bind step is still represented by
the `OperatorPackageActivator` host hook so desktop, headless, and future
sandboxed runtimes can adopt different loading policies without changing the
operator author contract.

The current load-plan resolver also supports cross-platform library naming in
two ways:

- manifest placeholders such as `{lib_prefix}` and `{lib_extension}`
- fallback candidate resolution that maps library names onto the current
  platform when the manifest uses a portable basename

### Runtime migration status

The first runtime migration is also in place:

- built-in `extract.*` operators now dispatch through the Rust operator SDK
  registry path inside `workers/rust/crates/engine`
- built-in `export.*` operators now dispatch through the same registry path
  instead of direct hard-coded executor branches
- built-in non-bridge `transform.*` operators now dispatch through the same
  registry path
- built-in bridge-oriented `transform/workflow_bridge` operators now dispatch
  through the same registry path, so coupled heat/thermo and electrostatic/heat
  bridge execution already shares the author-facing Rust SDK boundary
- the engine now also exposes a host-side assembly boundary for external-local
  packages:
  `built_in_operator_registry(...)` for built-ins,
  `built_in_registry_with_external_packages(...)` for built-ins plus discovered
  packages, `load_external_operator_packages_with_dynamic_host(...)` for the
  real dynamic-library path, and `DeferredDynamicLoadActivator` as the explicit
  default when platform dynamic loading has not been enabled yet
- external-local activation now runs through an explicit trust policy surface
  in the engine host config:
  package-id allowlists, runtime allowlists, absolute-entrypoint toggles, and
  package-root boundary checks are all evaluated before activation
- the Agent now owns a live dynamic-host session for `external_local` TaskIR,
  publishes the actual activated count, verifies package identity and binary
  digest, and emits a sanitized execution receipt

### Model-assisted Rust authoring

The Rust Operator SDK exposes a machine-readable authoring surface for models
without turning model output into executable authority:

- `operator_model_authoring_manifest()` describes accepted operator kinds,
  handler traits, workflow data classes, the required authoring sequence, and
  hard trust boundaries.
- `OperatorModelDraft` carries the descriptor, input/output JSON schemas, Rust
  handler shape, and a bounded algorithm outline.
- `validate_operator_model_draft(...)` reuses descriptor readiness and adds
  model-specific limits for ports, tags, algorithm steps, side effects, and
  validation posture.
- [`operator-model-draft.schema.json`](../schemas/operator-model-draft.schema.json)
  is the portable draft contract; the matching fixture is
  [`examples.operator-model-draft.json`](../schemas/examples.operator-model-draft.json).

The output is deliberately a draft, not Rust source, a package, or a loaded
operator. An author or controlled code-generation pipeline must still implement
the Rust handler, run descriptor and package preflight, build the package, pass
dynamic smoke, and let the engine host apply trust policy before activation.
Models cannot load dynamic libraries or grant their own qualification status.

Built-in descriptors now carry:

- typed input/output ports
- artifact types
- dataset-value hints
- validation metadata such as `baseline_status`, `baseline_cases`, and
  `smoke_paths`

That does not mean every operator must execute in Rust forever. It means the
contract should be runtime-neutral and transportable.

## Current control-plane shape

The orchestrator now exposes built-in operator descriptors over HTTP:

- `GET /api/v1/operators`
- `GET /api/v1/operators/:operator_id`

These endpoints currently describe the built-in operator catalog in a shape
aligned with the Rust-side `OperatorDescriptor`.

## Suggested protocol shape

The public protocol should grow toward:

- `describe_operator`
- `list_operators`
- `run_operator`
- `cancel_operator_run`

This can live alongside the current explicit solver RPC methods while the SDK
is still maturing.

`daji 3.x` does not need to delete the current explicit methods first.
It needs to stop painting itself into a corner when operator count grows.

## First 1.x priorities

The operator SDK should first support families that already have strong
verification momentum:

1. `frame_3d`
2. `thermal_frame_3d`
3. `thermal_truss_2d / 3d`
4. `heat_plane_triangle_2d / quad_2d`
5. `spring_1d / 2d / 3d`
6. `solid_tetra_3d`

These are good seed families because they already have:

- sample-backed orchestrated smoke
- formal solver baselines
- a clear result summary shape

## Relationship to workflows

This SDK is only half the story.

The operator contract defines how one capability behaves.
The workflow graph defines how multiple capabilities compose.

Use:

- [workflow-graph.md](workflow-graph.md)

when the question becomes:

- how outputs connect to downstream inputs
- how caching and intermediate artifacts work
- how graph execution should fail, resume, and report state
