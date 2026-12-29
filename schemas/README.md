# Shared Schemas

These schemas capture the first cross-process contracts described in the root
README.

- `version-line-policy.schema.json` defines the global 21-minor, 10-patch
  cadence and the active-to-next codename transition contract
- `job.schema.json` is for durable job state
- `study-session.schema.json` describes a portable receipt for one asynchronous
  composite workflow. Its `#/$defs/start` and `#/$defs/advance` are the two
  write bodies. Workbench and the Rust SDK also check the cross-field
  invariants against `sdks/rust/fixtures/study-session.paused.json`. Only the
  connected Orchestra can resume the private checkpoint.
- `progress-event.schema.json` is for streamed runtime updates. Only Orchestra
  can publish a `paused` job together with its study checkpoint; a worker
  progress event cannot enter or leave that state.
- `headless-execution-summary.schema.json` defines the run-level projection
  that folds submit, wait, and result-fetch observations into one latest
  timeline per job without copying full solver payloads
- `headless-failure-receipt.schema.json` defines stable Headless failure codes,
  stages, retry posture, and recovery guidance shared by all language SDKs
- `headless-parameter-patch.schema.json` defines atomic, baseline-guarded
  replacements below execution-step payloads for real multi-round research
- `headless-parameter-patch-receipt.schema.json` records the canonical before
  and after batch fingerprints for an applied parameter round
- `examples.headless-parameter-patch.json` is the direct thermal-frame fixture
  used to prove CLI and Rust SDK patch semantics remain aligned
- `headless-research-round-spec.schema.json` defines explicit round identity,
  ordered iteration, primary metrics, units, objectives, and result pointers
- `headless-research-round-evidence.schema.json` binds a complete service run
  to its effective batch, patch lineage, previous qualified round, and numeric
  domain observations
- `examples.headless-research-round-spec.json` shows a thermal-frame round that
  reads stress, displacement, and temperature directly from solver results
- `model.schema.json` is for versioned browser model import/export payloads
- `material-library.schema.json` is for reusable material library import/export payloads
- `material-card.schema.json` is for first-class material cards with
  provenance, confidence, unit-system, parameter, and applicability metadata
- `examples.material-card.json` is the golden material-card fixture used by
  `make check-material-card-contract` to keep material provenance, units,
  confidence, and parameter shape aligned with workflow preflight
- `project.schema.json` is for portable `.kyuubiki.json` project bundles and
  standardized `.kyuubiki` archive manifests, including asset catalogs and meta
  sidecars plus guid reference graphs
- `kcore-manifest.schema.json` defines the path-independent frozen `.kcore`
  exchange manifest for workflow, TaskIR, model, result, evidence, and preview
  artifacts with content-addressed payloads and a canonical core digest
- `kcore-export.schema.json` defines the build-time source mapping consumed by
  the native streaming exporter; source paths are discarded from the result
- `kcore-headless-research-profile.schema.json` specializes that export
  contract for a self-contained, semantically verified Headless research-round
  series with explicit batch, run, evidence, and parameter-patch roles
- `kcore-headless-research-series.schema.json` is the compact native packaging
  input that lists ordered round files while Rust supplies every fixed KCore
  role, schema reference, contract binding, and latest-round entrypoint
- `examples.kcore-headless-research-series.json` demonstrates a baseline round
  followed by one guarded parameter change
- `examples.kcore-export.json` binds the existing workflow graph, workflow
  dataset, and TaskIR examples into one exchange-format conformance fixture
- `agent-manifest.schema.json` is for local/distributed solver node manifests
- `language-pack.schema.json` is for Workbench-local and future remotely
  downloadable UI language packs
- `model-collaboration-session.schema.json` defines the cross-language
  objective, workflow identity, action/category allow lists, context budget,
  runtime boundary, and elevated-risk policy used before tools are projected.
- `examples.model-collaboration-session.json` is a narrow service-only thermal
  screening session shared by future Rust, Python, and Elixir adapters.
