# Current Architecture Map

This is the compact navigation map for the current `daji 3.x` line.
Workspace topology and desktop ownership reviewed December 26, 2026.
It describes ownership and call paths, not installed qualification.
Version declarations belong to the manifests and [current line](current-line.md),
not a second release timeline in this navigation map.

Kyuubiki is a contract-first FEM system, not one monolithic application.
Keep product shells, control clients, runtime services, execution and numerical
kernels separate without adding a new module for every helper.

## Layer Map

```mermaid
flowchart LR
  Hub["Hub: entry and workload routing"]
  UI["Workbench: authoring and visualization"]
  Installer["Installer: deployment and integrity"]
  GUI["GUI automation: scoped Lese visits / Workbench PWDT"]
  SDK["Headless SDKs: Rust / Python / Elixir"]
  Lese["Optional Rust SDK Lese adapter"]
  Control["Orchestra: scheduling and persistence"]
  Agent["Rust Agent: admission, Mesh and receipts"]
  NativeHost["Agent-owned child: external native operators"]
  Engine["Engine: execution and operator host"]
  Solver["Solver: numerical algorithms"]
  Worker["Rust Worker / Operator SDK"]
  Usage["Optional physical resource declarations"]
  Policy["User policy: e.g. a laboratory quote"]
  Lifecycle["Native runtime lifecycle"]

  Hub --> UI
  Hub --> Installer
  GUI --> Hub
  GUI --> Installer
  GUI --> UI
  Lese -->|host-prepared study| SDK
  UI --> Control
  UI -->|direct gateway| Agent
  SDK --> Control
  SDK --> Agent
  Control --> Agent
  Agent <-->|explicit offline Mesh| Agent
  Agent --> Engine
  Engine --> Solver
  Agent -->|supervise external calls| NativeHost
  NativeHost --> Engine
  Worker -->|operator packages| NativeHost
  Worker -.->|manifest defaults| Usage
  UI -.->|workflow quantities| Usage
  Usage -.->|planning only| SDK
  SDK -.->|resource plan| Policy
  Installer --> Lifecycle
  Lifecycle --> Control
  Lifecycle --> Agent
```

Arrows show interactions, not an exhaustive Cargo dependency graph. Shared
schemas, TaskIR, digests, receipts and artifact contracts constrain these paths.
The [module topology](../config/architecture/module-topology.json) groups source
ownership and verification lanes; Cargo manifests define actual crate dependencies.
There are 13 logical topology modules and 19 Rust workspace crates. These are
different views, not missing modules or a requirement to merge executables.
The [workspace test](../workers/rust/crates/script-runner/src/module_topology/workspace_tests.rs)
checks that each Cargo member has one topology owner and one row below.

The optional resource path was separated on December 13. The
[resource contract](../workers/rust/crates/resource-contract/src/lib.rs) is a
small part of the existing contracts module, not another service. The Rust
[headless planning API](../sdks/rust/src/workflow_resources.rs) combines
operator declarations and node quantities without running an operator. A
[laboratory example](../sdks/rust/examples/workflow_physical_costs/pricing.rs)
can interpret that plan using private prices. Neither the runtime protocol nor
the headless library imports this example. The plan describes intended use, not
a receipt of work performed by an Agent.

## Product Shells

| Surface | Owns | Does not own |
| --- | --- | --- |
| Hub | Entry, project handoff, model connection and approved study coordination | Workflow editing or numerical execution |
| Workbench | Modeling, operator graphs, project assets, visualization and independent job readback | Runtime installation or solver internals |
| Installer | Deployment, peer inspection, repair, updates and component integrity | Project authoring or Hub's model credential |
| Shared desktop UI | Shared assets, bridge helpers and stable automation anchors | A fourth shell or runtime service |

The three native desktop shells remain independent applications. Share native
lifecycle logic and UI assets instead of merging their user-facing roles.
Mobile/WebView clients use remote capabilities and do not imply local Agent or
Orchestra deployment. See [app-runtime-boundaries.md](app-runtime-boundaries.md).

### Approved study path

