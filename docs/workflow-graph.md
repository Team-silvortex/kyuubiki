# Workflow Graph

This document defines the intended multi-operator workflow model for
`daji 3.x`.

The target is closer to a shader-style graph than to a pile of disconnected
buttons:

- operators become nodes
- typed outputs connect to typed inputs
- intermediate artifacts become explicit
- execution state becomes inspectable

The first goal is not a full visual node editor.
The first goal is a stable workflow model that can run headlessly, survive
automation, and later gain a richer UI.

## Why this exists

Kyuubiki now has enough operator depth that useful work increasingly spans more
than one solve call.

Examples already visible in the product direction:

- `heat -> thermo_mechanical`
- `generate -> solve -> inspect -> export`
- `solve -> extract -> export`
- `library import -> inspect -> open`

Without a workflow model, these chains remain:

- hard-coded
- UI-specific
- difficult to validate end-to-end

## Core workflow concept

A workflow should be a typed graph of nodes and edges.

Each node is an operator invocation or workflow utility step.
Each edge passes a typed artifact from one node to another.

Minimum graph entities:

- `workflow`
  top-level graph descriptor
- `node`
  one operator or utility step
- `port`
  typed input/output attachment point
- `edge`
  typed connection between ports
- `artifact`
  persisted or ephemeral intermediate value
- `run`
  one execution of a graph

## Node kinds

The first useful node kinds are:

- `solve`
  direct study/operator execution
- `transform`
  convert one typed artifact into another
- `extract`
  derive smaller structured views from larger results
- `export`
  turn typed artifacts into user-facing deliverables
- `condition`
  optional branching or guard logic
- `input`
  explicit graph entrypoint
- `output`
  explicit graph exitpoint

`daji 3.x` should probably avoid a large branching/control-flow language
at first. Linear and lightly branched graphs are enough to start.

## Typed ports

Ports are the whole point.

Every edge should connect only compatible port types.

Examples of useful artifact types:

- `study_model/frame_3d`
- `study_model/thermal_frame_3d`
- `result/frame_3d`
- `result/heat_plane_quad_2d`
- `field/temperature`
- `field/stress`
- `report/table`
- `export/csv`
- `export/json`

This is how the system avoids “just trust me” wiring.

The graph now also has a first-class dataset-contract slot so that ports and
edges can refer to named cross-operator values, not only loose artifact-type
strings. That is the current line's ONNX-like layer:

- the graph still carries topology
- the dataset contract carries value semantics

The graph now also has a first-class execution-hint layer so that distributed
automation does not need to infer scheduling intent from hidden state:

- `dispatch_policy`
  graph-level execution mode hint such as `central_fetch` or `direct_mesh`
- `operator_fetch_plan`
  explicit operator package-fetch metadata per runnable node
- `placement_tags`
  graph-level or node-level placement intent
- `required_capabilities`
  graph-level or node-level runtime capability contract

See [workflow-dataset.md](workflow-dataset.md).

## First workflow targets

The earliest graphs should be small and high-value.

### `heat -> thermo_mechanical`

This is the clearest seed workflow.

1. solve heat operator
2. extract temperature field
3. map field into thermo-mechanical input
4. solve thermo-mechanical operator
5. expose structural result summary

This should become the reference workflow for:

- field projection
- intermediate artifact persistence
- bridge validation

The first headless reference runner now exists in the Rust engine for:

- `heat_plane_quad_2d -> bridge.temperature_field_to_thermo_quad_2d -> thermal_plane_quad_2d`
- `electrostatic_plane_quad_2d -> bridge.electrostatic_field_to_heat_quad_2d -> heat_plane_quad_2d -> bridge.temperature_field_to_thermo_quad_2d -> thermal_plane_quad_2d`
- `magnetostatic_plane_quad_2d -> bridge.magnetostatic_field_to_heat_quad_2d -> heat_plane_quad_2d -> bridge.temperature_field_to_thermo_quad_2d -> thermal_plane_quad_2d`

For the quad and triangle `bridge.temperature_field_to_thermo_*_2d` operators,
large structural seed meshes belong in a separate input artifact, not in node
configuration. Declare both `heat_result` and `seed_model` input ports; bind the
heat solve result to the first and a structural-model input node to the second.
Keep only the field-transfer `contract` in `config` (use `{}` for defaults).
Both inputs are retained in the bridge's dependency lineage in Rust and Orchestra.
Direct transform calls use `{"heat_result": ..., "seed_model": ...}` as their
payload. Missing inputs, extra envelope keys and simultaneous seed data in the
payload and configuration are rejected rather than resolved by precedence.

Legacy single-input bridges still accept the heat result directly and the seed
in `config.seed_model` or the legacy model-shaped configuration. Do not declare
a `seed_model` port for this legacy form. The 20,000-node JSON configuration
budget and the separate 500,000-node input-artifact budget are unchanged; the
new port is not permission to send unbounded data. Deploy the updated bridge
runtime before using two-input graphs with an older installed release.

That means this workflow is no longer only a UI direction:

- the graph shape has a portable schema
- the bridge step has a stable built-in operator identity
- the runtime can already execute the first linear reference path headlessly
- the runner is a contract demonstrator, not the only supported headless
  entrypoint