- `model-workflow-proposal.schema.json` is the provider-neutral, untrusted
  collaboration proposal emitted after OpenAI, Anthropic, Gemini, or canonical
  tool calls are normalized. Its calls must pass Headless SDK policy,
  contract, binding, compatibility, and confirmation planning before execution.
- `examples.model-workflow-proposal.json` is a non-executing collaboration
  fixture that checks service health before proposing a bounded catalog-owned
  material envelope workflow.
- `model-research-bootstrap.schema.json` defines the single machine-ingestion
  route from `llms.txt` through SDK selection, bounded research stages, hard
  rules, stop conditions, and retained-evidence completion requirements.
- `model-research-readiness-report.schema.json` defines the cross-SDK,
  resource-resolver-backed preflight that checks the selected planning surface
  and required project-relative resources without granting execution authority;
  it also advertises the SDK-native helper that binds a passing report to the
  first ordinary Headless plan.
- `examples.model-research-readiness-report.json` is the blocker-free Rust
  fixture shared by preflight conformance tests; its authority is permanently
  `none_preflight_only`.
- `model-plan-approval-request.schema.json` defines the read-only, zero-authority
  review projection of gated steps and the canonical complete-plan digest.
- `model-plan-approval.schema.json` binds caller-issued approval to that digest
  and exact plan steps; model output cannot satisfy this authority boundary.
- `model-research-execution-receipt.schema.json` retains completed or partially
  failed model-driven Headless execution with the same plan digest, without
  upgrading an attempt into a completion claim.
- `model-research-frontier.schema.json` defines the small persistent cross-turn
  state that binds follow-up proposals to a verified real `job_id` instead of
  allowing a model or caller to invent future task identifiers. It preserves
  the submission `origin_plan_digest` while binding each new state to the
  producing receipt through `evidence.plan_digest`. Official SDK digest helpers
  canonicalize only these contract fields, excluding the optional `$schema`
  annotation, so trusted checkpoint comparisons remain cross-language stable.
- `model-research-validation-report.schema.json` defines the verified handoff
  from a `ready_to_validate` frontier and bound result receipt into workflow
  result evidence and, when supplied, a validated screening research bundle.
  Its origin/result digest pair prevents substitution by another authenticated
  receipt for the same workflow and job.
  It permanently marks external validation as required and forbids qualification
  claims from this automated path.
- `examples.model-plan-approval.json` demonstrates the approval shape for the
  first bounded workflow but is never itself execution authority.
- `examples.model-plan-approval-request.json` is the cross-SDK digest parity
  fixture and remains fixed to `none_approval_request_only` authority.
- `examples.model-research-validation-report.json` is the portable workflow-only
  handoff fixture before a material research bundle has been attached.

### Model plan digest canonicalization

The approval request, caller approval, and execution receipt use one identical
`plan_digest`. Encode the complete model Headless plan as UTF-8 canonical JSON:
sort object keys lexicographically at every depth, retain array order, encode
strings/booleans/null as ordinary compact JSON, encode integers in decimal, and
encode finite floats with 15 fixed decimal places before trimming trailing
zeros while retaining one digit after a remaining decimal point. Hash those
bytes with SHA-256 and prefix the lowercase hexadecimal digest with `sha256:`.
The shared approval-request fixture is the parity vector for all SDKs.
- `operator-model-draft.schema.json` defines the non-executable Rust Operator
  SDK authoring draft: descriptor, JSON schemas, handler shape, and bounded
  algorithm outline. Host package admission and dynamic loading remain outside
  this contract.
- `examples.operator-model-draft.json` is a partial-validation thermal result
  extraction draft used by the Rust Operator SDK conformance tests.
- `workflow-graph.schema.json` is for headless-first multi-operator workflow
  definitions, including node/edge wiring, typed ports, and portable workflow
  entry/output layout
- `workflow-recovery.schema.json` defines Orchestra's digest-bound persisted
  execution envelope, retry-safety policy, checkpoint identity, attempt count,
  and generation/session fencing across application restarts
