# App And Runtime Boundaries

This document defines the top-level product boundary for Kyuubiki.

Use this file as the primary source for product-role separation.
Do not duplicate detailed agent authority or headless transport rules here;
those belong to
[agent-control-authority.md](agent-control-authority.md),
[agent-orchestrator-boundary.md](agent-orchestrator-boundary.md), and
[headless-agent-contract.md](headless-agent-contract.md).

The hard rule is:

- frontend surfaces and runtime execution are architecturally decoupled
- `Hub` is the system entrypoint and workload shell
- `Workbench` owns concrete engineering workflow execution UX
- `Installer` owns deployment and runtime/agent lifecycle management
- `runtime` and `agent` layers execute work through stable protocols rather than
  UI coupling

If we keep this split clean, the product can grow without turning the frontend
into a hidden runtime controller or turning runtimes into UI-specific code.

## One study across roles

Automation does not transfer ownership. In a [Hub-led study](hub-architecture.md),
Hub owns the connection and approved scope, Installer inspects the selected
runtime, Workbench guards edits and verifies the saved inputs and results, and
the Agent executes the task. No script inherits a model credential. Taking
back the editor, asking the solver to stop and deciding whether a result
still belongs to the current revision are separate operations.

The [headless alternative](book-ch06-sdk-surfaces.html#choose-control) uses
runtime contracts directly. It does not need a hidden Workbench, a bundled
model provider or an interpreter in the engine.

## Four Product Roles

### `Hub`

`Hub` is the desktop-level system entrypoint.

It should own:

- entry into `Workbench`, `Installer`, and future system surfaces
- global workload visibility
- project launch and recent-work navigation
- runtime target overview
- health, logs, diagnostics, and version visibility
- cross-runtime switching and inspection

It should not own:

- detailed workflow editing semantics
- deployment-authoring internals
- solver execution internals

`Hub` manages the whole workstation picture. It does not become the runtime.

### `Workbench`

`Workbench` is the concrete engineering workflow surface.

It should own:

- project editing
- operator composition
- study setup
- workflow execution UX
- result inspection
- domain-oriented modeling interaction

It should not own:

- runtime installation policy
- agent deployment topology authoring
- platform-specific environment repair

`Workbench` is where the work happens, not where runtime fleets are installed.

### `Installer`

`Installer` is the deployment and runtime-management surface.

It should own:

- install / uninstall runtime components
- install / uninstall agents
- path policy and storage visibility
- update, repair, and integrity checks
- cleanup of old residues
- platform-specific deployment actions
- bootstrap of local, remote, and distributed runtime shapes

It should not own:

- day-to-day workflow authoring
- project editing
- solver-specific modeling UX

`Installer` is the system deployment plane, not the engineering work surface.

### `Runtime / Agent`

`runtime` and `agent` layers are execution layers.

They should own:

- protocol-described capabilities
- job execution
- data-plane behavior
- runtime state and heartbeat
- operator execution
- orchestration-facing or mesh-facing control contracts

They should not own:

- frontend layout assumptions
- Hub navigation assumptions
- Workbench component structure
- Installer UX assumptions

The runtime must be usable without inheriting the frontend's internal shape.

For the stricter runtime-side split between Rust agents and the Elixir control
plane, see [agent-orchestrator-boundary.md](agent-orchestrator-boundary.md).
For the headless caller and direct-mesh contract, see
[headless-agent-contract.md](headless-agent-contract.md).

## GUI / Backend Service Separation

The GUI is a client surface, not the owner of the backend runtime.

For a local installation, start/stop/restart use the shared native lifecycle
controller with OS-backed serialization and process-incarnation ownership.
Quitting a GUI does not stop background computation, and an occupied port alone
never authorizes adoption or termination. Detailed state paths, scoped controls,
legacy-PID upgrade precautions, and recovery limits are documented in
[Runtime Modes: Local Lifecycle](book-ch04-runtime-modes.html#local-lifecycle).

This means Workbench and Hub must not assume that the control plane, mesh
gateway, or agent-compatible service is co-located with the WebView process.
They may use same-origin APIs as the default developer layout, but that is only
one deployment topology.

The frontend API layer therefore resolves backend targets through a transport
adapter:

- default: same-origin `/api/...`
- deployment default: `NEXT_PUBLIC_KYUUBIKI_API_BASE_URL`
- persisted override: `kyuubiki-workbench-api-base-url`
- temporary override: `?kyuubikiApiBaseUrl=...` or `?apiBaseUrl=...`

Workbench exposes the persisted override in `System / Settings / Routing` so
the active GUI-to-backend binding is visible instead of hidden in code.

All of those paths still speak the same public HTTP contract. A GUI can point at
an orchestrator, a mesh gateway, or another compatible service, and a headless
SDK can use the same routes without importing GUI internals.

GUI surfaces publish their runtime-facing capability expectations through
[`schemas/gui-runtime-capability-manifest.schema.json`](../schemas/gui-runtime-capability-manifest.schema.json).
The reference manifest is
[`schemas/examples.gui-runtime-capability-manifest.json`](../schemas/examples.gui-runtime-capability-manifest.json)
and uses `kyuubiki.gui-runtime-capability-manifest/v1`.
Product manifests live under
[`config/gui-runtime-capabilities`](../config/gui-runtime-capabilities).

That manifest records:

- which product-owned surface is speaking (`Hub`, `Workbench`, `Installer`,
  browser WebView, or mobile WebView)
- which runtime target kinds it can bind to (`orchestra`, `agent`, `mesh`,
  `direct_runtime`, `installer_runtime`, or `offline_bundle`)
- whether a surface is only binding to a runtime or is allowed to host/manage
  one; those are intentionally different capabilities
- whether each binding has headless SDK parity
- whether the same binding is safe for mobile WebView control clients
- which credential surface is allowed for that binding
- which degraded modes remain legal when no compatible runtime is reachable

The manifest is intentionally not an implementation registry. It is the
GUI-side capability contract that lets a surface choose a backend without
embedding backend topology in React, Tauri, or mobile WebView code.
GUI code should select bindings by declared capability such as
`workflow.submit`, `solver.submit`, or `result.chunk.read`; component code
should not branch directly on `orchestra`, `mesh`, or `installer_runtime`
unless it is implementing the shared binding adapter itself.

The browser-side API client must stay thin:

- `apps/frontend/src/lib/api/core.ts` owns request transport, timeout, response
  parsing, default backend target resolution, and injectable
  `WorkbenchApiRequestContext` request wiring
- `apps/frontend/src/lib/api/auth-context.ts` owns GUI runtime-mode and
  in-memory secret projection into governed auth headers
- `apps/frontend/src/lib/api/backend-target.ts` owns GUI-to-backend target
  selection and validation
- `apps/frontend/src/lib/api/*-types.ts` files own public data contracts for
  project storage, runtime/agent state, and result/security payloads
- [Study types](../apps/frontend/src/lib/api/study-types.ts) describe a study or
  durable execution handle without importing the client that runs it. The
  [gateway](../apps/frontend/src/lib/runtime-gateway/direct-mesh-study-contract.ts)
  still owns RPC method selection and input normalization.
- [Headless handoff types](../apps/frontend/src/lib/api/headless-handoff-types.ts)
  describe batches, dispatch plans, overrides and receipts. Both the compiler
  and HTTP client consume this contract; neither is an entry point to the other.
- `apps/frontend/src/lib/api/index.ts` is an export facade only; API clients
  inside `lib/api` should import concrete contract files instead of importing
  the facade back into themselves
- `apps/frontend/src/lib/workbench/workbench-secrets.ts` owns per-page
  in-memory operator secrets
- Workbench helpers, model import/export code, and UI components must not be
  required just to construct a backend request

That split keeps the TypeScript API client usable in tests, WebView shells, and
future adapter layers without dragging the whole Workbench UI graph with it.
Non-default shells should provide their own request context instead of changing
the transport core.
- `apps/frontend/src/lib/api/runtime-client.ts` exposes
  `createRuntimeApiClient(request)` so runtime/workflow/status callers can keep
  the same API shape while using a shell-specific request context
- `apps/frontend/src/lib/api/security-results-client.ts` exposes
  `createSecurityResultsApiClient({ requestJson, requestText })` so security,
  export, and result-chunk callers can share the same injectable transport
  shape without importing UI code
- `apps/frontend/src/lib/api/project-client.ts` exposes
  `createProjectApiClient(request)` so project, model, and model-version
  persistence can use the same replaceable transport boundary as remote GUI and
  headless callers
- `apps/frontend/src/lib/api/headless-results-client.ts` exposes
  `createHeadlessResultsApiClient(request)` for headless result-record fetches
  that should not depend on Workbench component state
- `apps/frontend/src/lib/api/headless-handoff-client.ts` exposes
  `createHeadlessHandoffApiClient(request)` for orchestra handoff submit,
  status, history, and snapshot reads
- Workbench backend-service bindings use the runtime client instance
  (`defaultRuntimeApiClient` by default) instead of importing individual runtime
  request functions, so an alternate shell can swap the client composition point
- `apps/frontend/src/lib/workbench/backend-service-composer.ts` is the default
  composition point for runtime-backed Workbench services; alternate shells
  should create their service set from supplied runtime and result/security
  client instances

Workflow execution has one additional seam:

- `apps/frontend/src/lib/workbench/workflow-backend-service-core.ts` defines the
  GUI-facing workflow backend service contract and pure factory
- `apps/frontend/src/lib/workbench/workflow-backend-service.ts` binds that
  contract to the default orchestrated HTTP API implementation
- `apps/frontend/src/components/workbench/workflow/workbench-workflow-controller.ts`
  consumes the service contract instead of importing HTTP runtime clients
  directly

That seam is where future direct-mesh, mobile WebView, mock, or SDK-aligned
workflow backends should attach. UI components own interaction state and run
presentation; backend service implementations own catalog fetch, job submit,
and job polling transport.

Study execution uses the same backend-service boundary:

- `apps/frontend/src/lib/workbench/study-run-backend-service-core.ts` defines
  the GUI-facing study run contract, direct-mesh/orchestrated routing, and job
  polling seam
- `apps/frontend/src/lib/workbench/study-run-backend-service.ts` binds that
  contract to the existing FEM HTTP submitters, direct-mesh solver endpoint,
  and FEM input payload resolvers
- `apps/frontend/src/components/workbench/workbench-run-controller.ts`
  consumes the service contract and keeps only UI state, precheck messaging,
  result display, and polling presentation logic

This prevents React controllers from becoming the only way to run a solver.
Headless SDKs, mobile WebView clients, and future mesh adapters can share the
same backend intent contract without importing Workbench component structure.

Job history and cancellation also sit behind a backend service:

- `apps/frontend/src/lib/workbench/job-history-backend-service-core.ts`
  defines the GUI-facing history and cancellation contract
- `apps/frontend/src/lib/workbench/job-history-backend-service.ts` binds that
  contract to the default HTTP job history and cancellation APIs
- `apps/frontend/src/components/workbench/workbench-job-history-controller.ts`
  consumes the service contract instead of importing job runtime clients

This keeps job administration usable from desktop GUI, mobile remote GUI, and
headless callers without requiring a React hook to own the transport.

Workbench administrative job/result editing has its own data boundary:

- `apps/frontend/src/lib/workbench/admin-data-backend-service-core.ts`
  defines the GUI-facing job/result administration contract
- `apps/frontend/src/lib/workbench/admin-data-backend-service.ts` binds that
  contract to the default HTTP job status/update/delete and result
  list/update/delete APIs
- primary action and admin-result controllers consume the service contract for
  history job open, job metadata edits, job deletion, result refresh, result
  edits, and result deletion

This keeps operator-facing administration usable without coupling Workbench
buttons directly to one WebView-local HTTP client. A remote GUI, test harness,
or headless adapter can provide the same job/result contract while preserving
the UI workflow. Project bundle export also reads completed job results through
this service, so portable project snapshots do not need a separate UI-only job
status client.

Security event read/write paths follow the same boundary:

- `apps/frontend/src/lib/workbench/security-event-backend-service-core.ts`
  defines the GUI-facing security event read/write contract
- `apps/frontend/src/lib/workbench/security-event-backend-service.ts` binds the
  contract to the default HTTP security event APIs
- data refresh and assistant audit controllers consume the service contract
  instead of importing security event runtime clients directly

This lets safety telemetry work across desktop GUI, mobile remote GUI, and
headless orchestrated callers while keeping local audit fallback behavior in
the UI layer.

Project library paths are also backend-service owned:

- `apps/frontend/src/lib/workbench/project-library-backend-service-core.ts`
  defines the GUI-facing project, model, and model-version CRUD contract
- `apps/frontend/src/lib/workbench/project-library-backend-service.ts` binds
  that contract to the default `ProjectApiClient`
- `apps/frontend/src/components/workbench/workbench.tsx` receives project
  actions from the project library backend service instead of importing project
  HTTP API functions directly
- data refresh controllers consume the service contract instead of importing
  project runtime clients directly
- project storage controllers consume the same service for bundle export
  details, project creation/update/delete, model save/delete, and model-version
  create/rename/delete
- script project/model automation consumes the same service so WASM Python,
  assistant plans, and recorded DSL actions cannot bypass the project library
  backend boundary

This stops the main Workbench project library path from threading raw backend
functions through component composition. Remaining project/model adapters should
converge on this service instead of growing parallel backend bindings.

Result inspection follows the same pattern:

- `apps/frontend/src/lib/workbench/result-backend-service-core.ts` defines the
  GUI-facing result chunk service contract and pure factory
- `apps/frontend/src/lib/workbench/result-backend-service.ts` binds that
  contract to the default orchestrated and direct-mesh HTTP chunk APIs
- result viewport controllers consume a result service and cache by backend id
  rather than hard-coding result URL families in viewport logic

This keeps large-result virtualization reusable across orchestra, direct mesh,
mobile remote backends, and tests.

Runtime status refresh also sits behind a service seam:

- `apps/frontend/src/lib/workbench/runtime-status-backend-service-core.ts`
  defines the GUI-facing runtime status snapshot contract and pure factory
- `apps/frontend/src/lib/workbench/runtime-status-backend-service.ts` binds the
  contract to orchestrated health/agent APIs and direct-mesh agent discovery
- data refresh controllers consume runtime snapshots instead of manually
  merging registry leases or synthesizing direct-mesh health inside UI code

This keeps health, agent, lease, and mesh discovery logic reusable across Hub,
Workbench, mobile remote-control clients, and tests.

The boundary rule is strict:

- UI state may describe intent, selected runtime target, and project context
- backend services own execution, scheduling, mesh membership, and agent state
- SDKs call backend contracts directly rather than driving Workbench controls
- no backend service may require Workbench component structure to be present

## Workbench and headless exchange

The UI, Lese and the Rust SDK do not call one another's controls. They exchange
the submitted job and its receipt. Paths below are relative to
`apps/frontend/src/`.

- `lib/workbench/study-request.ts` and `study-exchange.ts` own draft identity,
  receipt checks and readback. Manual transfer and the Lese adapter open the
  same exchange. A receipt is a claim, not authority to publish: read the job
  and result from the current backend, preview, then recheck before display.
  A followed editor cannot grant a second publisher.
- `lib/workbench/headless-execution-core.ts` binds the required client methods
  for the whole batch before the first write. A partial host never borrows
  missing operations from the browser. This is not a distributed transaction:
  losing the target after submission stops further work, not the remote job.
  Reconcile a pending write rather than automatically resubmitting it.
- `lib/workbench/headless-workflow-backend-service-core.ts` composes injected
  clients and validates returned handoff identities. Its browser adapter in
  `headless-workflow-backend-service.ts` supplies the real clients and captures
  the active connection. Panels receive this service
  and document operations from `components/workbench/workbench-controller-services.ts`.
  Governance snapshots describe configured credentials with booleans, not
  token values.
- `components/workbench/workbench-headless-handoff-controller.ts` owns row
  selection and refresh ordering. A late response cannot select another row.
  Closing the owner during discovery prevents submission; closing it after
  dispatch does not revoke the remote task.
- `lib/workbench/documents.ts` carries text, filenames and cancellation. The
  browser picker and downloads live in `components/workbench/workbench-file-helpers.ts`.
  A missing operation hides its controls. A cancelled chooser or declined save
  is not a successful transfer. A browser reports `download-requested`, not
  a confirmed save. Only a host that confirms the write can report `saved`.
  Before dispatch, cancelling releases the proposed name. After dispatch,
  the same document port keeps it busy until the host replies, even when the
  panel closes. Another file or review action remains available. This is not
  a disk lock, cross-process recovery or proof of a successful save.
  Dispatch preferences belong to one handoff
  and must still name a candidate for the same step.

Run `node tests/integration/workbench-study-transfer-live.mjs` from the repo
root after building the frontend and test runtime. It closes the original page,
solves once through the SDK, reopens Workbench, checks stale/cancelled receipts,
then reads the same result through a two-step imported workflow. It asserts the
job count and observed Agent starts rather than inferring success from the UI.

### Composite workflow sessions

For a [segmented graph](tutorial-headless-rust.html#study-session), the
[v1 receipt](../schemas/study-session.schema.json) identifies one job on the
original Orchestra. Unlike a draft transfer, opening it cannot submit a new
graph. The [Workbench client](../apps/frontend/src/lib/workbench/study-session.ts)
and the [Rust SDK client](../sdks/rust/src/study_session/client.rs) use the
same three operations:

| Operation | What changes |
| --- | --- |
| Start with a fresh, previously recorded ID | One job receives the graph, inputs and first stop. Only replay-safe workflows qualify. |
| Read by ID | Nothing. Compare the receipt with the connected service. If a write lost its reply, reconcile here before any further action. |
| Advance a reviewed pause | One caller can claim the matching revision and execution digest. The next segment starts at the actual number of resolved nodes, including conditional skips. |

Only Orchestra stores the scheduler cursor and intermediate artifacts. It
drains parallel solves together and commits the pause and checkpoint in the
same transaction. Ordinary progress cannot resume or cancel a parked job.
The controller label records the source of a segment, not permission to act.
The host supplies a fresh connection and authority; closing it stops only its
local observer. At completion the receiving client checks the ordered node
outcomes against the original job before exposing results.

| Concern | Where it belongs |
| --- | --- |
| Shape and identity | [Workbench receipt rules](../apps/frontend/src/lib/workbench/study-session-receipt.ts) and [Rust value types](../sdks/rust/src/study_session.rs) validate data without a connection. Matching revisions alone do not establish matching history. |
| Observation | Each client owns its transport and waiting policy. Workbench validates every response before reusing an unchanged running snapshot. An interrupted wait or exhausted poll budget does not cancel the job. |
| Human review | The [desk](../apps/frontend/src/lib/workbench/study-session-desk.ts) owns the current review, draft and file actions. The [panel](../apps/frontend/src/components/workbench/workbench-study-session.tsx) mounts long histories only while open. Collapsing them does not discard the review or change the next stop. |

The [wire operations](workflow-graph.md#continue-one-graph-across-clients)
use the original service's read and write policies independently. A receiver
must record the imported ID before its first write too. A lost response or
conflicting revision calls for **Check ID**, never an automatic second POST.

Workbench snapshots the draft at **Use current draft** and keeps its own copy
of each reviewed receipt. Cancelling a picker or rejecting malformed local
JSON preserves the review and its chosen stop. A changed service revision or
lost workspace ownership invalidates the review instead. The Rust example's
offline `--check` reads a file without a service; it cannot certify that a
revision is still current.

The [live regression](../tests/integration/workbench-study-session-live.mjs)
restarts an isolated service on the same database. It compares each graph
with an uninterrupted run, including the Agent start counts and the complete
node trace except elapsed time. The [December 28 comparison](../reports/tensor-recalibration-20261228.md)
uses a development browser and the Rust SDK, not an installed WebView.
The [December 29 follow-up](../reports/study-session-decoupling-20261229.md)
separates local timing samples from execution and handoff checks.
This is not a guarantee of exactly-once
external effects during a mid-solve crash or of migration across databases.

### What survives changing hosts?

| Lifetime | Owner | What a new host receives |
| --- | --- | --- |
| Project records | Project service, Lese assets and job history | Saved versions, scripts and receipts, after independent readback. A Hub bookmark is only a locator. |
| Composite job | Orchestra and its recovery store | A portable, revisioned receipt. The checkpoint stays on the service, not in the file. |
| Editor attachment | `project-context.ts` around `project-binding.ts` | Within a session, the committed project/model/version IDs. Drafts, pending loads, subscriptions and the right to apply an old response do not transfer. |
| File operation | `documents.ts`, per document port and proposed filename | Reopening a panel on that port can see a pending write. A different port does not inherit its reservations or the ability to confirm the new draft from the old reply. |
| Automation approval | `study-control.ts` | Nothing. A new runner must acquire its own approval. Pausing, hiding and manual takeover do not cancel jobs already sent. |
| Host resources | `editor-study-host.ts`, `editor-study-port.ts` and `harness-host.ts` | Nothing. The host provides the current editor, clock, endpoint, message channel and storage clients. Detaching closes the local control path, not the project. |

The [changed-goal design](book-ch03-architecture-boundaries.html#changed-goal)
distinguishes continuing within an effective delegation from transferring
that authority to someone else. A new runner does not inherit approval from
the project file. In particular, opening the right record and receiving
permission to act on it are two different decisions.

For the [three-trial handoff](tutorial-first-research.html#optical-cold-handoff),
Hub can use its local index or accept an explicit `projectId#digest` in Advanced.
Both hosts must already have access to the same project library. The reference
does not select an endpoint, carry credentials, or copy the project. Workbench
checks the script snapshot, versions, jobs, results and unresolved saves before
requesting a new plan. Reading a checkpoint never executes its scripts.

Two readers can both reach planning. Only the winner of the revision-checked
claim can submit a continuation. This prevents duplicate continuation jobs,
not duplicate planning costs. A missing acknowledgement or changed head
requires reconciliation; an old reference is not a general retry button.
If the editor is replaced while waiting for a plan, its visit disconnects
without waiting for the planner. Before the claim is written, the saved
checkpoint is still available to a separately approved visit. This does
not mean a provider cancelled or refunded a pending request.

Workbench acknowledges a claim only after checking the saved revision,
the project and the retained inventory. A matching receipt retires that
exact Hub shortcut even if the user just pressed Stop. This receipt cannot
authorize a new action. When the write reply is missing, Hub keeps the
reference for reconciliation, not as proof that it is safe to try again.

The [optional review](tutorial-first-research.html#optical-limit-review) runs
after Workbench has verified the saved rows, before calling the new planner.
Changing one explicit upper bound reclassifies the same numeric readings.
It does not edit the model inputs or increase the call or solve allowance.
Workbench and Hub check the effective request. A proposal to select a row
outside the new limits is not a result. A planner can also finish from
existing readings when those already cover the requested comparison. A
standalone minimum such as `Run at least 6 trials.` or `至少完成 6 组试算。`
counts verified rows, including restored ones. It never increases the grant.
This is not evidence that the planner covered arbitrary combinations of inputs.
Do not infer the number of solves from a list of dimensions or load cases.
An explicit `both load cases` requires two distinct loads on the selected
design, even without a numeric upper bound. A second design, a label change
or renumbered joints do not count as the second load. This is a coverage
floor, not proof that the two loads have the values the user intended.
For the same supports, geometry and member properties, imposed temperature
changes, prescribed temperatures and section temperature gradients are
load cases. Moving a temperature constraint changes the design. Changing an
unused temperature on a free node does not create a second case. A failing
case cannot be hidden by selecting a different row for that design when
the brief requires all load cases to pass.

For a new blank study, the editor advertises `selectionChecks` before Hub
sends the grant. Workbench receives the checked numeric limits, coverage
requirements and supported objective, not the free-form prompt. It compares
its own readings before switching trials or saying it finished. If the editor
cannot check the selection, the initial planning request may already have
been sent, but no project should be created. For resume, only the independently
read project and confirmed amendment supply the comparison rules.

With the same isolated services and pinned Lese build as the
[cold handoff](tutorial-pwdt-automation.html#leselang-compatibility), run
`node tests/integration/hub-harness-live.mjs spatial-earlier selection-obsolete-choice legacy-hub`.
In the second case, check the `decision` object in the local receipt:
the editor must reject the wrong final trial **before** a completion reply.
The last case omits the initial rules and checks the visible explanation
as well as zero project writes. Do not use these fixture results to report
that mixed installed versions or a cloud model passed.

In the same harness, run `selection-other selection-peer selection-late-result`.
These change a single member value in the **read response**, without changing
the saved jobs, IDs or summary metrics. Workbench checks all trial results
before selection and again after awaiting a selection observation. A difference
blocks completion, names the affected trial and clears only a conflicting
display. On an archive check it also compares the bundle's result bodies by
job ID against the verified editor records. These are point-in-time reads,
not a lock on future edits or an atomic snapshot of every job.

The offline HTML embeds the same JSON as the report. In new reports,
`readout.selectionRules` contains the recognized limits, load scope, trial
floor and objective. If the operator revised a limit, `readout.limitChange`
retains the old and new values. Neither field is a free-form request, a
resume token or authority to repeat a job. Do not infer omitted criteria
from older documents. Only shorten a reading if it stays on the same side
of every displayed threshold, including equality.

For an explicit member-volume goal, such as `Minimize member volume.`,
Hub, Workbench and the report writer reject a feasible choice when a
verified feasible row uses less volume for the same tool and applied loads.
Compare unrounded lengths times areas, not displayed digits. Under a load
sweep the competing design must cover the same load set and pass every
checked case. Equal volumes are not broken by trial order. This is a minimum
over measured alternatives, not a mass calculation or a global optimum.

Changing a saved upper bound must leave all other recognized requirements
unchanged. A decimal inside a conditional preference does not start a new
instruction. Compare `spatial-conditional` with `spatial-volume` in the live
Hub probe: a conditional price clause is not an unconditional instruction
to rank volume. The host checks the stated displacement bound in both
cases. It neither obtains a price nor verifies the conditional cost preference.

When the saved minimum requires more trials, the next planner needs at
least one call to author the drivers, one per missing trial, and one to
finish. Hub checks the remaining allowance before that first call. A
six-trial request restored at three therefore needs at least five calls.
This is a lower bound, not a guarantee: a rejected draft can spend a call.
After a rejected draft, Hub checks again before requesting a correction.
An accepted driver no longer costs a turn. The rejected draft still does.
If no additional trial is required, two calls suffice to resume from
three readings: one for new drivers and one for the decision. The ledger
can retain four first-visit calls plus one correction each. Nine first-visit
calls are invalid. The ordinary ten-call check covers the saved first visit
and the current continuation. A failed visit before the claim can consume
a request without changing the project. Hub records the highest reserved
ordinal per reference locally before dispatch and rejects a reused ordinal.
That counter is not in the portable bookmark, and an older client or another
profile may have no such record. **Reconcile attempts before approving again**;
an allowance is not a billing ledger.
See the [installed repeat](../reports/installed-optical-cold-resume-3106.md#30-december-repeat).

**[Final choice only](tutorial-first-research.html#optical-final-choice)**
is a separate one-call approval, not a larger allowance for ordinary
planning. It accepts revision 5 only: the original six programs, a resume
claim, two drivers and three proposal/receipt pairs. Both hosts verify the
original reference and the full 15-program digest. Workbench also checks
all six current versions, inputs, jobs, result bodies and pending saves.
No edit, driver authoring, correction turn or solve is permitted. The
operator must account for 8–11 prior attempts, at least the archived count
plus four and no fewer than the locally reserved total.

Before contacting the model, Workbench appends a unique
`Study-decision.lese` reservation at revision 6. Only its confirmed owner
may use that call. There is no automatic retry on a lost reply. The selected
job must be observed even when it was already on screen. Only a confirmed
revision 7 containing the final Lese program and completion receipt enables
export. Reports retain the original call ordinals and the last ordinal;
intervening attempts without individual receipts are counted, not fabricated.
Neither revision 6 nor 7 can be reopened as a pending decision.

A matching service advertises `lese_append_heads`. The first archive uses
`expected_heads` at revision zero. A continuation sends `append_heads`:
the service checks the script revision, the retained scripts and bindings
as a prefix, and every referenced model's current version in the same
write. A missing capability must not fall back to a revision-only save.
The editor rechecks the active archive before selecting a result; a stale
answer must not even change the visible selection.
On exit, outstanding archive reads are cancelled. A submitted script update
may still commit. The old view cannot adopt its acknowledgement or declare
the task complete after another editor replaces it.

The same control boundary is used by the standalone field, stand and truss
visits. Each has its own entry conditions and deadline. A local visit does not
inherit a Hub approval, even when both clients use the same project library.

Run `KYUUBIKI_COLD_PROBE=portable node tests/integration/hub-harness-cold-resume.mjs`
with the desktop test prerequisites to exercise another empty Hub profile.
After restarting services, the same test runs the archive reader without a
browser, with a GET-only connection to the test library. It compares job IDs
against the independent audit, checks that neither Agent started work, and
rejects the consumed reference after the GUI finishes. See `reader.json` and
`reader-reused.json` in the run's evidence directory. This is a reader test,
not a second writer or a new CLI.

With `limit-volume`, compare the original receipts with independently
delivered copies before resuming. The GET-only reader accepts reordered
tables, but rejects a different load, member force, owning project, nodal
reading or study kind (`reader-copies.json`). The Workbench also reads the
current model separately. Even when the model ID and version match, its
payload must agree with the verified trial. See `head-contents.json`,
`bundle-version.json` and `bundle-result.json`: each identifies the
disputed trial, with zero new calls and writes. Returning home and pasting
the same reference must not start another approval in that session.

When a reference is no longer usable, Hub shows **Review only** and the
reason on the home screen, even with Advanced closed. Pasting that exact
reference again or pressing Enter does not clear the restriction. Review
the original project in Workbench. A different project is not blocked;
cancelling a review before a claim does not consume the checkpoint. This
is a session hint, not a lock: a fresh Hub still checks the project.

An intact new visit checks all six trials. With `limit-finish`, the three
retained readings suffice; there must be no new solve.

After a successful visit the test writes the independent job, input and
result rows to `audit.json` alongside a fingerprint of the checked report.
To verify a separately rendered Hub HTML export, place `harness-study.html`
beside that run's `report.json` and `audit.json`. With `DEV_EVIDENCE_DIR`
pointing to the parent of the run (defaults to `outputs`), run
`node tests/integration/hub-harness-reopen.mjs cold-resume-XXXXXX` using
the actual folder name. For a differently named export, add
`-- harness-comparison.html` after the folder name. The verifier creates a
new receipt and does not overwrite a previous one. Reopening compares the
visible labels, values and notes, the embedded record and the observed
trials without an active project service. The verification receipt states
what it checked:

- `confirmed-project`: the separately observed project conclusion, ordered
  public receipt digests, limits and visible selection scope agree.
- `submitted-report`: the submitted export is available, but no independent
  comparison record was collected by this fixture.
- `not-observed`: no archived comparison was observed. A claimed amendment
  without evidence, or an incomplete observed checkpoint, fails verification.

For an installed visit, use the native observer's directory and snapshot:
`node tests/integration/hub-harness-reopen.mjs outputs/native-harness-XXXXXX readback-N harness-study.html harness-study.json`.
The optional last argument checks the separate JSON against the embedded
document in addition to the project readback. A paired verification writes
its own receipt and full-page image without replacing HTML-only evidence.

This is not authentication of an export's origin or a test of the native
save dialog.

Use `race` for two contenders, `lost-claim` or `lost-solve` for missing replies,
`detached-planning` for a replaced editor before the first continuation write,
or `detached` to retire the editor after the last write but before confirmation.
This uses local services and planner/IPC fixtures, not a mobile deployment.

To check takeover just after a claim, use `claimed-take` in Workbench.
`claim-stop` and `claim-stopped` press Stop in Hub immediately before and
after delivery of the same receipt, respectively. Each checks three
unchanged jobs, no new Agent starts and rejection of the consumed reference.
`lost-claim` separately drops the write response; Hub must not invent a
receipt in that case.

With `KYUUBIKI_COLD_PROBE=pre-checkpoint-transport`, the fourth model
request loses its response after two verified trials. Hub shows the
project ID and checked count alongside the delivery warning. Use **Open
existing project in Workbench** to select that project, not to load a
historical model. Selection requires a matching Workbench receipt. A
different active model, project text draft or change during lookup can
block a switch. Check the editor first; nothing is saved on your behalf.

The probe starts the regular editor on a second, empty project. Compare
`before.json` (including `review.before`, `review.selected` and the visible
job IDs) with `retained.json` after restart. The two saved jobs must match
their original versions, inputs and readings, not merely the set of IDs.
The probe first checks that selecting the project alone reads no result.
It then opens the latest job explicitly, returns to Results and opens the
other job by ID. Compare `review.opened` with the exported versions and
element stresses in Pa. The display is rounded; the result read is not.
There must be zero new Agent starts after restart. Reconcile provider usage
separately; returning to the request is not a resume operation.
There is no third-trial checkpoint, no automatic retry and no final report.
The provider and desktop IPC are fixtures, not a cloud billing test.

With `KYUUBIKI_COLD_PROBE=resume-budget`, two corrected proposals spend
six calls by trial three. After restart the new visit verifies all three
jobs and versions, but four remaining calls cannot finish this request.
Compare `resume-budget.json` (zero new calls and writes) with
`retained.json` (same project, zero new Agent starts). The saved reference
is not consumed. Hub marks this reference **Review only** for the current
window, including when pasted. Only the project ID and digest persist in
the bookmark list. Local call ordinals and a pending-decision hint are
separate from the bookmark. A cold visit must verify the archive again. This checks
the study's call allowance, not provider credit.
The two budget failure probes keep manual project review separate
from the study. A wrong ID, missing project or unavailable library must
not produce a selection confirmation or replace the original failure.

Two controls start with exactly five calls left. `exact-budget` finishes
three new trials and the final selection. In `repair-budget` the planner
authors drivers but fails its first trial proposal. Four more calls would
be required, so Hub sends no correction with only three left. The original
three jobs remain unchanged.
`finish-budget` repairs the initial driver pair and each of the three
trials once. A fresh planner then uses the last two calls to select from
three saved results under the revised 0.47 mm limit, without another solve.

Three interruptions have distinct evidence. They use fixture model replies
and desktop IPC, not a live provider:

- `installer-unconfirmed`: one driver request, three restored trials, no
  new job or archive write. Review the matching project and account for
  the request outside the checkpoint. The negative reply does not identify
  the cause of the inspection failure.
- `finish-transport`: six trial receipts, 15 bound scripts, no decision.
  Workbench is viewing #6, not endorsing it. Hub must not offer a report.
- `lost-final`: the final write committed, but its acknowledgement was
  lost. The independent reader finds 17 scripts. The UI cannot claim
  either a confirmed decision or a failed write from that missing reply.

For the changed-limit checks use the same runner with the following probes:

- `limit`: take over without applying, then start a new visit. Tighten
  0.45 to 0.44 mm, reject an obsolete selection and finish the remaining trials.
- `limit-volume`: propose eligible trial 1 at 0.44 mm. Require
  `volume_not_minimum:1:4` before a viewport change or final append. Accept
  the corrected choice of 4, without repeating a solve.
- `limit-keep`: discard the edited threshold and finish under the original limit.
- `early`: reject finishing after three verified trials when six were requested.
- `limit-finish`: a separate three-trial request can finish after adjusting
  the limit to 0.47 mm without another solve. `limit-late` also releases a
  second window's outdated plan after completion and checks the selected IDs.
- `limit-conflict`: change a saved input during review, before planning.
- `limit-write`: change a saved input while the final append is in flight.
  The conflict must leave all three original jobs and scripts intact.

## Architectural Consequences

This split implies:

- `Hub` talks about workloads, targets, and surfaces
- `Workbench` talks about engineering tasks and workflows
- `Installer` talks about deployment, repair, update, storage, and cleanup
- runtimes and agents talk about capabilities, tasks, state, and protocols

So the frontend does not "contain" the runtime.

Instead:

- UI surfaces call stable APIs, RPC, manifests, and schemas
- runtimes expose protocol contracts
- agents remain replaceable execution peers

## Decoupling Rule

The most important decoupling rule is:

- frontends may select, observe, and command runtimes
- frontends must not define runtime architecture
- runtimes may describe capability and state
- runtimes must not depend on specific frontend implementation details

This applies equally to:

- browser workbench
- Hub desktop shell
- mobile WebView control clients
- installer GUI
- headless SDK callers
- orchestration services

## Mobile WebView Boundary

Mobile GUI support is a remote-control surface, not a runtime deployment mode.

iOS and Android WebViews may host Hub or Workbench UI, select a remote backend,
submit jobs, inspect workflow state, and observe agents through public APIs.
They must not host orchestra, run Rust agents, install runtimes, or assume that
`localhost` is the execution backend.

This makes the decoupling rule concrete: mobile support is possible because the
GUI calls stable backend contracts instead of embedding runtime ownership in the
frontend. See [mobile-gui-runtime-boundary.md](mobile-gui-runtime-boundary.md)
for the focused mobile contract.

## Monorepo Mapping

This product boundary maps into the repository like this:

- `apps/hub-gui`
  system entrypoint and global workload shell
- `apps/frontend`
  current browser workbench surface
- `apps/workbench-gui`
  native desktop shell for the workbench surface
- `apps/installer-gui`
  deployment and lifecycle management shell
- `apps/web`
  one control-plane runtime family
- `workers/rust`
  execution runtimes, agents, and solver data plane
- `sdks/*`
  peer interfaces for headless protocol-driven access

## Design Check

When deciding where something belongs, use this quick filter:

1. Is this about entering the system, switching workload context, or seeing the
   whole machine/runtime picture?
   Put it in `Hub`.
2. Is this about building, editing, or running an engineering workflow?
   Put it in `Workbench`.
3. Is this about install, deploy, repair, cleanup, update, or integrity?
   Put it in `Installer`.
4. Is this about execution capability, heartbeat, solve behavior, or protocol?
   Put it in `runtime / agent`.

If a feature seems to belong in two places, the usual answer is not to merge
the layers. The usual answer is to expose the same runtime capability through
different surfaces with different responsibilities.

For the practical do-not-cross checklist, see
[architecture-red-lines.md](architecture-red-lines.md).