### Coupled workflow series

Coupled workflows are maintained as a series, not as one-off showcase graphs.
Every member uses the same five-stage contract: source solve, typed field bridge,
heat solve, temperature bridge, and target solve. The Rust headless API exposes a
typed request/result pair for each supported route, while the graph executor uses
the same built-in bridge identities. This gives scale testing one stable axis:
grow mesh size or batch count without changing artifact types or the bridge
semantics.

The initial series is intentionally quad-based so geometry alignment, field
projection, and thermal-stress transfer are directly comparable. Triangle and
additional multiphysics routes extend this family only by adding a new typed
source/bridge pair; they must not invent a separate workflow lifecycle.

For programmatic discovery and batch dispatch, the Rust engine also exposes
`supported_coupled_workflow_kinds()` and a tagged `CoupledWorkflowRequest` /
`CoupledWorkflowResult` envelope. This is the series-level API: clients can
queue mixed routes through one entrypoint while each route retains its typed
source and result contract.

The 3.0 composite-workflow floor is a 20-layer fan-out/fan-in topology. The
engine regression suite executes this 62-node graph and verifies end-to-end
artifact propagation. It proves graph expression and deterministic execution;
parallel scheduling remains an orchestration/runtime concern and is measured
separately.

Before submission, Rust callers can use `analyze_workflow_topology()` to obtain
`WorkflowTopologyProfile`: node and edge totals, dependency depth, parallel
width, and declared entry/output counts. Orchestra and other schedulers can use
these metrics to make capacity decisions without executing a workflow first.

The first generic executor layer now also exists for a small but real node set:

- `input`
- `solve`
- `transform`
- `extract`
- `output`

That executor now also supports a first export layer:

- `export.summary_json`
- `export.summary_csv`

That is enough to run both:

- `heat -> thermo_mechanical`
- `solve -> extract -> output`
- `solve -> extract -> export`

The orchestrator now exposes two workflow graph entrypoints:

- `POST /api/v1/workflows/graph/run`
  synchronous reference execution
- `POST /api/v1/workflows/graph/jobs`
  asynchronous job submission that reuses the standard
  `GET /api/v1/jobs/:job_id` polling path

The orchestrator now also exposes a first workflow catalog layer:

- `GET /api/v1/workflows/catalog`
  list built-in named workflows and their entry/output contracts
- `GET /api/v1/workflows/catalog/:workflow_id`
  inspect one named workflow descriptor including the backing graph
- `POST /api/v1/workflows/catalog/:workflow_id/jobs`
  submit a workflow job without embedding the full graph JSON in the client

The asynchronous job path now also exposes lightweight workflow runtime state
through the normal job/result payload:

- `current_node`
- `completed_nodes`
- `progress_events`

### `generate -> solve -> inspect -> export`

1. generate parametric model
2. solve selected operator
3. extract summary/result slices
4. export JSON or CSV

This is likely the best second workflow because it ties together generation,
runtime execution, and result handling.

### `solve -> extract -> export`

1. solve operator
2. extract hotspots or result table
3. export concise artifact

This is the simplest workflow and should become the easiest headless example.

## Built-in workflow catalog

The first built-in workflow descriptor was:

- `workflow.heat-to-thermo-quad-2d`

Its role is to make one reference multi-operator path discoverable and reusable
by Hub, Workbench, SDK callers, and automation without forcing every client to
ship the full graph inline.

The catalog now also contains a material envelope workflow:

- `workflow.material-study-envelope-ranking-json`

This workflow accepts material candidate rows, composes multi-domain material
envelopes, ranks feasible candidates, extracts a Pareto frontier, bundles the
decision payload, and exports JSON.

SDK clients should treat the catalog workflow as the default path:

- `material_study_envelope_catalog`
  uses `workflow_submit_catalog` and relies on the central workflow catalog.
- `material_study_envelope_ranking`
  uses `workflow_submit_graph` and carries an inline graph for offline or
  decentralized use.

This keeps the product path aligned with the operator-library rule: normal
agents fetch workflow and operator definitions from Orchestra, while offline
mesh-style execution can still carry a portable graph envelope.

## Workflow runtime contract

A workflow run should expose:

- `workflow_id`
- `run_id`
- `status`
  `queued`, `running`, `completed`, `failed`, `cancelled`
- `current_node`
- `completed_nodes`
- `artifacts`
- `progress_events`
- `failure`

This should feel familiar next to the current job runtime model.

## Continue one graph across clients