- `workflow-dataset.schema.json` is for ONNX-like cross-operator data
  contracts, including named values, shape semantics, encoding, and stable
  schema references shared across workflow nodes
- `schemas/gui-runtime-capability-manifest.schema.json` is for GUI-to-runtime
  capability manifests that keep Hub, Workbench, Installer, browser WebView,
  and mobile WebView surfaces decoupled from orchestra, agent, mesh, direct
  runtime, and offline-bundle implementations
- `material-envelope-catalog-request.schema.json` is for cross-SDK material
  envelope catalog job requests that keep the built-in workflow graph owned by
  the central workflow catalog
- `material-candidate-materialization-plan.schema.json` is for reviewed
  material candidate specs that have been materialized by an agent or lab
  wrapper and are ready for solver rerun by any headless runner
- `material-study-execution-plan.schema.json` is for non-executing material
  study plans emitted before solver dispatch, including action order, solve
  step counts, candidate IDs, material-card contract metadata, and concrete
  workflow steps shared by CLI, SDK, and remote scheduling layers
- `material-exploration-chain.schema.json` is for repeated material
  exploration runs, including convergence assessment, optimization trace,
  repair planning, compact summaries, and retained per-round exploration
  artifacts
- `material-research-bundle.schema.json` is for the first retained automated
  material research artifact, tying an initial exploration, next-round
  execution plan, rerun, chained rounds, artifact checksums, and reproducible
  commands into one screening-level review bundle. Its summary mirrors the
  material-card references, embedded next-round decision, next iteration,
  runnable step count, and chain stop reason so agents can read the top-level
  state without losing artifact consistency. Its `research_evidence` block is a
  compact cross-check index for ranked candidates, optimization metrics,
  violated quality gates, focus candidates, plan step count, chain trace count,
  and final chain winner. Its `validation_evidence` block records screening
  baseline refs, confidence counts, sensitivity proxy metrics, acceptance
  criteria, uncertainty limits, validation-readiness decision, blocking reasons,
  and external validation requirements.
- `material-research-bundle-index.schema.json` is for the lightweight retained
  bundle index used by CI, release notes, and agents. It lists retained material
  studies, decision counts, winner drift, compact metric/gate evidence, focus
  candidates, chain trace counts, screening validation posture, baseline counts,
  acceptance-criteria counts, candidate confidence counts, and validation
  readiness summaries plus deterministic validation priority and priority
  reasons, including top-level validation priority counts, without embedding
  full solver payloads.
- `examples.material-research-bundle-index.json` is the compact fixture used by
  `make check-material-research-bundle-index-contract`.
- `operator-task-ir.schema.json` is for dual-mode operator task descriptions
  authored by Elixir, Rust-native SDKs, or external SDKs. It now pins runtime
  hints, package-fetch semantics, routing budgets, and SHA-256 integrity field
  shape. Digest rules are in
  [operator-task-ir-digest.md](../docs/operator-task-ir-digest.md).
- `operator-task-admission.schema.json` is the shared fail-closed report emitted
  by Orchestra, Headless SDK, and Agent validation before package resolution or
  engine execution. It retains stable violation codes for authority, execution,
  package identity, fetchability, cache, and routing-policy failures.
- `operator-task-batch.schema.json` is for `quality_execution_batch` payloads
  that group language-neutral Operator TaskIR envelopes for control-plane,
  SDK, orchestra, or agent execution.
- `operator-task-batch-preparation.schema.json` is for non-executing
  `prepare-batch` responses that validate batch manifests and expose per-task
  dispatch summaries plus top-level `error_codes` / `error_code_counts` before
  agent placement or execution.
- `operator-task-batch-execution.schema.json` is for `execute-batch` responses
  that bind batch run metadata, per-case execution results, failed case IDs, and
  top-level `error_codes` / `error_code_counts` for large-run diagnostics.
