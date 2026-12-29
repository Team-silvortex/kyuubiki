# Module Architecture

This document is the high-level module map for the `daji 3.x` line.
It explains how the current Kyuubiki system is split into product shells,
control-plane services, runtime engines, SDKs, contracts, and verification
gates.

Use this as the first architecture map when deciding where a new capability
belongs.

The strict, machine-readable source of truth is
`config/architecture/module-topology.json`. This document explains that
topology; the topology file drives benchmark and security-test grouping.
The companion coverage matrix is
`config/architecture/module-function-coverage-matrix.json`; it checks whether
each module is covered across the main function paradigms.
The coverage tensor is
`config/architecture/module-function-coverage-tensor.json`; it combines the
module topology, function matrix, benchmark lanes, and security lanes into a
three-axis gap map.
The extension standard is
`config/architecture/module-extension-standard.json`; it defines the repeatable
process for adding new modules, paradigms, service surfaces, evidence lanes, or
contract families.

## Architecture Principle

Kyuubiki should not grow as one large application.

It should grow as a set of cooperating modules connected by stable contracts:

- product shells own user interaction
- control-plane services own orchestration and persistence
- runtime engines own execution
- Headless SDKs own UI-free control and research automation
- the Rust-only Operator SDK owns executable operator extension contracts
- schemas and manifests own shared meaning
- checks and tests own drift prevention

The most important rule is that GUI surfaces are clients of runtime
capabilities, not the runtime itself.

## Strict Module Topology

The topology contract is intentionally stricter than prose architecture notes.
Every top-level module must declare:

- `id`: stable module identifier used by reports and gates
- `layer`: one of `product_shell`, `control_plane`, `runtime_data_plane`,
  `sdk`, `contract`, or `verification`
- `owned_paths`: repository-relative paths owned by the module
- `depends_on`: module IDs that must stay contractually upstream
- `benchmark_lanes`: performance lanes that should include this module
- `security_lanes`: security lanes that should include this module
- `risk_tags`: short labels for targeted review and future dashboards

Control-plane modules may also declare `service_surfaces`. A service surface is
not a new top-level module and does not own repository paths. It names an
operational face inside an existing module so self-host, benchmark, and security
work can target it without splitting ownership incorrectly.

The same topology file also carries `lane_test_plan`. That plan maps each
benchmark and security lane to suggested commands with a scope:

- `local`: safe local gate
- `integration`: cross-process or service-level test
- `benchmark`: performance comparison or profile run
- `remote`: lab/self-hosted runner path
- `release`: broad release-style gate

The native `./scripts/kyuubiki check-module-topology` checker enforces:

- the topology schema version
- all owned paths exist and are repository-relative
- owned paths are not duplicated between modules
- every dependency points at a declared module
- the dependency graph is acyclic
- all benchmark and security lanes are declared centrally
- every lane has at least one suggested test command
- all required architecture layers are represented

This gives us a stable topology spine for later automation. A benchmark runner
can select modules and commands by `benchmark_lanes`; a security audit can
select modules and commands by `security_lanes`; a release report can show
risk coverage by `risk_tags`.

Run `make build-module-topology-report` to write the consumed view to
`tmp/module-topology/`. The generated report includes:

- `index.json`: machine-readable module, benchmark-lane, and security-lane
  index
- `README.md`: human-readable lane tables for review
- `index.html`: lightweight browser view for release/nightly artifacts

## Module Function Matrix

The module topology answers "what owns what". The module function matrix
answers "which module participates in which functional paradigm". This is the
coverage view for avoiding silent gaps across:

- product surfaces
- programmable GUI control
- runtime APIs
- solver execution
- workflow composition
- validation
- benchmark
- security
- persistence/provenance
- deployment/update
- Rust Worker SDK authoring and admission
- headless SDK access

Run `make check-module-function-matrix` to validate the matrix and write
`tmp/module-function-matrix-report.json` plus a Markdown table. Required
module/paradigm cells cannot be missing, and all rows must match declared
module topology IDs.

## Module Function Coverage Tensor

The matrix is two-dimensional. The coverage tensor adds a third dimension:
evidence depth.

Its axes are:

- `module`: the module ID from `config/architecture/module-topology.json`
- `function_paradigm`: the paradigm from
  `config/architecture/module-function-coverage-matrix.json`
- `evidence_depth`: required state, matrix status, benchmark evidence,
  security evidence, maturity dimensions, calibrated evidence grade, release
  criticality, target, and derived gap level

