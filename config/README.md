# Configuration Contracts

This directory contains repository-owned configuration contracts. These files
are intentionally checked in because they define release gates, benchmark
coverage, toolchain expectations, or planning queues that must be visible to
contributors and automation.

## Reliability And Qualification

- `operator-reliability-manifest.json`
  Release-level operator reliability index. It declares the current coverage
  matrix, trust-level vocabulary, minimum release gate, and per-domain shards.
- `operator-reliability/*.json`
  Per-domain solve-operator reliability shards. Each entry maps one
  `physics-coverage` benchmark template to one exported solve operator plus
  evidence, limits, and the current trust level.
- `operator-validation-profiles.json`
  Operator Validation Harness profile contract. It groups operators into
  executable validation profiles with analytic checks, local formal
  invariants, cross-check commands, evidence paths, and the
  `schemas/operator-validation-profiles.schema.json` input shape.
- `operator-validation-profiles/*.json`
  Optional profile shards loaded through `operator-validation-profiles.json`
  `profile_shards`. New qualification profiles should prefer shards once the
  main profile file approaches the source-size limit.
- `operator-qualification-roadmap.json`
  Planning queue for operators that need stronger retained evidence before or
  during qualification. Each candidate records target level, evidence phase,
  primary blocker, preferred validation lane, and release-gate impact. It does
  not by itself upgrade any operator.
- `operator-qualification-evidence-kits.json`
  Planning-grade artifact checklist for each qualification roadmap candidate.
  A kit describes what must be collected before real `evidence.qualification`
  can be added to the reliability shards. Command-backed artifacts can pair a
  capture command with a separate check command for generated release bundles.
- `operator-qualification-evidence-kits/*.json`
  Optional kit shards loaded through `operator-qualification-evidence-kits.json`
  `kit_shards`. New closed-form promotion kits should prefer shards once the
  main kit file approaches the source-size limit.
- `releases/qualification-records/<version>.json`
  Release-bound staging records for qualification evidence bundles. These
  records bind a release snapshot, candidate IDs, capture commands, check
  commands, and evidence bundle paths before any operator trust-level
  promotion.

Run `make check-operator-reliability` and `make check-operator-validation`
after changing any of these files. Use `make verify-operator-validation` when
the profile commands themselves should be executed.

## Benchmark And Audit Inputs

- `version-line-policy.json`
  Machine-readable product cadence. It defines the active codename, legal
  major/minor/patch range, terminal version, and the next public line. The
  native version audit rejects development versions outside this space.
- `architecture/module-topology.json`
  Strict module topology used to map product shells, control plane, runtime,
  SDKs, contracts, and verification gates onto benchmark and security lanes.
  This is the machine-readable architecture map for targeted performance and
  safety testing.
- `architecture/module-function-coverage-matrix.json`
  Module x function-paradigm coverage matrix. It checks that each architecture
  module has explicit coverage status across product surface, runtime API,
  solver execution, workflow composition, validation, benchmark, security,
  persistence, deployment, and headless SDK paradigms.
- `architecture/module-function-coverage-tensor.json`
  Module x function-paradigm x evidence-depth tensor. It keeps the status
  dashboard tied to topology lanes, maturity policy, calibrated grade targets,
  priority ranking, and scoped evidence shards instead of prose-only roadmap
  claims.
- `architecture/module-function-coverage-evidence/*.json`
  Evidence shards loaded by the tensor through `evidence_includes`. Use shards
  for large contract bundles, graded maturity claims, and coordinate
  requirements so the main tensor remains a small architecture spine.
- `architecture/module-extension-standard.json`
  Machine-readable onboarding standard for new modules, function paradigms,
  service surfaces, evidence lanes, and contract families. It keeps future
  architecture growth tied to topology, matrix, tensor, docs, and gates.
- `architecture/central-store-contract.json`
  Central-server store contract checker input. It lists the schemas, backend
  surfaces, frontend API surfaces, docs, readiness scripts, and text checks
  that keep the future catalog/auth/publish/provenance/database plane aligned
  before write-side publishing exists. Its shape is guarded by
  `schemas/central-store-contract-check.schema.json`.
- `architecture/contracts-runtime-api-surface.json`
  Shared runtime API family map. It records frontend, protocol, orchestra, and
  central-store API sources plus client surfaces and internal service-surface
  bindings such as `central-web-service` under `orchestra-control-plane`.
  Its shape is guarded by `schemas/contracts-runtime-api-surface.schema.json`.
  Use `./scripts/kyuubiki check-contracts-runtime-api-surface` for the native
  gate; the retained `.mjs` script is only a parity helper for explicit
  fixture or negative checks.
- `benchmark-profile-coverage.json`
  Benchmark profile coverage map used by performance and coverage tooling.
- `test-coverage-posture.json`
  Traditional code-coverage posture contract. It lists code surfaces that need
  line/branch/function coverage tooling, planned artifacts, and next threshold
  targets, while explicitly keeping those claims separate from architecture
  tensors, language-pack coverage, physics evidence, and benchmark profile
  coverage.
- `dependency-audit-lockfiles.json`
  Declares npm, Cargo, and Hex lockfile audit lanes plus the HTTPS OSV Hex
  endpoint, repository-local cache path, timeout, freshness limit, denied
  packages, repositories allowed to leave the machine, and exact lock-bound
  advisory exceptions.

Run `make check-module-topology` after changing architecture topology. Run
`make check-module-function-matrix` after changing module/function coverage.
Run `make check-test-coverage-posture` after changing the traditional code
coverage posture.
Run `make check-module-extension-standard` after changing the extension flow.
Run `make audit-dependencies` after changing dependency-audit lanes.

## Toolchains

- `leselang-test-lock.json`
  LeseLang 0.5.1: the exact upstream main commit, JavaScript output and
  registered-worker protocol shared by Hub, Workbench and Installer. Use
  `revision`, not the moving ref or the source metadata revision, to build the
  optional test host. This is not a new runtime dependency. See the
  [build and verification steps](../docs/tutorial-pwdt-automation.html#leselang-compatibility).

- `toolchains.json`
  Self-host toolchain expectation map for Elixir, Mix, OTP, and related
  runtime checks.

Run `make check-elixir-self-host` after changing the toolchain contract.

## GUI Runtime Capabilities

- `config/gui-runtime-capabilities/*.json`
  Product-owned GUI-to-runtime capability manifests for Hub, Workbench,
  Installer, and mobile WebView surfaces. They use
  `kyuubiki.gui-runtime-capability-manifest/v1` and
  `schemas/gui-runtime-capability-manifest.schema.json` to keep GUI surfaces
  decoupled from orchestra, agent, mesh, installer runtime, and offline bundle
  implementations. The reference example is
  `schemas/examples.gui-runtime-capability-manifest.json`.

Run `make check-gui-runtime-capability-contract` after changing these manifests.

## Rules

- Keep paths repository-relative.
- Do not store credentials, host-local secrets, or lab-machine configuration
  here.
- Prefer machine-readable JSON contracts plus a matching schema in `schemas/`
  when a config file becomes part of a release or installer gate.