- `operator-task-batch-checkpoint.schema.json` is for resumable batch-run
  manifests that bind a batch digest to preparation/execution summaries and a
  visible resume policy.
- `operator-task-batch-resume-plan.schema.json` is for agent/control-plane
  recovery plans derived from verified checkpoints, including target and
  blocked case lists for the next action.
- `operator-execution-program.schema.json` is for the language-neutral program
  contract carried inside operator task IR and consumed by agent engines,
  including solver RPC vs generic operator-task ABI consistency rules
- `operator-reliability-manifest.schema.json` is for the machine-readable
  reliability evidence index that lists release metadata, the release minimum
  coverage level gate, and per-domain reliability shards
- `operator-reliability-shard.schema.json` is for each per-domain reliability
  shard that maps physics-coverage solve operators to benchmark templates,
  tests, current trust level, explicit limitations, and the extra evidence
  required before any operator may claim `qualification`
- `operator-qualification-roadmap.schema.json` is for the release-owned
  qualification candidate queue that lists priority groups, evidence gaps,
  required artifacts, target trust level, evidence phase, primary blocker,
  preferred validation lane, release-gate impact, and graduation gates before
  selected review operators can move toward stronger trust
- `operator-qualification-evidence-kits.schema.json` is for the planning-grade
  artifact kits attached to qualification roadmap candidates before any of
  those artifacts are promoted into manifest-level `evidence.qualification`;
  generated bundle artifacts can include both capture and check commands
- `operator-qualification-readiness.schema.json` is for the generated
  qualification readiness report that turns roadmap candidates and evidence
  kits into a sorted next-action queue; it also carries validation profile
  mapping counts so component profiles and release-candidate profiles do not
  get conflated in coverage/status reporting. Its summary also exposes release
  review decisions and approved promotion-summary matching counts so the
  qualification gate can be audited without opening every evidence bundle.
  Readiness v2 also classifies every candidate across reference, convergence,
  robustness, and retained-release dimensions and reports independent
  reference coverage separately.
- `operator-qualification-release-records.schema.json` is for release-bound
  qualification evidence records that bind snapshot metadata, candidate IDs,
  capture commands, check commands, retained evidence bundle paths, and the
  structured review status/gate that blocks or permits later promotion
- `operator-qualification-release-evidence.schema.json` is for retained
  qualification evidence bundles. It keeps command results, provenance,
  release-retention flags, and the promotion summary that binds retained
  evidence paths to review decisions, release records, and promoted operator
  IDs.
- `operator-qualification-review-decision.schema.json` is for reviewer-authored
  promotion decisions. It binds candidate ID, release version, evidence path,
  review gate, reviewer identity, decision, rationale, and requested changes
  before release records are allowed to move out of pending sign-off.
- `operator-validation-profiles.schema.json` is for the input profile contract
  consumed by `make check-operator-validation`, including grouped operators,
  evidence paths, validation methods, formal invariants, and controlled command
  kinds; each profile declares whether it is a release candidate profile or a
  component profile feeding a broader qualification candidate
- `operator-package-dynamic-smoke.schema.json` is for the retained
  end-to-end external operator package smoke report, including template tests,
  strict package preflight, template `cdylib` build, and engine dynamic host
  loading plus direct-Agent and Installer-managed lifecycle evidence with
  per-stage descriptions, working directories, and command vectors
- `operator-sdk-multihost-operational-qualification-contract.schema.json`
  defines the native-host qualification plan for the Rust Operator SDK,
  including required host roles, canonical smoke stages, target tensor
  coordinates, retained evidence paths, and explicit completed/deferred
  platform scope
- `operator-sdk-multihost-operational-qualification-report.schema.json`
  defines the content-bound combined report for native macOS and Linux runs,
  including host/toolchain facts, child report digests, cleanup proof, and a
  release-scope statement that cannot silently promote deferred Windows work