Run `make check-module-function-coverage-tensor` to generate
`tmp/module-function-coverage-tensor.json`, the companion Markdown report
and `tmp/module-function-coverage-tensor.html`. Open the offline HTML file
and select any required coordinate. Its panel lists the actual grade, target,
named scenarios and evidence claims. `G` means a grade gap, `S` a scenario
gap and `G+S` both. A dot means not required; it does not count as success.

The tensor is the review map for "where have we not really done it yet". It
does not replace detailed tests. It points each weak coordinate at the relevant
benchmark and security lanes so the next task can pick a concrete module,
function paradigm, and evidence path.

`covered` is not enough by itself. Required cells that have neither runnable
test commands nor contract evidence are reported as `weak_evidence`, so a
module cannot look healthy only because the two-dimensional matrix says it is
covered.

The active profile is `daji-3-10-automation` (tensor v5, daji 3.10.6).
The [version ledger](current-line.md#version-and-evidence-ledger) separates
source and retained installations. A registered command is a test plan, not
evidence of execution. The coordinate grade is the
minimum proven strength across its required dimensions, not its best single
claim. `best_available_grade` preserves that stronger retained claim without
broadcasting it to other dimensions. P0/P1/P2 criticality and external release
decisions remain separate from structural `ok`.

This is a review of the current source and retained proof, not a new installed
qualification run or packaged application update. Historical claims keep their
original versions and limitations. The profile stays advisory until an explicit
gate-mode decision changes it to `enforced`; only then does an unready profile
fail the command rather than produce a hardening queue.

`qualification_requirements` add explicit module/paradigm/dimension/scenario
obligations. Each records a platform/backend/language scope, target, acceptance
condition, repository-relative rationale (`basis`), and named claim bindings.
Empty `claims` deliberately means open. Other high-grade claims cannot close
that scenario. For an optional `retained_receipt`, include the file in both the
claim and the scenario basis. Pin its SHA-256 over UTF-8 with LF line endings.
The checker matches the receipt identity, scope and grade to the binding.
It cannot establish authorship, freshness or the truth of a trial. Preserve
the reviewed record; a changed scope needs new evidence.

The [December 27 recalibration](../reports/tensor-recalibration-20261227.md)
distinguishes programmed GUI control from product navigation and Headless API
execution. The `gui_automation` owners are Hub (grant and route), shared desktop
(visit and receipt), Installer (inspection) and Workbench (editor effects and
readback). A provider is not a control plane. Each owner needs execution,
contract, UX closure, security and recovery evidence. Desktop model credentials
remain a separately scoped Hub security obligation.

The [December 28 review](../reports/tensor-recalibration-20261228.md)
distinguishes **starting a job from a draft** (Rust SDK), **continuing the
same graph** (Workbench and Rust) and **recovering a committed boundary**
(Orchestra). These use existing coordinates. No host owns a new scheduler.
Treat the installed round trip as a separate requirement: local source runs
do not qualify installed recovery, Lese control or other SDK languages.
See [the ownership table](app-runtime-boundaries.md#what-survives-changing-hosts).

The [December 29 review](../reports/tensor-recalibration-20261229.md)
separates **viewing progress**, **taking control** and **handing back a
changed goal**. A file receipt identifies a write, not the user's latest
selection. A new selection can retire a view's right to apply a reply without
cancelling the write. The installed handback needs evidence of both revisions,
the work actually reused and the remaining decisions. It cannot reuse the
takeover receipt as proof.

In the generated JSON, `evidence_grade_calibration.by_module` and
`by_paradigm` count required coordinates and their named scenarios.
`by_dimension` counts each required grade once per coordinate, separately
from the named scenarios for that dimension. Inspect `below_target_dimensions`
for weak grades; an existing dimension can be below target even when none
are missing. The grade-only, scope-only and combined counts partition the
coordinate gaps. Never add an open scenario to its already-open coordinate.
Structural summaries include optional cells; compare targets using required
cells only. The scenario registry is not exhaustive.

See the [book's current calibration](book-ch03-architecture-boundaries.html#tensor-calibration)
and [hardening queue](weakness-roadmap.md#current-tensor-status) for the dated
baseline and its limits.

The [October 16 review](../reports/tensor-recalibration-20261016.md) records the
unchanged release weighting and separate recovery-mainline priorities. Native
Agent LAN authorization, matching installed direct-recovery and real Mesh fault
and load tests remain necessary; process kill is not power loss. The following
solver follow-ups preserve their original October counts as historical records.

The later [public request-reassembly follow-up](../reports/modal-request-reassembly-reliability-20261004.md)
adds one verified claim, for 225 retained claims. Solver alone owns bounded
horizontal single-mode geometric ordering and restoration to original request
indices; Engine, Agent and SDK contracts remain unchanged. Independent readback
and local Headless bridge checks do not close the qualified general reassembly,
recovery, complete-budget or actual study-journey requirements. Target counts
remain 58/77 coordinates and 10/32 scenarios.

The subsequent test-only banded inverse initializer recovers all six retained
heterogeneous candidate fixtures with independently checked two-stage output.
It adds a validation/recovery claim (226 total), not a production execution
binding. Actual public Solver rejection and cumulative-budget obligations
remain open. See [the bounded candidate record](../reports/modal-banded-inverse-candidate-reliability-20261004.md).

The [fresh candidate cost follow-up](../reports/modal-banded-inverse-pipeline-cost-20261004.md)
keeps this ownership boundary: borrowed final-only initialization and measured
two-stage cost remain Solver test research, not new Engine/Agent recovery policy.
Scoped factor/check/storage accounting cannot close whole-production budgets.
The [separate two-policy comparison](../reports/modal-banded-ranked-policy-cost-20261004.md)
lowers candidate fit/check caps without selecting on fixture identity or moving
strategy ownership into Engine/Agent. Per-case regressions remain visible.
The [checked-order handoff](../reports/modal-banded-checked-order-handoff-20261004.md)
passes only a proposal strategy tag between test stages. Physical mass-aware
ordering/factorization and certification remain independent Solver work;
Engine/Agent do not acquire a numerical strategy or retry policy.

The [fresh request/material controls](../reports/modal-banded-handoff-request-reassembly-20261004.md)
keep reconstruction and original-numbering restoration in a private Solver test
harness. Twenty-four numbering layouts pass; two of eighteen material changes
reject all three independently rebuilt physical routes. Neither Engine/Agent
fallback behavior nor production reassembly/admission is changed or qualified.

The [cold inward-chart follow-up](../reports/modal-material-inward-chart-reliability-20261004.md)
removes neither architectural boundary: a test-only Solver policy selects a
one-step inward anchor before one physical fit. Its 52 original-numbered
readbacks cover 24 parameter inputs, including the two old failures, with
strict gates and final fault/cancellation replay. Original-chart failures and
baseline margin regression remain visible; Engine/Agent policy is unchanged.

The [separate recipe/mesh holdouts](../reports/modal-material-holdout-reliability-20261004.md)
add a bounded private 1..=128-member reconstruction entry without widening the
old fixture entry or production topology. Both cold chart policies pass 31 of
36 inputs; failed internal/physical stages, actual QR starts and late publication
cancellation remain distinct. No default strategy or Engine/Agent retry is added.

The [cold Givens research factor](../reports/modal-wide-givens-range-reliability-20261004.md)
shares only preflight and bounded backsolve with the retained Householder factor.
It never retries after a factor fault or drops retained tiny fill-in. Its
normalized-only controls are not physical publication or a full pipeline budget;
Engine/Agent policy and all production qualification gaps remain unchanged.

The [internal cold-chart comparison](../reports/modal-internal-chart-construction-reliability-20261004.md)
reuses strict chart preparation while keeping normalized-direction and physical
unit-shape contracts separate. A local recovery and a new regression leave
per-policy success counts unchanged. Two internal fits/thirteen checks and
final-internal/publication cancellation stay test-only; no production selector
or Engine/Agent fallback is installed.

The [banded-grid construction comparison](../reports/modal-banded-grid-construction-reliability-20261004.md)
adds a test-only three-choice dynamic program for bandwidth-three matrices.
Its computed objective is not a certificate or interval proof. Separate cold
one/four-pass policies retain bounded payload/work, frozen anchors, final
receipt loss and cancellation/replay. Neither recovers the old six baselines
or the three difficult 128-member cases; no Engine/Agent policy is changed.

The [rounded-beam comparison](../reports/modal-amplitude-rounded-beam-reliability-20261004.md)
adds test-only bounded multi-candidate QR backsolve, not another engine strategy.
Widths 1..64 have separate proposal budgets and at most width plus two actual
receipts. The 42-input comparison retains ten fixed-order gains and one loss;
the hard inputs still have no physical publications. Shared publication checks,
fresh numbering and final fault/cancellation controls prevent internal-only
acceptance from being counted as production recovery.

The [physical-first joint follow-up](../reports/modal-physical-first-joint-reliability-20261005.md)
reuses the bounded rounded proposal visitor and shared test-only publication
tail. Each paired receipt independently checks physical and reconstructed
internal products; late cancellation cannot admit half a pair or publish a
partial result. Reconstruction at the frozen initializer anchor is a stronger
experimental condition, not an old contract requirement. Its one/two accepted
routes versus 37 old acceptances do not justify a default or scope promotion.

The [coupled two-stage follow-up](../reports/modal-coupled-shape-selection-reliability-20261005.md)
retains the original direction-to-physical contract without the extra
re-encoding gate. A mapped physical hint ranks internally eligible proposals;
one separate physical beam still requires actual residual, strict final norm
and independent original-numbered JSON readback. Old/GridNorm/Reverse accept
37/36/28 of 42 inputs, with one gain and two losses under GridNorm. Proposal
budgets and real last-pair/unit-validation/publication cancellation replay
remain research evidence, not Engine/Agent strategies or production admission.

The [legacy-first hybrid follow-up](../reports/modal-legacy-first-hybrid-reliability-20261005.md)
preserves the old internal policy and every one of 37 old successful serialized
outputs, roots, seeds, fits and receipt counts. One residual-only beam continuation
on the same physical factor gains a tiny unequal-length input without old-success
loss, for 38 of 42 accepted. Four internal failures stay open. Faults, cancellation,
stale greedy final eligibility and unit-norm loss cannot trigger continuation.
Its one-fit/twenty-five-receipt physical cap and real original-numbered recovery
controls remain test-only, not production budgets or Engine/Agent strategies.

The [breadth and iteration follow-up](../reports/modal-breadth-iteration-reliability-20261005.md)
preserves all 38 prior successful outputs and counts, then gains the ThreeLayers
100-member tiny physical readback with one cold Reverse width-64 pass after
numerical exhaustion. The extended internal stage is capped at three fits/79
receipts; the physical stage remains one fit/25 receipts. Thirty-nine of 42
inputs pass and three internal failures remain. The 72 isolated comparisons
distinguish internal improvement from physical publication. Faults, frozen
radius, signed/renumbered shapes and late-cancel/fresh-replay controls remain
private research, not production Solver or Engine/Agent qualification.

The [bounded lattice follow-up](../reports/modal-bounded-lattice-reliability-20261005.md)
records 24 adjacent-pair and twelve triangular routes under exact integer
basis transformations, frozen radius and final actual operator receipts.
Whole safe bases may stop at explicit construction limits; faults cannot be
converted into budget stops. Two alternate readbacks on an already recovered
input leave distinct coverage at 39 of 42 and three internal failures open.
This separate larger proposal budget does not change runtime strategy ownership.

Validation contract evidence includes both readiness reports and release
review gates. Operator qualification records, retained review decisions, and
their native checkers are part of the validation tensor so a candidate
cannot appear mature only because release evidence exists. The default
`make check-operator-reliability` lane also depends on release-record checks,
so approved promotion summaries are verified by the aggregate operator
reliability gate instead of living only behind a specialist command.

The tensor does not broadcast one paradigm-level contract to every module.
Every contract evidence entry declares the modules it actually covers. The
report then evaluates required evidence dimensions for the exact
`module/paradigm` coordinate. Built-in dimensions include execution,
benchmark, security, contract, numerical validation, recovery, SDK parity, and
ABI compatibility, and product UX closure.

The historical moxi 2.15 recalibration expanded the tensor from 12 modules and 10 paradigms
to 13 modules and 11 paradigms. `sdk-operator / sdk_operator` is the Rust-only
Worker/Operator extension path; `sdk-headless / sdk_headless` remains the
Rust/Python/Elixir control-client path. An installed Headless journey therefore
cannot promote an external operator package, and a local dynamic-library smoke
cannot promote a Headless SDK.

Evidence strength uses one ordered ladder:

- `unassessed`: no machine-readable evidence is attached
- `declared`: the matrix or contract declares the capability
- `exercised`: a retained, explicitly proven claim records execution of the path
- `verified`: assertions, invariants, boundaries, or references verify it
- `qualified`: repeatable scale, convergence, fault, cross-language, or
  cross-platform evidence qualifies it
- `operational`: retained installed, packaged, multi-host, or recovery evidence
  proves a real operating journey

Mapped benchmark and security lanes do not raise a coordinate's grade or
satisfy execution, benchmark or security dimensions. Promotion from `declared`
requires a module/paradigm/dimension-scoped `proven` claim with an explicit
`grade`. Partial and open claims remain visible but do not promote the grade.

Specialized evidence claims use one of three states:

- `proven`
  The claim satisfies its declared evidence dimensions.
- `partial`
  Evidence exists, but it does not satisfy the maturity requirement yet.
- `open`
  The required work is explicitly tracked and remains unsatisfied.

The generated tensor report assigns a maturity label to every required covered
coordinate:

- `strong`
  Every required dimension is represented by a proven claim or, for contract,
  scoped static evidence. This presence label does not imply sufficient grade
  or satisfied qualification scopes.
- `medium`
  Exactly one required evidence dimension remains unsatisfied.
- `thin`
  Two or more required dimensions remain unsatisfied.

This distinction matters because a `0` structural gap count only means no
required coordinate is missing. It does not mean the coordinate is mature
enough for a stronger public claim. `maturity_gap_count` tracks missing kinds
of proof; `evidence_grade_gap_count` counts below-target, not-ready, or
scope-incomplete coordinates, including those with zero dimension `gap_steps`.
`evidence_grade_calibration.gaps` contains the full queue, while
`weakest_points` is a priority-weighted review window. Neither changes the
structural exit status while `gate_mode` is `advisory`.

Two percentages must be read together:

- `target_met_percent` counts required coordinates that completely reached
  their configured grade target, are `covered`, and meet every scoped obligation.
- `proof_completion_percent` sums achieved evidence points toward each
  coordinate target, capped at that target. This measures dimension-grade
  progress only; inspect `scope_requirement_gap_count` separately.

Neither percentage is code/test coverage, a count of supported physics, or a
reliability probability. Recalculation reads retained claims; it does not rerun
the tests they describe. Release thresholds use exact coordinate counts, not
rounded display percentages. The priority score combines capability status,
dimension-grade gaps, open scope count and configured paradigm weight; the
release queue applies P0/P1/P2 ordering above that advisory score.

`release_readiness` adds P0/P1/P2 summaries, a P0 blocking queue, external
gate outcomes, and a derived release claim. A zero structural gap count can
therefore coexist honestly with a blocked `daji` release.

For contract-heavy paradigms, the tensor also carries `contract_evidence`.
The `runtime_api` coordinate includes the contracts runtime API surface schema,
the central self-host service-surface binding, and the readiness-report service
surface anchors. This makes `central-web-service` visible in the project tensor
status instead of only in central-server docs.

The tensor also imports `runtime_api_client_contract` from the shared runtime
API surface. Every module named by a contract family's `client_surfaces` must
have a covered, required `runtime_api` coordinate. Hub, Workbench, and Installer
therefore cannot pass as product-only shells while their native calls remain
optional or unevidenced. Native Installer exports are retained in a separate
runtime API evidence shard so the shell/client boundary and the Rust service
boundary are both reviewed.

Large evidence bundles may live in repository-relative files listed by
`evidence_includes`. `core-contracts.json` carries the shared contract
evidence, coordinate requirements, and maturity claims that used to live in the
main tensor. The Workbench Pwdt frontend-control-plane bundle proves that the
wasm Python DSL, recipe registry, browser bridge, and GUI parity tests are part
of `workbench-shell` coverage. This keeps Pwdt visible in the tensor as
product-owned programmable UI control rather than misclassifying it as the
separate headless SDK family.

Installed desktop startup evidence is also tensor-scoped. The macOS retained
report proves native-to-WebView readiness for Hub, Installer, and Workbench
without storing host absolute paths. This closes only the macOS installed
subpackage coordinate; Linux and Windows packaged journeys remain separate
release work rather than inheriting macOS evidence.

The tensor treats the following coordinates as contract-backed paths only
for the modules explicitly listed by each evidence bundle:

- `gui_automation`
  Session, window, epoch and observed effect at the four desktop owners.
  The optional `verification-evidence` cell indexes the test harnesses in
  [the verification surface](../config/architecture/verification-evidence-surface.json).
  It is not a fifth host or a fifth release requirement.
- `benchmark`
  Benchmark profile coverage, profile index generation, and retained-run
  hygiene checks.
- `solver_execution`
  Operator TaskIR schema, digest, mirror constraints, execution program, and
  runtime hints.
- `workflow_composition`
  Workflow graph and workflow dataset contracts shared by frontend and
  headless SDKs.
- `sdk_headless`
  Headless service-action contracts plus Rust, Python, and Elixir workflow
  contract bindings.
- `sdk_operator`
  Rust authoring, package manifest/readiness, host admission, dynamic ABI, and
  operator dispatch contracts. Its operational target requires an installed
  external package journey rather than source-tree smoke alone.
- `persistence_provenance`
  Central-store provenance, release snapshots, installer disk hygiene, and
  bounded workbench storage retention.

Run `make check-contracts-runtime-api-surface` when shared contracts gain or
move runtime API sources. It validates
`config/architecture/contracts-runtime-api-surface.json`, including the
frontend, protocol, orchestra, and central-store contract families that other
modules consume. The central-store family includes the central database table
contract plus read-only database policy/status endpoints, so deployment checks
can tell whether a build carries the expected persistence surface before any
write-side publishing is enabled. Run `make check-central-store-contract` when
changing the future center-server catalog, login/session policy, language-pack
distribution, database policy/status, or matching frontend client surface.

## Extension Standard

Use [architecture-extension-standard.md](architecture-extension-standard.md)
before adding new architecture surface area. The standard is intentionally
machine-readable through
`config/architecture/module-extension-standard.json` and guarded by
`make check-module-extension-standard`.

The flow keeps future growth boring in the good way:

- add ownership to topology
- add participation to the matrix
- prove depth through the tensor
- attach runnable gates or contract evidence
- document non-ownership boundaries

## Product Shells

### Hub

Owned paths:

- `apps/hub-gui`
- `assets/brand`

Responsibilities:

- desktop entrypoint
- workload overview
- runtime posture and health visibility
- docs shelf and operator shell
- navigation into Workbench and Installer
- local study preview, approval, model choice and budget accounting

[Harness](hub-architecture.md) connects a request to tools the editor and
Agent pool actually support. An approved model can propose a trial, but its
proposal is neither a solver call nor a receipt. Follow the
[desktop study path](book-ch03-architecture-boundaries.html#study-ownership)
to locate the check on either side of each handoff.

Hub should not own workflow semantics, solver execution, or deployment
internals. It is the operator's system shell.

### Desktop Shared UI

Owned paths:

- `apps/desktop-shared`

Responsibilities:

- source-of-truth CSS, typed bridge helpers, and shared runtime-status UI
- deterministic mirrors for Hub, Workbench, and Installer local WebView assets
- shared language-pack and brand mirror validation
- stable cross-shell automation anchors
- shared descriptions of Lese visits, tools and checked proposals

This module does not own a Tauri application or a backend API. Each desktop
application remains independently packaged and owns its local `ui/` mirror;
the shared module owns the source and the synchronization contract only.

### Workbench

Owned paths:

- `apps/frontend`
- `apps/workbench-gui`

Responsibilities:

- project workflow UX
- operator graph authoring
- study setup
- result inspection
- browser automation and stable UI surfaces
- project-bound scripts, input versions, job matching and result readback
- WebView/mobile-compatible frontend behavior

Workbench should not own runtime installation, agent topology, or solver
execution implementation. It talks to backend services through thin contracts.

### Installer

Owned paths:

- `apps/installer-gui`
- `deploy`
- release and package layout files under `releases` and `dist`

Responsibilities:

- install, repair, update, and cleanup
- component integrity checks
- remote deployment and host bootstrap
- path policy and storage visibility
- certificate and runtime lifecycle surfaces

Installer is the deployment plane. It should not become a modeling or workflow
authoring surface.

## Control Plane

Owned paths:

- `apps/web`

Responsibilities:

- Phoenix/Plug APIs
- orchestration and job lifecycle
- workflow catalog and graph execution
- persistence and result storage
- central-server website/API service surface for self-hosted stores, login
  policy, language packs, and signed download distribution
- operator TaskIR preparation and execution envelopes
- material workflow transforms that run inside the control plane

The control plane is a workload managed by the product shell. It is not the
whole platform. Headless SDKs and agents must be able to interoperate through
protocols without importing frontend code.

The self-hosted website service is part of this control-plane workload. It is
not Hub, not a separate product shell, and not a standalone module. It exists
so a lab or research group can host the same central store, account/session
policy, language-pack delivery, and release distribution contracts on their own
infrastructure.

## Runtime Data Plane

Owned paths:

- `workers/rust/crates/cli`
- `workers/rust/crates/engine`
- `workers/rust/crates/solver`
- `workers/rust/crates/protocol`
- `workers/rust/crates/installer`

Responsibilities:

- Rust agent process and solver RPC transport
- FEM solver kernels
- workflow execution helpers
- operator TaskIR digest and execution summaries
- capability-admitted agent-native builtins and Engine solver dispatch
- installer-native runtime checks and package preflight

The runtime data plane should execute protocol payloads. It should not know
Workbench component layout, Hub navigation, or Installer screen structure.

## SDK Layer

Owned paths:

- `sdks/rust`
- `sdks/python`
- `sdks/elixir`
- `workers/rust/crates/headless-sdk`
- `workers/rust/crates/project-automation`
- `workers/rust/crates/operator-sdk`
- `workers/rust/templates`

Responsibilities:

- protocol-first access to Kyuubiki capabilities
- headless task preparation and execution
- automation clients for AI and batch workflows
- native compilation of project-stored automation presets into headless plans
- language-specific convenience wrappers
- Rust-only operator descriptors, registries, package readiness, and host ABI
- copyable external-local operator templates

Headless SDKs are clients of stable contracts and must not become alternate
engines or duplicate GUI-only assumptions. The Operator SDK is a separate
Rust-only extension surface consumed by Engine and Installer; it must not be
reported as Headless SDK parity.

[Native study control](book-ch06-sdk-surfaces.html#choose-control) must work
without a desktop or VM. A Rust callback can drive a direct Agent loop or a
control-plane study. The [optional Lese adapter](../sdks/rust/adapters/lese/)
uses an existing study handle, not a second queue. Changing controllers does
not renew the solve budget or authorize resubmission.

## Contract Layer

Owned paths:

- `schemas`
- `docs/*contract*.md`
- `docs/*manifest.json`
- `config/operator-reliability*.json`
- `config/operator-qualification*.json`
- `language-packs`
- `workers/rust/crates/project-bundle`
- `workers/rust/crates/kcore`
- `apps/web/lib/kyuubiki_web/central_store.ex`
- `apps/web/lib/kyuubiki_web/central_store_router.ex`

Responsibilities:

- JSON schemas and examples
- workflow dataset semantics
- operator TaskIR and execution program contracts
- material score contract and manifest
- UI automation contract
- language-pack contract
- native `.kyuubiki` container creation, validation, and lossless archive
  transformation shared by Hub and command tools
- native `.kcore` export, inspection, content verification, and safe extraction
  for frozen simulation and research exchange artifacts
- central-store catalog, session-policy, database-policy, and database-status contract
- central-server JSON schemas
- central readiness report schema and retained evidence check
- operator reliability and qualification evidence

Contract files are the shared language between product shells, control plane,
runtime agents, SDKs, tests, and future model-ingestion tools.

## Verification Layer

Owned paths:

- `make`
- `scripts`
- `tests`
- `apps/*/test`
- `workers/rust/**/tests`
- `evidence`
- `benchmarks`

Responsibilities:

- architecture gates
- line-count and project organization audit
- dependency audit
- version-line audit
- operator reliability checks
- material score contract validation
- UI automation contract checks
- central readiness report generation and retained report validation
- ExUnit and Rust regression suites
- benchmark and qualification evidence capture

The verification layer is part of the architecture. If a contract matters, it
should have a gate in `make architecture-check` or a narrower target that can
be composed into it.

## Benchmark And Security Lanes

The current benchmark lanes are:

- `ui_startup`: WebView, layout, workflow UI, and desktop shell startup/render
  cost
- `workflow_catalog`: workflow catalog search, topology, package, and graph
  authoring cost
- `control_plane`: Phoenix API, orchestration, persistence, and workflow
  catalog service cost
- `runtime_solver`: Rust engine, protocol, solver kernels, TaskIR, and agent
  execution cost
- `mesh`: direct mesh, distributed agent, heartbeat, routing, and large-node
  fanout cost
- `sdk_headless`: Rust/Python/Elixir headless SDK examples, batch workflows,
  and research automation
- `installer_release`: install, update, repair, remote deployment, and disk
  hygiene cost

The current security lanes are:

- `ui_boundary`: GUI/runtime decoupling, automation selectors, local storage,
  and WebView trust
- `api_auth`: control-plane, direct-mesh, token, cluster identity, replay, and
  export authorization
- `runtime_sandbox`: TaskIR, workflow JSON budgets, operator package admission,
  and solver execution guards
- `supply_chain`: dependency audit, update catalog, package integrity, and
  release provenance
- `credential_storage`: credential vault, in-memory secrets, mobile-compatible
  boundaries, and SSH material
- `remote_deploy`: remote installer, SSH deployment, host trust, cleanup, and
  residual policy
- `data_contract`: schemas, workflow datasets, result contracts, language
  packs, and import/export validation

When a new benchmark or security gate is added, it should either map to one of
these lanes or add a lane to `config/architecture/module-topology.json` with a
clear reason.

## Data And Control Flow

The normal orchestrated path is:

1. Hub launches or observes a workload.
2. Workbench authors a study, workflow, or operator graph.
3. Workbench calls a backend service contract.
4. The control plane prepares workflow nodes or operator TaskIR.
5. TaskIR carries an execution program and digest.
6. Rust agents verify, preflight, fetch packages, or execute agent-native
   builtins. Solver TaskIR additionally passes the protocol capability allowlist
   before the Agent dispatches it into the Rust Engine.
7. Results return as contract-shaped summaries and dataset values.
8. Workbench, SDKs, reports, or experiment planners consume the same result
   contract.

Direct-mesh and headless paths skip parts of the GUI/control-plane chain, but
they should not skip protocol identity, digest checks, or result contracts.

## Operator And Workflow Modules

Operator modules should separate:

- catalog metadata
- runtime execution
- TaskIR lowering
- result contract
- tests
- docs and manifests

For example, material candidate scoring now has:

- Elixir runtime implementation
- Rust agent-native implementation
- Elixir tests
- Rust TaskIR tests
- Markdown contract
- machine-readable contract manifest
- architecture-check validator

That pattern should be reused for other operators that become workflow-critical.

## Where New Work Goes

When adding a capability:

- UI interaction goes to Workbench, Hub, or Installer according to product role.
  Keep Lese bindings with the host that checks the action. Share the protocol
  across shells, not their editable state. A workflow graph and TaskIR belong
  to the calculation, not to the choice of GUI automation language.
- Control-plane scheduling, persistence, or workflow catalog work goes to
  `apps/web`.
- Agent execution, solver kernels, package preflight, or runtime protocol work
  goes to `workers/rust`.
- Headless access goes to `sdks/*` or `workers/rust/crates/headless-sdk`.
- The official native headless command surface goes through
  `workers/rust/crates/cli/src/bin/kyuubiki-headless.rs`; frontend scripts may
  test UI parity but must not become the production control implementation.
- Shared JSON contracts go to `schemas`.
- Shared native project-container behavior goes to
  `workers/rust/crates/project-bundle`.
- Frozen cross-system computation exchange behavior goes to
  `workers/rust/crates/kcore`; `.kyuubiki` project state must not leak into the
  `.kcore` manifest.
- Project-stored automation lookup, standalone macro validation, rendering,
  risk planning, and execution adaptation goes to
  `workers/rust/crates/project-automation`.
- Product and architecture source-of-truth prose goes to `docs`.
- Release or validation gates go to `make`, `scripts`, `config`, and tests.

If a change needs to touch several layers, start with the contract and test
evidence before widening the UI.

## Current Architecture Risks

The main risks to keep watching are:

- duplicated runtime semantics between Elixir and Rust
- frontend services growing hidden runtime assumptions
- operator output contracts existing only in tests
- Make targets growing back into the root `Makefile`
- long files crossing the source or documentation line-count boundary
- generated artifacts or local machine paths leaking into source control
- headless SDKs lagging behind GUI-only capabilities

The current guards are:

- `make architecture-check`
- `make audit-project-organization`
- `make check-make-modules`
- `make check-module-topology`
- `make check-module-function-matrix`
- `make build-module-topology-report`
- `make check-material-score-contract`
- `make check-materialization-plan-contract`
- `make check-operator-reliability`
- `make check-ui-automation-contract`
- `make audit-dependencies`

## Related Documents

- [system-overview.md](system-overview.md)
- [app-runtime-boundaries.md](app-runtime-boundaries.md)
- [agent-orchestrator-boundary.md](agent-orchestrator-boundary.md)
- [project-architecture-organization.md](project-architecture-organization.md)
- [repository-structure.md](repository-structure.md)
- [workflow-dataset.md](workflow-dataset.md)
- [material-score-contract.md](material-score-contract.md)
- [minimal-industrial-closure.md](minimal-industrial-closure.md)