Use a [study session](tutorial-headless-rust.html#study-session) when the same
job must survive a change of client. A solver draft instead asks the SDK to
create a job. A Lese script describes actions; neither file is the scheduler
checkpoint. The [v1 contract](../schemas/study-session.schema.json) supports
replay-safe graphs on the **original Orchestra**, not transfers between stores.

| Action | Caller | Authoritative observation |
| --- | --- | --- |
| Start | Record a fresh 32-character lowercase hex ID before `POST /api/v1/study-sessions`. Send the graph, inputs and first cumulative stop. | The session ID is the job ID. A 202 accepts work; it does not prove completion. |
| Review | Use `GET /api/v1/study-sessions/{id}` with the receiver's own access. Compare the entire receipt, including project, optional model version, envelope, revision and node outcomes. | Reading never claims a segment. If the reply to a write was lost, check the recorded ID, not a new job. |
| Continue | Only at a reviewed `paused` boundary, send `expected_revision`, `envelope_sha256`, controller and a later stop with the schema version to `POST /api/v1/study-sessions/{id}/advance`. | One caller can claim that revision. A conflict (409) requires a new read and review, not a retry with a guessed revision. |
| Finish | Read the original job independently and compare its identity and ordered node outcomes before showing or exporting results. | A completed graph accounts for every node, including conditional skips. A failed, cancelled or recovery-blocked job cannot be advanced. |

`stop_after` counts resolved nodes from the start. Orchestra drains an active
parallel batch, then commits the pause with the private checkpoint. For example,
the load ramp requests stops at 5 and 13 but returns 6 and 14 outcomes. Continue
from those actual counts, not the requested positions. The 27-node graph needs
four solver starts, not 27. If the last batch finishes the graph, the job is
**completed**, even if the requested stop was inside that batch. There is no
empty segment to claim. Revision counts accepted segments, not retries.

The [checkpoint reader](../apps/web/lib/kyuubiki_web/workflow_graph_checkpoint.ex)
checks the order of the recorded steps against the graph without invoking any
operators. A cursor that skips a pending node, a partial parallel batch or a
saved parallel limit that disagrees with the graph is not a valid handoff.
Clients cannot supply intermediate artifacts. A missing or inconsistent checkpoint cannot
be replaced by a new execution under the old receipt. See [ownership and
limits](app-runtime-boundaries.md#composite-workflow-sessions) and the
[two-graph comparison](../reports/tensor-recalibration-20261228.md).

## Caching and artifacts

The graph model should make intermediate artifacts explicit.

Each node run may produce:

- `ephemeral`
  used in-memory or for one run only
- `cached`
  safe to reuse if the same upstream inputs reappear
- `persisted`
  intentionally saved into project/workflow history

Run-result materialization is separate from node cache policy. Rust callers may
select `WorkflowArtifactProjection` through `run_workflow_graph_with_options`:

- `all`
  retain every artifact and preserve the existing `run_workflow_graph` result
- `outputs`
  retain only graph-declared output-node artifacts while releasing consumed
  intermediates after their last reader
- `none`
  return execution evidence without materializing artifacts in the final result

All three projections execute the same graph and preserve completed-node order,
node runs, progress, and artifact lineage. Projection controls the returned
payload footprint; it does not weaken execution evidence or change cache
semantics.

Useful first-class artifact metadata:

- `artifact_id`
- `producer_node`
- `artifact_type`
- `schema_ref`
- `created_at`
- `cache_key`
- `persistence_policy`

## Failure model

Workflow failure should be inspectable by node, not just by whole run.

Every failed run should say:

- which node failed
- which input artifact it consumed
- which operator/version was used
- whether downstream nodes were skipped or cancelled

This is one of the main reasons to prefer a real workflow model over chained UI
actions.

## Suggested storage shape

The graph should be storable as a portable project/workflow artifact.

Likely entities:

- `workflow_definition`
- `workflow_run`
- `workflow_node_run`
- `workflow_artifact`

This allows:

- replay
- comparison
- auditability
- CI-style regression workflows later

The first stable storage contract should live in:

- [workflow-graph.schema.json](../schemas/workflow-graph.schema.json)
- [examples.workflow-graph.json](../schemas/examples.workflow-graph.json)
- [workflow-dataset.schema.json](../schemas/workflow-dataset.schema.json)
- [examples.workflow-dataset.json](../schemas/examples.workflow-dataset.json)

## Suggested first headless API

Before a rich UI graph editor exists, the minimum useful API is:

- `create_workflow`
- `describe_workflow`
- `run_workflow`
- `get_workflow_run`
- `cancel_workflow_run`
- `list_workflow_artifacts`

This should be usable from:

- Rust tests
- Elixir orchestration
- SDK clients
- future Hub or Workbench workflow surfaces

## Relationship to the operator SDK

The workflow graph should not invent its own node contracts.

It should consume operator descriptors defined by:

- [operator-sdk.md](operator-sdk.md)

In short:

- operator SDK defines a node’s capabilities
- workflow graph defines how nodes connect and run together

The current execution-hint split is:

- graph-level fields
  broad orchestration intent and whole-run requirements
- `defaults`
  common node defaults for cache and placement/capability hints
- node-level fields
  precise per-node placement or capability overrides
- `operator_fetch_plan`
  concrete fetch provenance for operator binaries/packages

## 1.x delivery order

Suggested order for `daji 3.x`:

1. define operator descriptors and typed run contract
2. define minimal workflow schema
3. implement one headless linear workflow runner
4. ship `heat -> thermo_mechanical` as the first reference graph
5. add artifact caching and replay
6. only then design the richer graph UI

That order keeps Kyuubiki from building a beautiful graph editor on top of an
unclear execution model.