- `agent-operator-generation-execution.schema.json` defines the Agent execution
  receipt for session-owned dynamic-library generations, host-lease retention,
  next-start crash recovery, and startup janitor outcomes
- `agent-operator-cache-eviction.schema.json` defines the post-dispatch receipt
  for an Orchestra package requested with `cache_scope: none`, including the
  disposable policy, removed package identity, remaining active package count,
  and the replacement generation contract
- `agent-operator-job-cache-release.schema.json` defines the explicit job
  terminal receipt, including shared-owner retention, final-owner eviction,
  idempotent release, and the optional replacement generation contract
- `operator-package-distribution.schema.json` defines the portable multi-platform
  index for one Rust operator package version. Every target records only strict
  relative paths, byte sizes, and lowercase SHA-256 digests
- `operator-package-resolution.schema.json` defines the bound-Orchestra response
  for one Agent target. It exposes canonical same-origin download paths and a
  disposable task-required cache scope without mirroring the central library
- `operator-validation-report.schema.json` is for the machine-readable output
  of `make check-operator-validation` and `make verify-operator-validation`,
  including profile rollups, command kinds, skipped-command placeholders, and
  executed command tail diagnostics
- `workload-catalog.schema.json` is for Hub-facing workload libraries and
  future central-server downloadable project catalogs, including optional
  `analysis_domains` and `thermal_intents` hints that let Hub and Workbench
  classify workloads before opening them
- `central-store-contract-check.schema.json` is for the architecture-owned
  central store contract checker config. It keeps catalog, auth, publish,
  provenance, database, frontend client, docs, and readiness guard inputs
  project-relative and machine-checkable.
- `central-session-policy.schema.json`, `central-publish-policy.schema.json`,
  and `central-publisher-policy.schema.json` define the deployment-owned
  identity-provider adapter, portable publishing requirements, and generic
  publisher identity/token boundary while preserving self-hosted independence.
- `central-publish-pipeline.schema.json` is for the center-store write-side
  workflow contract that orders publisher identity, artifact envelope,
  signature attestation, review queue, catalog indexing, recall/yank, and
  installer verification before real upload endpoints are enabled.
- `component-integrity-report.schema.json` is for the generated component
  integrity report that turns `deploy/installation-integrity-contract.json`
  into machine-readable component counts, required-layout coverage, central
  service component summaries, and protocol issues.
- `contracts-runtime-api-surface.schema.json` is for the shared runtime API
  family map, including source files, client surfaces, internal service-surface
  bindings, verification commands, and repository-relative path constraints.
- `module-extension-standard.schema.json` is for the architecture extension
  onboarding flow, covering new modules, function paradigms, service surfaces,
  evidence lanes, and contract families before they enter release gates.
- `module-function-coverage-evidence.schema.json` is for shard files loaded by
  the module-function coverage tensor through `evidence_includes`; shards keep
  contract evidence, coordinate requirements, and explicitly graded maturity
  claims small enough for the project file-size guard. Optional
  `qualification_requirements` bind explicit scenario acceptance to named
  claims; an empty claim list tracks an open obligation rather than success.
- `deploy/installation-integrity-contract.json` is the shared installer and
  desktop-facing installation contract source that defines standard layout,
  protected paths, cleanup allowlists, and visible repair rules
- `deploy/workload-catalog.example.json` is a concrete sample payload for local
  testing, Hub mockups, and future center-server rollout
- `examples.workflow-graph.json` is a minimal reference workflow for
  `heat -> thermo_mechanical` graph wiring
- `examples.workflow-dataset.json` is the matching reference dataset contract
  for that workflow's cross-operator payloads
- `schemas/examples.gui-runtime-capability-manifest.json` is the matching
  reference manifest for `kyuubiki.gui-runtime-capability-manifest/v1`, showing
  orchestrated, direct-mesh, and offline read-only GUI bindings without making
  the GUI own the runtime
- `config/gui-runtime-capabilities/*.json` contains the product-owned Hub,
  Workbench, Installer, and mobile WebView manifests validated against that
  GUI-to-runtime contract
