# Kyuubiki

Build finite-element models in **Workbench**, automate studies with **Rust,
Python or Elixir**, and run them on a local Agent or a distributed cluster.

[Quick start](#quick-start) · [Tutorial](docs/tutorial-first-research.html) · [SDKs](docs/headless-sdks.md) · [What's new](CHANGELOG.md)

![Kyuubiki Workbench showing a bowstring truss, deck loads, the deformed shape and solver results](docs/assets/screenshots/workbench-bowstring-bridge.png)

**How far does the bridge move?** In this 36 m truss model, a 100 N downward
force at each of 11 deck nodes gives a peak displacement of **0.065 mm**.
Blue nodes show the original geometry. Orange nodes show the displacement
magnified **10,000×** so you can see the bend.

<details>
<summary><strong>Compare three load cases without changing the working model</strong></summary>

In this separate two-member example, the local Rust solver computes peak
displacements of **10, 20 and 30 µm** for axial loads of +1, +2 and −3 kN.
Workbench keeps the working loads intact while you compare the saved cases.
Choose a row to preview its deformation or member stress. The viewport uses
one scale across cases, so switching loads preserves the visual comparison.
Use **Split** to compare two results, then **Difference B − A** to locate the
node or member with the largest change.

![Workbench comparing displacement and stress for three saved axial load cases in the left panel](docs/assets/screenshots/workbench-load-cases.png)

[Follow the walkthrough](docs/tutorial-first-research.html#load-cases) · [Automate the comparison with PWDT](apps/frontend/examples/pwdt/compare-load-cases.py)

</details>

<details>
<summary><strong>Will upgrading a shared workflow change my results?</strong></summary>

Run the original and proposed graphs with the same inputs before applying a
[subgraph upgrade](docs/tutorial-composite-workflow.html#subgraph-migration).
In this two-Agent example, the first two loads pass. At 160 N, the final
stress doubles from 64 to 128 kPa and the execution path changes. A second
workflow fails to produce a baseline. Workbench blocks the entire upgrade.

![Workbench blocking a workflow migration after comparing stresses, displacements and branch decisions](docs/assets/screenshots/workbench-subgraph-gate.png)

[Try the same acceptance rules](sdks/rust/fixtures/load-ramp.gate.json) · [Run from Leselang, Rust or CI](docs/tutorial-composite-workflow.html#portable-gate)

</details>

<details>
<summary><strong>Can a thicker cantilever meet a 1 mm deflection target?</strong></summary>

Open the [six recorded Linux predictions](evidence/lab-cantilever/cantilever-cross-host-20261127/cantilever-linux-review.kyuubiki)
in the development Workbench under **History → Projects → Exchange → Results · Read-only**.
No new solve is needed. Select a cell to see its original job and signed displacement.
At 2 N, the 3 mm beam moves **−1.718 mm** and the 4 mm beam **−0.725 mm**.
Both agree with the analytical model; only the second meets this example's target.
These are nominal predictions, not measurements.

[Reproduce the six cases with the Rust SDK](docs/lab-first-pilot.html#sdk-review)

</details>

<details>
<summary><strong>Which input matters most when sizing a cantilever?</strong></summary>

Open **First study** in Hub or Workbench. The [thickness sweep](docs/lab-first-pilot.html#sweep)
compares two materials under three end loads. In this example, allowing for
thickness tolerance alone gives a lightest passing design of **3.5 mm** in material B.
With material and load variation included, the lightest passing design on the
refined grid is **3.675 mm**. Five of the 28 candidates pass both limits.

![Workbench sensitivity view showing the effects of thickness, modulus, density and load on displacement, stress and mass](docs/assets/screenshots/workbench-first-research-sensitivity.png)

The highlighted cells show the largest individual increase in each column.
The last row compares the combined result with the nominal design. These are
model predictions, not measurements. [Reopen the study offline](docs/lab-first-pilot.html#sensitivity)
in Workbench or with the Rust SDK.

</details>

<details>
<summary><strong>Is the beam bending, or is the clamp moving?</strong></summary>

In **First study**, screen the designs against manufacturing tolerances, then
[plan a two-probe experiment](docs/lab-first-pilot.html#plan-joint). Workbench
and the Rust SDK compare spans, sensor positions and loads before taking any
readings. Fit the first two loads and keep the third for an independent check.

![Workbench recommending three free spans, interior probe positions and load levels](docs/assets/screenshots/workbench-first-research-plan.png)

In the two simulated examples, changing the test layout narrowed the feasible
modulus ranges by about **44%** and **45%**. At ±1 µm, neither specimen rules out
the nominal modulus. These are simulated readings, not a lab qualification.

</details>

<details>
<summary><strong>Can I resume an interrupted experiment?</strong></summary>

In this simulated run, Workbench restores nine measurement sets with 44 of
180 budget units remaining. The first [baseline check](docs/lab-first-pilot.html#sequence-baseline)
flags a zero offset. After the operator resets the instrument and repeats
the check, the readings agree with the original setup and 28 units remain.
The next proposed load is 2.4 N, with measurements 40 mm from the clamp and at
the free end. The fields stay empty until the operator enters new readings.

![Workbench after step nine, showing the baseline check, remaining budget and proposed next measurement](docs/assets/screenshots/workbench-first-research-resume.png)

If the fixture has changed, [start a new batch](docs/lab-first-pilot.html#sequence-batches)
and keep the earlier observations without assuming the clamp behaves identically.

</details>

## Project Status

> Current development and packaging version: **daji 3.9.7**. See the [release snapshot](releases/snapshots/3.9.7.json) and the [illustrated research walkthrough](docs/tutorial-first-research.html).
> The sealed Workbench lab RC1 is still **3.8.4** (build 3080401); it does not qualify later development builds.
> The local macOS desktop apps and runtime were installed and verified as **daji 3.8.8** on December 7, 2026.
> All three installed shells returned interactive [startup receipts](releases/usability-evidence/3.8.8/macos-installed-desktop-smoke.json).
> Building or installing locally does not publish download artifacts or SDKs.
> Historical evidence keeps its original version and scope. A version number
> is not industrial certification; public distribution remains evidence-gated.

Start with the [HTML status chapter](docs/book-ch02-version-line.html) and
[version/evidence ledger](docs/current-line.md#version-and-evidence-ledger).
For the frozen offline candidate, use the [RC1 operator card](docs/lab-workbench-rc1-card.html).
For later work on the same development version, see the
[edited-panel mesh check](docs/lab-first-pilot.html#edited-panel). Its local
Agent results do not qualify the installed candidate or the physical model.

| Current workstream | Available progress | Remaining acceptance boundary |
| --- | --- | --- |
| Engine and operators | Bounded arithmetic, original-equation checks and retained result validation | Independent physical correlation and broader installed-platform qualification |
| Workflow recovery | Paired job/runtime commits, stale-evidence fencing and durable finalization | Multi-host interruption scenarios; process-kill tests do not prove power-loss safety |
| Agent connectivity | Native TLS/token transport, Rust SDK configuration and Workbench access controls | Authenticated multi-host Mesh faults and cross-language parity |
| Workspace store and PWDT | Project-scoped catalog UI and exact recipe source/version matching | Production account/backend integration and publishing lifecycle |
| Model configuration | Memory-only credentials, model discovery, native gateway and reviewed plans | Full assistant surface parity; new copy is EN/ZH/JA with fallback elsewhere |
| Packaging and documentation | Three independent shells, native runtime payload and aligned 3.9.7 metadata | The last recorded local installation is 3.8.8; source alignment is not public release or SDK publication |

The model gateway has a bounded real OpenAI smoke check; this verifies connectivity
and the plan contract, not scientific correctness or autonomous execution. Read
the [model connection guide](docs/book-ch07-trust-and-safety.html#model-api-connection)
and [store integration contract](docs/operator-store-integration.html).

Early Daji prioritizes hardening an **agent-driven industrial research system**,
not increasing feature count. Research agents use the Headless SDKs to run
bounded, reviewable research loops; Rust Agents execute the admitted tasks.
The GUI remains a first-class modeling, inspection, and human-takeover surface,
not a prerequisite for automation. See the [early Daji mainline](docs/current-line.md#early-daji-mainline).

## System Shape

Kyuubiki is a set of cooperating products and runtimes, not one monolithic
desktop process.

| Surface | Responsibility |
| --- | --- |
| `Hub` | System entrypoint, workload posture, project launch, and documentation |
| `Workbench` | Modeling, operator workflows, studies, visualization, and result review |
| `Installer` | Install, repair, update, integrity, cleanup, credentials, and remote deployment |
| `Orchestra` | Elixir control plane for scheduling, persistence, results, and coordination |
| `Agent` | Rust data-plane process with one local execution engine instance |
| `Engine + Solver` | Language-neutral task execution, FEM kernels, and operator hosting |

The GUI, control plane, and runtime data plane are deliberately decoupled.
Workbench can use an Orchestra, address an explicit direct-mesh path, or remain
a client of local runtime services. An Agent is either unbound, bound to one
Orchestra, or in an explicit offline peer-mesh mode; it must not accept
simultaneous authority from multiple Orchestras.

Operators are logically centralized at the owning catalog. Agents fetch the
packages required by assigned work instead of carrying a permanent copy of the
entire operator library.

Start with these architecture documents:

- [Current architecture map](docs/current-architecture-map.md)
- [Application and runtime boundaries](docs/app-runtime-boundaries.md)
- [Agent and Orchestra boundary](docs/agent-orchestrator-boundary.md)
- [Agent control authority](docs/agent-control-authority.md)
- [Architecture red lines](docs/architecture-red-lines.md)

## Contract Model

Cross-layer behavior is expressed through versioned contracts rather than GUI
implementation details or language-specific objects.

- `.kyuubiki` is the editable project and workflow bundle.
- `.kcore` is the path-independent frozen research/simulation exchange format.
- TaskIR is the language-neutral executable task representation admitted by
  Agents and Engines.
- Workflow graphs and workflow datasets carry typed values across operators.
- Operator packages expose manifests, capability declarations, integrity data,
  and reliability evidence.
- JSON schemas under `schemas/` are shared by desktop shells, Orchestra,
  Agents, SDKs, stores, and verification tooling.

Read the contract path:

- [Workflow graph](docs/workflow-graph.md)
- [Workflow dataset](docs/workflow-dataset.md)
- [KCore exchange format](docs/kcore-exchange-format.html)
- [Operator TaskIR digest](docs/operator-task-ir-digest.md)
- [Protocols](docs/protocols.md)

## Automation And Extension Surfaces

Kyuubiki keeps three similarly named surfaces separate:

- **Headless SDKs** are Rust, Python, and Elixir clients for controlling the
  same backend capabilities without a GUI.
- **Worker / Operator SDK** is the Rust-only extension surface for implementing
  executable operators that run inside the data plane.
- **Pwdt** is the frontend Python WASM DSL for deterministic automation of the
  fixed, product-owned GUI. It is not the Python Headless SDK.

This separation lets research systems and AI agents build their own control
loops without turning frontend code into runtime authority.

See:

- [Headless SDKs](docs/headless-sdks.md)
- [Operator SDK](docs/operator-sdk.md)
- [Model collaboration SDK](docs/model-collaboration-sdk.html)
- [UI automation contract](docs/ui-automation-contract.html)

## Repository Map

- `apps/`: browser Workbench, Orchestra, and the three Tauri desktop shells
- `workers/`: Rust protocol, Agent, Engine, Solver, Installer, and benchmark crates
- `sdks/`: official Rust, Python, and Elixir Headless SDKs
- `schemas/`: shared workflow, task, material, package, and evidence contracts
- `config/`: architecture topology, coverage tensor, policies, and capabilities
- `deploy/`: portable deployment, update, Agent, and integrity descriptors
- `language-packs/`: local-first product translation packs
- `releases/`: retained release and qualification evidence
- `reports/`: dated source investigations and validation reports with scoped claims
- `tests/`: cross-module integration and contract checks
- `docs/`: source-of-truth architecture, operations, and research documentation
- `make/` and `scripts/`: native-first development and verification entrypoints

Generated run output belongs under ignored `tmp/`, `runs/`, `results/`, or
`dist/` paths. Keep scoped source reports under `reports/` and release/installed
acceptance under `releases/`; neither belongs loose at the repository root.

## Quick Start

Discover the native command surface:

```sh
./scripts/kyuubiki help
make help
```

Run a local development posture:

```sh
make hot-local
```

Other explicit runtime postures are available when their dependencies are
configured:

```sh
make hot-cloud
make hot-distributed
```

Run architecture and repository gates. The architecture lane includes compiled,
live-service and dependency-audit checks; it is not a documentation-only smoke:

```sh
make architecture-check
make check-version-line
make check-doc-inventory
make check-doc-book
```

Run focused validation:

```sh
make test-rust
make test-web
make test-frontend
make test-sdk
make test-integration
```

The full verification surface is intentionally larger:

```sh
make verify
```

## Capability Posture

The current tree exposes broad, unevenly mature simulation coverage:

- structural mechanics across springs, trusses, beams, frames, plane elements,
  solids, contact, nonlinear, and cohesive-interface paths
- thermal and thermo-mechanical studies
- electrostatic and magnetostatic studies
- acoustic, modal, transport, simplified flow, and coupled workflows
- material screening and reproducible automated research prototypes
- serial/parallel composite operator flows and distributed execution modes
- retained 500k and 1M benchmark matrices for selected runtime/solver paths

Visibility is not the same as industrial qualification. Exact maturity and
evidence depth are tracked in the module-function-evidence coverage tensor and
the reliability documents:

- [Physics coverage map](docs/physics-coverage-map.md)
- [Operator reliability](docs/operator-reliability.md)
- [Accuracy plan](docs/accuracy-plan.md)
- [Weakness roadmap](docs/weakness-roadmap.md)
- [Testing and CI](docs/testing-and-ci.md)

The remaining Daji readiness work is dominated by external numerical
correlation, packaged cross-platform GUI/update journeys, deeper distributed
failure testing, and end-to-end usability evidence. Current passing smoke or
benchmark evidence must not be presented as broader certification.

## Documentation

Use the HTML book for the whole-system reading path, or the task-first index
when you already know the outcome you need:

- [Kyuubiki book](docs/book.html)
- [Current Daji line](docs/current-line.md)
- [Daji 3.0.0 release notes](docs/daji-3.0.0.md)
- [Task-first documentation index](docs/README.md#choose-a-path)
- [Navigation matrix](docs/navigation-matrix.html)
- [Minimal industrial closure](docs/minimal-industrial-closure.md)
- [Commercial readiness](docs/commercial-readiness-2.0.md)

Useful job-oriented entrypoints:

- Research: [Automated material research example](docs/automated-material-research-example.md)
- Operations: [Operations](docs/operations.md)
- Security: [Security](docs/security.md)
- Deployment: [Packaging and deployment](docs/packaging-and-deployment.md)
- Remote nodes: [Installer remote control](docs/installer-remote-control.md)
- Localization: [Language packs](docs/language-packs.md)

## Deployment Safety

Local development defaults are intentionally lightweight, but cloud and
distributed deployments must use explicit configuration and untracked secret
storage. Never commit real database URLs, SSH credentials, tokens, private
keys, certificates, or server-local deployment files.

The Installer owns lifecycle visibility: installation roots, downloads,
immutable component versions, activation, rollback, cleanup, and residue rules
must remain inspectable rather than becoming hidden host state.

## Repository Rules

- Keep source files at or below `800` lines.
- Keep documentation files at or below `2000` lines.
- Prefer native Rust operational tooling over new shell or non-UI Node scripts.
- Keep JavaScript and TypeScript inside UI/runtime-web boundaries.
- Keep GUI, SDK, and runtime semantics aligned through shared contracts.
- Keep generated output out of the repository root and out of Git history.
- Keep all tracked paths repository-relative and all real credentials untracked.

Before handing off a substantial change, run:

```sh
make audit-project-organization
make check-version-line
make check-doc-inventory
make audit-dependencies
git diff --check
```

Kyuubiki is developed by Team Silvortex and distributed under the terms in
[LICENSE](LICENSE).