Follow [one request from Home](hub-architecture.md#from-home-to-a-checked-result).
A suggested preset is not a general-purpose planner. In a blank-project
[Harness study](../apps/hub-gui/ui/hub-harness.js), tool availability is the
intersection of the host's contracts and the checked Agent pool.

- **Before approval:** the [plan](../apps/hub-gui/ui/hub-study-plan.js) contains
  route data, call and job limits and a service-start flag. The [view](../apps/hub-gui/ui/hub-study-view.js)
  needs no model transport, credential store or executable runner.
- **At approval:** the [controller](../apps/hub-gui/ui/hub-research.js) checks
  the current visit and inputs after any trust prompt. It owns the approved
  session and resolves the route to a bundled implementation. The model
  cannot supply a module path. An expired or stale grant cannot be renewed
  by a view refresh or a reply.
- **During a visit:** [preflight](../apps/hub-gui/ui/hub-study-runtime.js)
  and [peer inspection](../apps/hub-gui/ui/hub-lese-route.js) serve distinct
  routes. A model can propose a design but cannot attest that a peer is
  ready. The [study channel](../apps/hub-gui/ui/hub-study-channel.js)
  owns the port, heartbeat, stop and cleanup, not the engineering verdict.

| Workbench path | Owns | Evidence required |
| --- | --- | --- |
| [Blank-project Harness](../apps/frontend/src/lib/scripting/harness-editor-session.ts) | Project creation, one saved model per trial, solve and guarded history | Match the version, submitted physical input and completed job. A requested but unconfirmed viewport change is a separate failure. |
| [Guided authoring](../apps/frontend/src/lib/scripting/beam-authoring-session.ts) | One complete editor step at a time, shared with the [Lese adapter](../apps/frontend/src/lib/scripting/leselang-beam-authoring.ts) | Confirmed project, model version and job. Only a script grant may hand off or restore a checkpoint. |
| [Batch sweep](../apps/frontend/src/lib/workbench/beam-mission-run.ts) | Plan, admission, progress and settlement, independently of rendering | [Re-read the governing job](../apps/frontend/src/lib/workbench/beam-mission-receipt.ts) and match its saved input and result before offering a winner. |

A model reply is not a solve receipt. An interrupted write is not permission to retry.
The [desktop import check](../tests/integration/desktop-gui-call-chain-contract.test.mjs)
and [Workbench layer check](../apps/frontend/test/workflow/workbench-layer-boundaries.test.mjs)
keep transport, editor controls, model adapters and UI components from depending on each other in reverse.

To check a refactor without starting any services, run from the repository root:

```text
make check-desktop-shared
node --test tests/integration/desktop-gui-call-chain-contract.test.mjs apps/frontend/test/workflow/workbench-layer-boundaries.test.mjs
```

The first check compares compiled assets and per-shell mirrors. The second follows
desktop entry points and resolves frontend imports using the project's TypeScript
settings, including type-only references. These checks do not certify a running
Agent, a model provider or an installed application.

### Workbench modeling path

For editor studies, follow the data rather than adding a handler to each UI:

1. [Study kinds](../apps/frontend/src/lib/api/study-types.ts) define the editor's
   supported names, job URLs and direct methods. A shared SDK binding alone
   never enables a study in the editor.
2. [Active model selection](../apps/frontend/src/lib/models/study-snapshot.ts)
   reads one editor slot. [Save and download](../apps/frontend/src/lib/models/modeler-export.ts)
   serialize that selection as a project document, including editable data.
3. [Solver inputs](../apps/frontend/src/lib/api/fem-study-input.ts) resolve
   materials and physical fields without HTTP, editor state or credentials.
   Orchestra submits the axial form in GPa; the direct Agent takes Pa.
   [Execution](../apps/frontend/src/lib/workbench/study-run-backend-service-core.ts)
   attaches the current project/version only for Orchestra. A direct snapshot
   belongs to its Agent store, not to the project's job history.
4. [Archive readback](../apps/frontend/src/lib/workbench/project-archive-records.ts)
   reads project records and job details from the bound services, not the
   visible page of results. Changing the project source invalidates the read.
   [Focused checks](../CONTRIBUTING.md#changing-a-study) include both routes
   and a separate save/reopen/export run.

**Separate solid and panel workflows.**

The GUI and its language adapters share project commands. For the 3D reference
box the [project boundary](../apps/frontend/src/lib/workbench/solid-face-workspace.ts)
owns face declarations and stale-edit tokens; the [mesh study](../apps/frontend/src/lib/workbench/solid-mesh-check.ts)
submits and observes jobs in orchestrated mode. The project saves loads, not
assembled nodal forces, job receipts or an old convergence verdict. On replay the
[native face-load operator](../workers/rust/crates/engine/src/solid_face_loads.rs)
assembles the load for the current mesh. Workbench compares returned fields;
it does not run a browser-side FEM solver. This path does not qualify direct or Mesh mode.

The [2D panel-edge suite](../tests/integration/workbench-ui-panel-edge.test.mjs)
and [3D solid suite](../tests/integration/workbench-ui-solid-model.test.mjs)
exercise different modeling contracts. Both use the same PWDT harness; neither
replaces [native graph and equilibrium tests](../workers/rust/crates/engine/tests/solid_adjacent_faces.rs).

## Control Plane

`apps/web` owns Orchestra's scheduling, API, job persistence, workflow execution,
catalog lowering and recovery coordination. Orchestra is a managed workload,
not the whole product. Single-Agent direct use and offline Mesh do not require
routing every operation through Orchestra.

The central website/store is a named self-host service surface within the
control-plane topology, not a second platform or an additional top-level module.
Keep its service policy and deployment boundaries explicit; its existence does
not qualify native Agent authentication. See [module-architecture.md](module-architecture.md).

## Workspace Store Ownership

The Store belongs to the Workbench project workflow, not Hub and not a new
runtime engine. Reuse these owners rather than adding another plugin platform:

| Boundary | Source owner | Limit |
| --- | --- | --- |
| Catalog state and compact/expanded UI | [Store mount](../apps/frontend/src/components/workbench/workbench-store-section-mount.tsx), workspace and details components | Presentation and request ownership, not installation |
| Search, filters and page selection | [Catalog helpers](../apps/frontend/src/lib/workbench/store-catalog.ts) | Operate on catalog data, not executable packages |
| GUI/PWDT project reference mutations | [Command service](../apps/frontend/src/lib/workbench/store-command-service.ts) and [manifest](../apps/frontend/src/lib/workbench/store-manifest.ts) | One normalization/conflict policy; staging is not download or admission |
| Backend/source access | [Store adapter](../apps/frontend/src/lib/workbench/store-backend-service.ts) | Runtime-backed transport, not UI-owned account or payment logic |
| Hosted identity and download grants | [Native identity](../workers/rust/crates/desktop-runtime/src/store_identity.rs) and [downloads](../workers/rust/crates/desktop-runtime/src/store_download.rs) | Login callback, in-memory session, authorized retrieval and recovery; not Agent credentials |
| Installation, target variants and project pins | [Installer API](../workers/rust/crates/installer/src/lib.rs), [variant staging](../workers/rust/crates/installer/src/operator_variant.rs) and [project operators](../workers/rust/crates/installer/src/project_operator.rs) | Download completion is not installation, enablement or remote readiness |
| Remote package transfer and readiness | [Rust SDK driver](../workers/rust/crates/headless-sdk/src/operator_deployment.rs) and [Agent deployment](../workers/rust/crates/cli/src/operator_package_deployment.rs) | Explicit platform/version/digest/process fences; no implicit overwrite, restart or execution |
| Existing service catalog and package distribution | [Asset store](../apps/web/lib/kyuubiki_web/asset_store.ex), [central store](../apps/web/lib/kyuubiki_web/central_store.ex), [package distribution](../apps/web/lib/kyuubiki_web/operator_package_distribution_store.ex) | Existing local/managed services, not a completed hosted commerce system |

The [HTML integration handoff](operator-store-integration.html) owns the current
implementation boundary and proposed backend contract. Team Silvortex supplies
shared identity; Kyuubiki does not build another password/payment system.
Self-hosted sources do not require a vendor account. Native login/session,
authorized download, installation and project/remote deployment adapters are
implemented; their tested scopes and remaining hosted-service integration work
belong to the HTML handoff. A browser mock is not a real account/quota test.
Neither Store access nor a project reference grants Agent control.

The user-visible sequence is catalog -> authorization -> target-platform bytes
-> Installer verification -> explicit project pin -> target Agent deployment
and readiness -> TaskIR execution. A completed earlier step cannot replace the
next step's receipt, and a lost response is not permission to repeat a write.

## Runtime Data Plane

### Rust Workspace

The table includes the data plane's clients and development tools as well
as its runtime libraries. Only the components on an execution path need to
run for that workload.

| Rust crate | Responsibility |
| --- | --- |
| `protocol` | RPC/TaskIR contracts, digests and pure shared admission rules |
| `resource-contract` | Shared physical resource declarations, not pricing or execution receipts |
| `agent-transport` | Shared native TLS/token transport, separate from task payloads and numerical execution |
| `cli` | Agent process, transport, authority, Mesh, durable receipts and native command entrypoints |
| `engine` | Reusable execution dispatch, workflow helpers and operator host |
| `solver` | Numerical kernels, accuracy gates and numerical recovery strategies |
| `operator-sdk` | Rust-only executable operator extension and ABI contracts |
| `operator-thermal-q9` | Thermal Q9 operator implementation and native ABI exports, not a second engine |
| `desktop-runtime` | Native local-service lifecycle, process ownership and runtime layout |
| `installer` | Install/update/repair, credentials, package and deployment validation |
| `platform` | Shared OS/platform primitives |
| `headless-sdk` | Rust UI-free control and research client |
| `project-automation` | Stored project automation to Headless plans and execution reports |
| `project-bundle` | Editable `.kyuubiki` project container operations |
| `kcore` | Frozen `.kcore` computation exchange |
| `deploy-server` | Native artifact delivery service |
| `benchmark` | Native solver/runtime performance lanes |
| `script-runner` | Repository operations and verification entrypoints |
| `dev-disk` | Local cache plans, footprint accounting and explicit cleanup, independent of product crates |

All crate paths above are under `workers/rust/crates/`. Independent crate
boundaries do not imply independent running processes. Engine and Solver are
linked libraries used by native execution; there is no need for a solver microservice
just to preserve ownership. External dynamic libraries have an Agent-owned
per-call process boundary, unlike in-process built-ins. The same executable
hosts the child; this does not add a separately installed service or crate.
Shared policy helpers in Protocol remain libraries.
Use [Cargo.toml](../workers/rust/Cargo.toml), not a prose count, when building.

## Execution And Recovery Path

1. GUI, PWDT-driven UI or a Headless client creates a request. Elixir/Rust task
   descriptions lower into language-neutral TaskIR, not Elixir code on the Agent.
2. The selected control path submits to Orchestra or directly to an Agent.
3. Agent validates digest, admission, capability, ownership and input contract.
4. An admitted built-in uses its native adapter; admitted solver TaskIR dispatches
   through Engine. External packages require resolution, integrity checks and
   an attached operator runtime with supervised per-call child execution.
   `execute` exists; it is not only a reserved mode.
5. Results and receipts retain execution identity and provenance. Recovery reads
   the exact original evidence; unknown outcomes never imply safe replay or
   migration to another peer.

TaskIR solver capability is narrower than the complete direct-RPC solver catalog.
The native solver adapter in this tree admits `solve.bar_1d`, `solve.beam_1d`,
`solve.thermal_beam_1d`, `solve.nonlinear_spring_1d`, `solve.modal_frame_2d` and
`solve.modal_frame_3d`. Check the connected Agent's advertised capability; a
previous installation may support fewer. Other built-ins and external packages
have separate gates. A partial nonlinear path is diagnostic output for direct
solves, not a completed TaskIR action. Neither preflight nor RPC delivery grants
permission to advance an automated plan. See the [local checks and limits](../reports/solver-taskir-completion-20261228.md).
Source anchors:

- [Native solver ID and RPC pairs](../workers/rust/crates/protocol/src/solver_execution_capability.rs)
- [TaskIR dispatch](../workers/rust/crates/cli/src/operator_task_runtime.rs)
- [Engine solver adapter](../workers/rust/crates/cli/src/operator_task_runtime/engine_solver.rs)
- [Runtime and recovery book](book-ch04-runtime-modes.html)

## Native Operator Host Ownership

| Responsibility | Source owner | Boundary |
| --- | --- | --- |
| Package identity and generation leases | [Runtime binding](../workers/rust/crates/cli/src/operator_package_runtime.rs) | Pins/leases, not native function pointers in the Agent |
| Process lifecycle, budgets and IPC | [Supervisor](../workers/rust/crates/cli/src/operator_package_process.rs) | One call per child, cancellation, termination and reap; no hidden retry |
| Cancellable package acquisition | [Download adapter](../workers/rust/crates/cli/src/operator_package_process/fetch.rs) | Reuses Installer in a supervised child; unpublished-generation storage, no plugin loading or new service |
| Package cache recovery coordination | [Session leases](../workers/rust/crates/cli/src/operator_package_generation_session.rs) | Agent/downloader shared leases; bounded catalog coordination; cleanup never guesses ownership from PID |
| Session metadata contract | [Identity validation](../workers/rust/crates/cli/src/operator_package_generation_session/identity.rs) | Bounded regular metadata, matching session/cache/schema and nonzero owner; completed leases require an exact session-ID line on the handle to be locked; incomplete initialization keeps its own prefix proof |
| Session initialization recovery | [Creation intent](../workers/rust/crates/cli/src/operator_package_generation_session/initialization.rs) | Reject path inspection errors before intent creation; exact metadata-prefix and lease checks; non-recursive cleanup of proven incomplete sessions |
| Initialization record publication | [Staging protocol](../workers/rust/crates/cli/src/operator_package_generation_session/initialization/staging.rs) | Content-bound prefix recovery; synced no-replace publication; staging cleanup never deletes sessions |
| Completed session retirement | [Retirement protocol](../workers/rust/crates/cli/src/operator_package_generation_session/retirement.rs) | Retain independent identity before payload deletion; metadata last; resume only matching records and available leases; conflicting initialization blocks both janitors |
| Session lifecycle entry checks | [Lifecycle guard](../workers/rust/crates/cli/src/operator_package_generation_session/lifecycle.rs) | Normal close, generation preparation, downloader admission and owned-generation cleanup reject unresolved per-session records; cleanup holds catalog coordination through deletion; missing namespaces block operations/recovery, and only an empty known catalog permits namespace bootstrap |
| Generation partial cleanup | [Generation retirement](../workers/rust/crates/cli/src/operator_package_generation/cleanup.rs) | Retain sibling identity before deleting payload, then marker/root/record; keep failed queue ownership and refuse late downloaders |
| Generation downloader lifetime | [Marker leases](../workers/rust/crates/cli/src/operator_package_generation/lease.rs) | Downloader holds both session and generation shared locks; cleanup needs the generation exclusive lock before retirement publication; reuse identity files rather than add persistent lock files |
| Abandoned preparation retry | [Session cleanup queue](../workers/rust/crates/cli/src/operator_package_generation/retry.rs) | Queue immutable identity after failed drop cleanup; weak worker retries bounded batches in a live session, with preparation fallback and pending/removed counts; session closure retains the stale-session recovery path |
| Retry interruption boundary | [Retry interruption tests](../workers/rust/crates/cli/src/operator_package_generation/retry/tests/interruption.rs) | Return unfinished detached batches during unwind, isolate individual cleanup failures, and verify disk-only session recovery in a fresh process after worker-owner termination |
| Child-only loading and ABI execution | [Private worker](../workers/rust/crates/cli/src/operator_package_process/worker.rs) | Private to the supervisor; no Agent listener, Store or Orchestra startup |
| Low-level registry and ABI | [Engine host](../workers/rust/crates/engine/src/operator_sdk_host.rs) | Direct embedding stays in-process; not a security sandbox |
| Crash/hang/parent-loss evidence | [Process tests](../workers/rust/crates/cli/tests/operator_process_isolation.rs) and [fault fixture](../workers/rust/crates/cli/tests/fixtures/operator_process_fault.rs) | Synthetic libraries only; never distributed as operator packages |

This is fault containment, not a malicious-code sandbox or all-platform resource
quota. Startup diagnostics, explicit repair, per-call failure and workflow replay
remain separate contracts. See the [HTML isolation boundary](operator-store-integration.html#native-process-isolation)
for limits and actual qualification rather than copying test totals into this map.

## Workflow Recovery Ownership

These are responsibility groups within Orchestra, not extra topology modules or
services. Keep the coordinator as the state-machine entrypoint; do not move its
authority into the GUI, SDK or numerical kernel.

```mermaid
flowchart TD
  WB["Workbench: review + file actions"] --> WC["Workbench client"]
  WC --> WR["TypeScript receipt rules"]
  SDK["Rust client"] --> SR["Rust receipt rules"]
  WC -->|authenticated request| API["Study session API"]
  SDK -->|authenticated request| API
  API -->|read current boundary| Store["Durable job + result store"]
  API -->|start or advance| Commands["Coordinator commands"]
  Commands -->|message| Owner["One supervised recovery server"]
  Owner -->|observe| Reader["Job + recovery snapshot"]
  Reader --> Store
  Owner -->|check claim| Guard["Dispatch guard + replay policy"]
  Owner -->|commit under lease| Store
  Owner -->|committed execution claim| Runner["Workflow job runner"]
  Runner -->|validate this segment| Plan["Bound graph plan"]
  Plan -->|fresh execution| Walk["Scheduler: ready, skip or batch"]
  Plan -->|on resume| Check["Checkpoint: verify receipt prefix"]
  Check -->|reconstruct position| Walk
  Walk -->|during verification only| Check
  Walk -->|during execution only| Step["Graph runner: execute and publish"]
  Step -->|outcomes| Walk
  Owner -->|verified staged result| Finalize["Same runner, publish only"]
  Step -->|progress| Commands
  Runner -->|park| Commands
  Finalize -->|check existing claim and result at commit| Commands
```

Arrows show request and message flow, not source imports. The runner reports
through the same command interface that starts a segment. A validated receipt
identifies a boundary, not a second source of execution authority.

| Boundary | Existing source owner | Must remain separate |
| --- | --- | --- |
| Cross-client study | [Authenticated routes](../apps/web/lib/kyuubiki_web/study_session_router.ex) and [session service](../apps/web/lib/kyuubiki_web/study_sessions.ex) | A [portable receipt](workflow-graph.md#continue-one-graph-across-clients) identifies work on the original Orchestra. It does not grant access or move a database. |
| Paused graph | [Segment and revision checks](../apps/web/lib/kyuubiki_web/orchestra/study_session.ex) and [scheduler checkpoint](../apps/web/lib/kyuubiki_web/workflow_graph_checkpoint.ex) | Only a reviewed pause may advance. The UI and SDK neither reconstruct the cursor nor supply intermediate results. |
| Execution plan | [Graph preflight](../apps/web/lib/kyuubiki_web/workflow_graph_preflight.ex) | The validated indexes, bound inputs and parallel limit live for one local execution. No new stored format, queue reservation or permission to resume. |
| Graph order | [Scheduler](../apps/web/lib/kyuubiki_web/workflow_graph_scheduler.ex) | Chooses ready nodes, skips, whole batches and where to pause. It does not invoke operators, choose Agents or persist checkpoints. |
| Applying a step | [Graph runner](../apps/web/lib/kyuubiki_web/workflow_graph_runner.ex) and [bounded workers](../apps/web/lib/kyuubiki_web/workflow_solve_batch.ex) | Publish in graph order after draining siblings. Execution statistics describe prior work; they cannot grant worker slots. |
| Job lifecycle | [Job phases](../apps/web/lib/kyuubiki_web/jobs/lifecycle.ex), [jobs](../apps/web/lib/kyuubiki_web/jobs/job.ex) and [progress](../apps/web/lib/kyuubiki_web/jobs/progress_event.ex) | Queued work uses its queue budget. Paused work can be advanced or cancelled, not picked up as a stalled execution. A progress event cannot grant an Agent retry. |
| Commands and process ownership | [Coordinator commands](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_coordinator.ex) and [supervised server](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_server.ex) | One registered process. Sending a command does not depend on a runner, database or server callback. |
| Recovery observation | [Job reader](../apps/web/lib/kyuubiki_web/orchestra/workflow_job_reader.ex) | A recovery scan compares the observed job and runtime again at commit. A reused ID with a different creation time cannot inherit an earlier decision, even with identical result bytes. |
| Reading a durable record | [Recovery record](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_record.ex) and [replay policy](../apps/web/lib/kyuubiki_web/orchestra/workflow_replay_policy.ex) | Validating an existing record is not the same as [claiming or transitioning it](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_envelope.ex). Unpacked execution data stays local to one operation. |
| Describing native operators | [Native specification](../apps/web/lib/kyuubiki_web/workflow_native_operator_spec.ex) | Catalog, Task IR and checkpoint readers can inspect the same descriptor without loading the [native executor](../apps/web/lib/kyuubiki_web/workflow_native_operator_runtime.ex). |
| Owning lease, renewal and loss | [Ownership](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_ownership.ex) | Permission to write is not permission to replay unknown work |
| Runner monitoring and retirement | [Runners](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_runners.ex) | A dead waiter is not proof that a remote computation stopped |
| Deferred work | [Local timers](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_timers.ex) and [cancellation batch rules](../apps/web/lib/kyuubiki_web/orchestra/workflow_cancellation_batch.ex) | Lease loss invalidates the old runner notification even if the process and store fence are reused. Timer cleanup never starts a recovery scan. |
| Scan accounting and terminal/legacy reconciliation | [Scan](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_scan.ex) | Scan completion is not task success; plain jobs without workflow data are not inferred failed |
| Execution claim and replay admission | [Dispatch guard](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_dispatch_guard.ex) | Keep first dispatch, explicit advance and recovery distinct. A publication retry cannot authorize graph replay. |
| Agent selection and retry | [Routing](../apps/web/lib/kyuubiki_web/playground/agent_task_routing.ex) and [distributed recovery](../apps/web/lib/kyuubiki_web/orchestra/distributed_recovery.ex) | Only omitted policy inherits a Task IR default. A requested checkpoint with no valid proof is not permission to try a second Agent. |
| Local dispatch vs. transport | [Task dispatch](../apps/web/lib/kyuubiki_web/playground/agent_task_dispatch.ex) owns journal and reservation failures. [RPC limits](../apps/web/lib/kyuubiki_web/playground/agent_rpc_limits.ex) computes budgets from explicit values. | A local write failure must not demote a peer or trigger replay. Only the [transport](../apps/web/lib/kyuubiki_web/playground/agent_rpc_transport.ex) opens the RPC socket. |
| Agent availability | [Registry](../apps/web/lib/kyuubiki_web/playground/agent_registry.ex) captures time and thresholds. [Session state](../apps/web/lib/kyuubiki_web/playground/agent_session_state.ex) classifies heartbeat age. | [Public rows](../apps/web/lib/kyuubiki_web/playground/agent_registry_public.ex) and stale counts describe the same instant, not a cached decision for the next request. |
| Agent execution identity | [Snapshot rules](../apps/web/lib/kyuubiki_web/playground/agent_execution_identity.ex) shared by [dispatch records](../apps/web/lib/kyuubiki_web/orchestra/operator_dispatch_files.ex) and [cancellation intent](../apps/web/lib/kyuubiki_web/orchestra/workflow_cancellation_intent.ex) | A matching saved fingerprint is not proof of current membership. [Delivery](../apps/web/lib/kyuubiki_web/playground/agent_dispatch_cancellation.ex) rechecks membership before sending. |
| Completion checkpoint and publication | [Completion store](../apps/web/lib/kyuubiki_web/orchestra/workflow_completion_store.ex) | Durable staged evidence is distinct from final result publication |
| Failure, expiry and cancellation | [Failure](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_failure.ex) and [cancellation handoff](../apps/web/lib/kyuubiki_web/orchestra/workflow_cancellation_handoff.ex) | A cancellation request or acknowledgement does not prove remote termination |
| Atomic job/result persistence | [Jobs Store](../apps/web/lib/kyuubiki_web/jobs/store.ex) and backend transactions | Job status and the exact observed runtime must commit together, not through independent writes |
| Schema preview vs. migration | [Storage](../apps/web/lib/kyuubiki_web/storage/storage.ex) declares the data revision and ledger name. [Shape inspection](../apps/web/lib/kyuubiki_web/storage/database_shape.ex) reads one inventory per plan. | A preview never authorizes a write. [Migrations](../apps/web/lib/kyuubiki_web/storage/database_migrations.ex) inspect again inside the transaction and validate after DDL. |

The registered process name and supervisor child ID are still
`WorkflowRecoveryCoordinator`. The application starts `WorkflowRecoveryServer`;
in-process embedders that construct the OTP child directly must use the new
module. API callers still send commands to the coordinator. The
[dependency tests](../apps/web/test/kyuubiki_web/orchestra/workflow_dependency_boundaries_test.exs)
check static local calls, not every dynamic dispatch or runtime condition.
See the [local comparisons and limits](../reports/study-session-decoupling-20261229.md#storage-and-agent-reads)
for the read measurements. The [job lifecycle checks](../reports/study-session-decoupling-20261229.md#job-lifecycle-and-dispatch)
cover the remaining references, conditional writes and replay limits.

Checkpoint/receipt schemas and their validators remain the contract owners.
The stores compose those checks with lease and snapshot conditions. Ordinary
exceptions are not silently reclassified as storage outages. Recovery counters,
runtime lifecycle, raw evidence retention and solver accuracy are different
contracts; one green test cannot qualify them all. See the
[terminal and legacy commit evidence](../reports/workflow-terminal-diagnostics-20261028.md)
and the [recovery source/test placement rules](project-architecture-organization.md#workflow-recovery-source-and-test-placement).

## Numerical Admission Ownership

Numerical acceptance belongs in Solver, after reconstruction and before
successful result publication. Engine dispatch/workflows and Agent/SDK clients
must not grow their own residual policy, relaxed tolerance or hidden retry.
Transport admission, TaskIR capability and numerical acceptance are different
contracts; implementing a kernel gate does not widen the TaskIR allowlist.

| Equation family | Solver owner | Admission boundary |
| --- | --- | --- |
| Coordinate zero/prescribed constraints | [Shared sparse validator](../workers/rust/crates/solver/src/linear_constraint_validation.rs) and [chain validator](../workers/rust/crates/solver/src/chain_tridiagonal_constraint_validation.rs) | Complete unknowns against pre-elimination equations; fixed values are exact data and support reactions may be nonzero |
| Directional thermal-frame supports | [Projected constraint validator](../workers/rust/crates/solver/src/thermal_frame_3d_constraint_validation.rs) | Support identities and free-direction equilibrium in restored physical coordinates |
| Transient spring Newmark steps | [Transient operator](../workers/rust/crates/solver/src/transient_spring_1d.rs) using the shared sparse validator | Full velocity increment against the original effective system before physical state/history updates |
| Nonlinear spring/contact Newton steps | [Shared nonlinear path](../workers/rust/crates/solver/src/nonlinear_spring_1d.rs) using the shared sparse validator | Full unscaled correction against the current tangent/residual before line search; every evaluated state also checks complete dimensions and fixed identity |
| Harmonic spring complex equations | [Complex original-equation validator](../workers/rust/crates/solver/src/harmonic_spring_constraint_validation.rs) and [frequency-product range helpers](../workers/rust/crates/solver/src/harmonic_spring_frequency_range.rs) | Each frequency checks complete complex state, exact support identities, the reduction map and original element/mass/load terms; dynamic coefficients and response products defer exponent restoration until all factors are combined |

These are explicitly wired consumer scopes, not automatic coverage of all
operators. A nonlinear state is not a static tangent solution; a dynamic
increment is not a static physical displacement. Family-specific reaction and
postprocessing checks remain separate from the shared equation gate.

Harmonic arithmetic has several internal owners, not separate engines. Use this
index to find source and bounded evidence; the reports retain experimental
details, limits and failures rather than duplicating them in this architecture map.

| Internal responsibility | Source and bounded evidence |
| --- | --- |
| Complex range, row replay and force restoration | [Complex arithmetic](../workers/rust/crates/solver/src/harmonic_spring_complex_range.rs); [zero cancellation](../reports/harmonic-complex-zero-cancellation-20261024.md), [near cancellation](../reports/harmonic-complex-near-cancellation-20261024.md) |
| Scaled RHS storage and conversion atomicity | [RHS adapter](../workers/rust/crates/solver/src/harmonic_spring_rhs.rs); [range](../reports/harmonic-complex-rhs-range-20261024.md), [promotion](../reports/harmonic-rhs-promotion-20261024.md) |
| Reversible coefficient preparation and weighted pivots | [Normalization](../workers/rust/crates/solver/src/harmonic_spring_normalization.rs); [coefficient admission](../reports/harmonic-coefficient-normalization-range-20261024.md), [binary normalization](../reports/harmonic-binary-normalization-20261024.md) |
| Checked accumulation of aligned parts | [Integer accumulator](../workers/rust/crates/solver/src/harmonic_spring_exact_sum.rs); [accumulation](../reports/harmonic-complex-exact-accumulation-20261024.md) |
| Axial and general complex quotient rounding | [Scalar quotient](../workers/rust/crates/solver/src/harmonic_spring_quotient.rs), [exact ratio](../workers/rust/crates/solver/src/harmonic_spring_complex_quotient.rs), [fast-path admission](../workers/rust/crates/solver/src/harmonic_spring_fast_division.rs); [axial](../reports/harmonic-quotient-rounding-20261024.md), [general](../reports/harmonic-general-division-20261024.md), [fast-path evidence](../reports/harmonic-fast-division-20261024.md) |
| Fused RHS and Schur updates, complete replayed-row division | [Row helper](../workers/rust/crates/solver/src/harmonic_spring_row_update.rs); [row update](../reports/harmonic-row-update-20261024.md), [Schur update](../reports/harmonic-schur-update-20261024.md), [replayed-row quotient](../reports/harmonic-row-quotient-20261024.md) |
| One bounded effective factor per elimination step | [Factor helper](../workers/rust/crates/solver/src/harmonic_spring_factor.rs); [compensation evidence](../reports/harmonic-factor-compensation-20261024.md) |

Range restoration must reject unrepresentable final values, not turn them into
successful zeros. Replay heuristics are not residual tolerances. Exact local
integer operations have fixed checked capacity and do not make assembly,
factorization or a whole solve exact. RHS promotion atomicity is not rollback of
earlier elimination or process-restart recovery. The shared original-equation
gate remains mandatory for its connected consumers; factor correction is bounded
and cannot silently use different effective factors for coefficient and RHS updates.

Solver unit tests own mathematical and range counterexamples. Engine integration
tests own serialized dispatch/workflow equality, gate reachability and failure
propagation. [Constraint profiles](../config/operator-validation-profiles/linear-constraints.json)
and [complex cancellation profiles](../config/operator-validation-profiles/harmonic-cancellation.json)
register commands; [tensor evidence](../config/architecture/module-function-coverage-evidence/runtime-constraint-validation.json)
binds their bounded claims. Cooperative cancellation and same-input replay are
not durable process-restart or host-power-loss evidence.

## SDK And Extension Surfaces

[Shared FEM bindings](../sdks/fem-solvers.json) describe the intersection of
the three headless clients. [The generator](../workers/rust/crates/script-runner/src/sdk_bindings.rs)
builds their native tables at development time. A client does not ship the
other SDKs, the generator or a dependency on Workbench. See
[changing a shared FEM binding](../sdks/README.md#changing-a-shared-fem-binding).

- Headless SDKs are Rust/Python/Elixir control clients. The official CLI is a
  consumer, not a mandatory gateway for users writing their own applications.
  [Native Rust control](../sdks/rust/src/study_control.rs) has no VM dependency.
  An [optional Lese adapter](../sdks/rust/adapters/lese/src/lib.rs) can drive
  the same live control-plane handle within its grants. A direct Agent callback
  is a separate path, not a durable control-plane checkpoint.
- Worker / Operator SDK is Rust-only and extends executable operators. It does
  not install arbitrary frontend UI or replace the Headless SDK.
- Workbench hosts the PWDT Python WASM console. Hub and Installer expose
  scoped GUI Automation JSON commands, not another Pyodide console.
  Leselang consumes granted controls; an observation is not a write or
  service credential. See the [per-window capabilities](tutorial-pwdt-automation.html#gui-language-contract).

See [headless-sdks.md](headless-sdks.md), [operator-sdk.md](operator-sdk.md) and
[the book reading paths](book-ch08-reading-paths.html).

## Authority Rules

The intended modes remain one owning Orchestra, standalone direct control, or
explicit offline Mesh. Centralized and decentralized paths share runtime
contracts; neither is a UI-dependent fallback. Operator packages are fetched
from their configured authority as needed rather than replicated in full to
every Agent.

Keep desired authority rules separate from enforced transport security. The
native listener defaults to loopback. Without API mode, explicitly allowed LAN
source IPs receive discovery-only access unless trusted LAN control is enabled;
that legacy allowance is not authentication. Opt-in API mode requires TLS,
server certificate verification and a connection-scoped token together, with
no plaintext fallback. Remote package deployment requires the authenticated
transport; drain/resume remain loopback-only. A shared token is not per-user
authorization or proof of one-Orchestra ownership. Protocol owns pure admission,
`agent-transport` owns secure I/O, and Agent enforces both. Installer/runtime preflight and Orchestra/direct-Mesh
selection consume it rather than inventing independent allowlists. Restart
validates settings before stopping services, and observed connection readiness
does not replace lease or recovery evidence. See the
[runtime ingress guide](book-ch04-runtime-modes.html#native-agent-ingress),
[API/TLS caller limits](book-ch04-runtime-modes.html#agent-api-security) and
[Agent boundary](agent-orchestrator-boundary.md#native-execution-capacity-and-orphaned-work).

## Verification Spine

- [Topology](../config/architecture/module-topology.json) owns logical modules,
  paths, relationships and verification lanes.
- [Matrix](../config/architecture/module-function-coverage-matrix.json) owns
  module/function participation.
- [Tensor](../config/architecture/module-function-coverage-tensor.json) owns
  required evidence dimensions, named scenario scopes and release targets.
- [Module architecture](module-architecture.md) explains the scoring rules;
  [current line](current-line.md) and dated `reports/` own progress and experiments.

The [November 13 calibration](../reports/tensor-recalibration-20261113.md)
is the current dated baseline, including explicit Store/native isolation scopes.
Run `make check-module-function-coverage-tensor` for the working-tree result rather
than copying a growing sequence of historical counts into this map. A successful
structural check does not imply release readiness. Local tests, same-host TCP,
installed journeys, multi-host partitions and host power loss are distinct scopes.

Store/native evidence claims and named acceptance requirements are separate shards
under `config/architecture/module-function-coverage-evidence`: respectively
`current-store-native-qualification-scopes.json` and
`current-store-native-qualification-requirements.json`. The tensor loads both;
file separation must not change IDs, grades or counts.

The active cross-shell GUI report is
`releases/usability-evidence/current/desktop-ui-validation.json`;
`make check-desktop-ui-validation` checks it against the current manifest.
Historical release reports retain their original scope. Changing report paths or
passing browser mocks does not close native deployment or backend integration gaps.

Solver experiment results remain in their original reports and current-line
index. Removing duplicate experiment narratives from this overview does not
remove tests, failures, qualification requirements or numerical acceptance gates.

## Retiring Lab Compatibility

A retired caller does not justify silently converting old state into a new
operation. Keep these distinctions when deleting compatibility branches:

- A preference can survive restart. [Workbench settings](../apps/frontend/src/lib/workbench/helpers.ts)
  never promote stored credentials into the active session, even when cleanup fails.
- An editor draft is not an instruction to run. The [script panel](../apps/frontend/src/components/workbench/workbench-script-panel-storage.ts)
  reads only the current tab's session drafts. It does not migrate or delete old
  local drafts. Saved presets and explicit Lese checkpoints are separate.
- A saved simulation must keep its declared loads, units, identities and results.
  A changed interpretation needs an explicit conversion or a refusal, not a
  fallback that changes the computed answer. Keep recovery and readback tests.

## Repository And Disk Ownership

Source boundaries and cache directories solve different problems. Do not merge
Agent, Engine, SDK and desktop shells merely to reduce build artifacts.

- Versioned source, schemas, fixtures, lockfiles and retained evidence are kept.
- Desktop icon generation owns the role variants; shared-asset sync owns the
  runtime mirrors. The [storage boundaries](project-architecture-organization.md#storage-boundaries)
  also distinguish compact project archives from human-readable JSON exports.
- Incremental caches and hashed test executables are regenerable. Use
  `make disk-usage` to compare the cleanup estimate with retained Cargo profiles.
  Run `make clean-dev-cache` only when builds, tests and frontend servers are idle.
  Neither command needs to build the product. Dependency libraries, top-level
  tools and release bundles are retained. For historical builds, use the
  [separate opt-in version cleanup](development.md#development-disk-use).
- Stop confirmed orphaned test children by exact ownership before cleanup, never
  by a broad Agent/BEAM process-name match. Installed and unrelated services stay running.
- `tmp/` is mixed: reports can be temporary, but journals, SQLite files and
  execution receipts are state. Ignored by Git does not mean safe to delete.
- Installed Apps, runtime versions, credentials and server storage have separate
  owners and are outside repository cleanup.

See [project-architecture-organization.md](project-architecture-organization.md)
for the storage policy and [repository-structure.md](repository-structure.md)
for paths. Cache cleanup neither merges packages nor changes runtime data or
evidence grades.