- `examples.material-envelope-catalog-request.json` is the shared SDK fixture
  for submitting the built-in material envelope ranking workflow through the
  workflow catalog without embedding its graph inline
- `examples.material-candidate-materialization-plan.json` is the shared
  materialization fixture for passing reviewed composite-material candidates
  from an agent or custom wrapper into a solver rerun stage
- `examples.material-study-execution-plan.json` is the shared material study
  execution-plan fixture for validating `--plan-study` output, material-card
  contract metadata, and dispatch shape before solver dispatch or remote agent
  scheduling
- `examples.material-exploration-chain.json` is the shared chain fixture for
  validating `--chain-next` output, convergence assessment, optimization trace,
  and summary/run count alignment
- `examples.material-research-bundle.json` is the shared retained research
  bundle fixture for validating artifact checksums, reproduction command
  arrays, and the top-level screening research summary, including consistency
  between summary fields and embedded execution/chain artifacts
- `examples.operator-task-ir.json` is the language-neutral golden TaskIR sample
  shared by schema readers, SDK smoke tests, and agent engine bring-up
- `examples.operator-task-ir-float.json` is the fractional-number TaskIR sample
  that keeps canonical JSON digest behavior aligned across JS and Rust checks
- `examples.operator-task-ir-elixir.json` is the Elixir control-plane authored
  TaskIR sample proving hot authoring still lowers into language-neutral
  execution, package-fetch, mirror, and digest contracts
- `examples.operator-task-batch.json` is the matching batch wrapper sample for
  `POST /api/v1/operator-tasks/execute-batch` and SDK batch execution examples
- `examples.operator-task-batch-preparation.json` is the matching
  `POST /api/v1/operator-tasks/prepare-batch` response sample for SDK and
  agent preflight tooling
- `examples.operator-task-batch-execution.json` is the matching
  `POST /api/v1/operator-tasks/execute-batch` response sample for SDK and agent
  execution tooling
- `examples.operator-task-batch-checkpoint.json` is the matching resumable
  checkpoint sample for preserving batch-run state between distributed attempts
- `examples.operator-task-batch-resume-plan.json` is the matching recovery
  plan sample for turning a checkpoint resume policy into explicit next work
- `examples.operator-task-batch-blocked-checkpoint.json` and
  `examples.operator-task-batch-blocked-resume-plan.json` show the package or
  runtime readiness-blocked recovery path where the next action is
  `resolve_blocked_cases`, not ordinary failed-case retry
- `examples.operator-package-dynamic-smoke.json` is the retained report fixture
  for validating external operator package dynamic-smoke stage order,
  Installer-managed lifecycle coverage, diagnostic working directories and
  commands, package/operator summary, and evidence paths
- `examples.agent-operator-generation-execution.json` is the matching portable
  execution receipt fixture for cache session, generation, and janitor evidence
- `examples.agent-operator-cache-eviction.json` is the matching portable
  task-scope cache eviction receipt with an empty post-dispatch package set
- `examples.agent-operator-job-cache-release.json` is the matching portable
  final-owner job release receipt and replacement generation fixture
- `examples.operator-package-distribution.json` and
  `examples.operator-package-resolution.json` show the publish-time index and
  its current-target Orchestra resolution respectively
- `examples.operator-validation-report.json` is the retained fixture for the
  operator validation report shape, including the `boundary_regression` command
  kind and the non-executed `not_run` result form
- `examples.operator-qualification-review-decision.json` is the retained
  fixture for a reviewer decision that requests changes against a release
  qualification evidence bundle
- `examples.operator-qualification-release-evidence.json` is the retained
  fixture for the release evidence bundle contract, including the promotion
  summary used by line-field qualification promotion checks

They are intentionally lightweight and JSON-first. They now serve four
consumers:

- frontend workbench
- Hub desktop shell
- orchestrator API
- Rust runtime/engine
- installer and deployment tooling
