# Kyuubiki Elixir SDK

Headless Elixir SDK for Kyuubiki control-plane and solver-rpc protocols.

## Role

The Elixir SDK is the orchestration and workflow-composition line for
control-plane integrations, hot-iteration operator descriptions, and BEAM-side
automation. It shares the same headless contracts as the Rust and Python SDKs,
so orchestration code stays protocol-driven rather than GUI-driven.

## Reopening a model save

Use `KyuubikiSdk.ControlPlaneClient.create_project/2` and `create_model/3`
with a new `request_id` per write. Persist the intent and exact base before
`create_model_version(client, model_id, base_id, payload)`. A lost reply is
a reason to read `fetch_checkpoint(client, :version, model_id, request_id)`,
not to append again. For a model creation use `:model` and the project ID.
Require a committed receipt and match `fetch_model_version/2` to the project,
model and saved input before dispatch. Stop on unknown; a 409 requires
reconciling the newer revision. Use `fetch_project_bundle/2` for readback.

## Model collaboration

`KyuubikiSdk.ModelResearchBootstrap.inspect/3` performs the shared planning
preflight through a caller-owned resource resolver. It returns the selected SDK
entrypoints, missing project-relative resources, active hard rules, and stop
conditions. A passing report is still `none_preflight_only` and cannot approve
or dispatch work.
`KyuubikiSdk.ModelResearchBootstrap.build_plan/3` closes the next local step:
it accepts only an Elixir-bound readiness report and matching workflow session,
then returns the ordinary confirmation-aware plan without network access.

`KyuubikiSdk.ModelCollaboration` provides BEAM-native access to the shared
model session and proposal contracts. `build_request/3` projects constrained
OpenAI, OpenAI-compatible Chat, Anthropic, Gemini, or canonical tools;
`normalize_response/3` converts provider calls; and `build_plan/2` applies the
same payload checks, service/direct boundary, and confirmation gates as Rust
and Python.

Every entry point returns `{:ok, value}` or a structured
`{:error, %KyuubikiSdk.Error{}}`. The module deliberately owns no provider
client, model credentials, billing, or execution authority.

`KyuubikiSdk.ModelResearchExecution` closes the approved execution path. Its
`execute/4` function requires an exact digest-bound approval and a caller-owned
two-argument verifier before dispatching through `session_dispatcher/2`.
`KyuubikiSdk.ModelPlanApproval.build_request/1` provides the non-authoritative
review surface, while `compute_digest/1` binds the complete plan. The result
uses the same v2 completed/failed receipt contract as Rust and Python and
retains both the digest and partial failure evidence.

```elixir
auth = KyuubikiSdk.Auth.access_token("dev-token")
client = KyuubikiSdk.ControlPlaneClient.new("http://127.0.0.1:4000", auth: auth)
{:ok, health} = KyuubikiSdk.ControlPlaneClient.health(client)
{:ok, operators} = KyuubikiSdk.ControlPlaneClient.list_workflow_operators(client)
{:ok, structural_operators} = KyuubikiSdk.ControlPlaneClient.list_workflow_operators(client, domain: "structural", family: "solver")
{:ok, operator} = KyuubikiSdk.ControlPlaneClient.fetch_workflow_operator(client, "solver.truss_2d")
{:ok, workflow_descriptor} = KyuubikiSdk.ControlPlaneClient.fetch_workflow_catalog_workflow(client, "workflow.heat-to-thermo-quad-2d")

rpc = KyuubikiSdk.SolverRpcClient.new("127.0.0.1", 5001)
{:ok, descriptor} = KyuubikiSdk.SolverRpcClient.describe_agent(rpc)
{:ok, release} = KyuubikiSdk.SolverRpcClient.release_operator_package_job(rpc, "operator-job-42")
{:ok, modal} = KyuubikiSdk.SolverRpcClient.solve_modal_frame_2d(rpc, %{"nodes" => [], "elements" => []})
{:ok, nonlinear} = KyuubikiSdk.SolverRpcClient.solve_nonlinear_spring_1d(rpc, %{"nodes" => [], "elements" => []})
{:ok, contact} = KyuubikiSdk.SolverRpcClient.solve_contact_gap_1d(rpc, %{"nodes" => [], "elements" => [], "contacts" => []})

session =
  KyuubikiSdk.new_session(
    base_url: "http://127.0.0.1:4000",
    auth: auth,
    rpc_host: "127.0.0.1",
    rpc_port: 5001
  )

{:ok, submitted} = KyuubikiSdk.Session.submit_job(session, "truss_2d", %{"model" => %{}, "case" => %{}})
{:ok, bundle} = KyuubikiSdk.AgentClient.run_study(session, "truss_2d", %{"model" => %{}, "case" => %{}}, timeout: 60_000)
{:ok, nodes_page} = KyuubikiSdk.AgentClient.browse_result_chunks(session, bundle.terminal["job"]["job_id"], "nodes", offset: 0, limit: 250)
# Alternative to run_study, not a resume operation: each call submits once.
# Only status/result reads share the retry budget. Reconcile a missing submit
# receipt before starting a new call; never replay an uncertain write.
{:ok, retried} = KyuubikiSdk.AgentClient.run_study_with_retry(session, "truss_2d", %{"model" => %{}, "case" => %{}}, max_attempts: 3)
{:ok, workflow_run} = KyuubikiSdk.AgentClient.run_workflow_catalog(session, "workflow.heat-to-thermo-quad-2d", %{"thermal_case" => %{"loadcase" => "baseline"}}, timeout: 60_000)
workflow_runtime = workflow_run.workflow_runtime
material_envelope = KyuubikiSdk.material_study_envelope_catalog_request()
material_plan = KyuubikiSdk.material_study_execution_plan_example()
{:ok, material_envelope_job} =
  KyuubikiSdk.ControlPlaneClient.submit_workflow_catalog_job(
    client,
    material_envelope["workflow_id"],
    material_envelope["input_artifacts"]
  )
pages = Enum.take(KyuubikiSdk.AgentClient.stream_result_chunks(session, bundle.terminal["job"]["job_id"], "nodes", page_size: 250), 2)

dataset =
  KyuubikiSdk.workflow_dataset_contract(
    "dataset.demo/v1",
    "1.0.0",
    [KyuubikiSdk.workflow_dataset_value("thermal_case", "study_model", "json_object")]
  )

graph =
  KyuubikiSdk.workflow_graph(
    "workflow.demo",
    "Demo workflow",
    "1.0.0",
    ["input"],
    [
      KyuubikiSdk.workflow_node("input", "input", %{outputs: [KyuubikiSdk.workflow_port("case", "study_model/demo", %{dataset_value: "thermal_case"})]}),
      KyuubikiSdk.workflow_node("output", "output", %{inputs: [KyuubikiSdk.workflow_port("case", "study_model/demo", %{dataset_value: "thermal_case"})]})
    ],
    [KyuubikiSdk.workflow_edge("edge-1", "input", "case", "output", "case", "study_model/demo", %{dataset_value: "thermal_case"})],
    %{
      dataset_contract: dataset,
      defaults:
        KyuubikiSdk.workflow_defaults(%{
          cache_policy: "cached",
          orchestrated: false,
          dispatch_policy: "central_fetch",
          placement_tags: ["cpu"],
          required_capabilities: ["solver.thermal"]
        }),
      dispatch_policy: "central_fetch",
      operator_fetch_plan: [
        KyuubikiSdk.workflow_operator_fetch_entry("input", "input.demo", %{
          package_ref: "kyuubiki://operators/input.demo",
          version: "1.0.0",
          integrity: "sha256:demo",
          cache_scope: "agent"
        })
      ],
      placement_tags: ["mesh-enabled"],
      required_capabilities: ["artifact-cache"]
    }
  )
modal_graph = KyuubikiSdk.modal_frame_2d_workflow()
nonlinear_graph = KyuubikiSdk.nonlinear_spring_1d_workflow(%{orchestrated: false})
contact_graph = KyuubikiSdk.contact_gap_1d_workflow()

{:ok, output_manifest} = KyuubikiSdk.build_workflow_output_manifest(graph)
{:ok, validated_outputs} = KyuubikiSdk.validate_workflow_result_against_graph(graph, workflow_run.result)
{:ok, material_report} =
  KyuubikiSdk.build_material_report_from_payload("dielectric-screening", %{
    "result_payloads" => [
      %{"result" => %{"max_electric_field" => 42.0e6, "max_flux_density" => 1.2e-3}},
      %{"result" => %{"max_electric_field" => 38.0e6, "max_flux_density" => 3.3e-3}},
      %{"result" => %{"max_electric_field" => 48.0e6, "max_flux_density" => 0.9e-3}}
    ]
  })
{:ok, retained_bundle} = KyuubikiSdk.validate_material_research_bundle(bundle_payload)
```

Highlights:

- jobs/results/export CRUD on the control plane
- operator catalog listing, filtering, and descriptor fetch
- workflow catalog descriptor fetch plus auto graph resolution for catalog runs
- material envelope catalog workflow helper for BEAM automation clients
- expanded solve-kind coverage across structural, thermal,
  thermo-mechanical, electrostatic, modal, and nonlinear study families
- direct framed TCP solver-RPC access
- `KyuubikiSdk.Session` for submit/batch/wait flows
- `KyuubikiSdk.AgentClient` for run-study, workflow-run, and chunk-browse flows
- retry, failure classification, and chunk streaming helpers
- operator TaskIR failure receipt extraction for batch and agent recovery flows
- `KyuubikiSdk.Auth` and structured `KyuubikiSdk.Error`
- workflow contract validation and builder helpers
- advanced solver workflow templates for modal frame, nonlinear spring, and
  contact gap runs
- distributed workflow execution-hint fields for dispatch policy, operator fetch
  plan, placement tags, and required capabilities
- workflow output manifest and result validation helpers
- material-study catalog, headless result extraction, and report ranking helpers
- retained material research bundle validation for CI, notebooks, and agents,
  including real-solver authority, ranked evidence, quality-gate, confidence,
  and screening-readiness consistency checks
- shared material-study execution-plan contract helper for cross-SDK automation
- BEAM-friendly thin wrapper over the public protocol
- provider-neutral model proposal normalization and confirmation-gated planning
- verified cross-turn research frontiers that carry real submission job ids
  through wait and result-fetch proposals without copying full result payloads
- verified frontier-to-result validation reports that enforce graph/job
  identity, completed runtime state, optional screening-bundle evidence, and an
  explicit external-validation boundary

Example:

- Run from [run_study.exs](examples/run_study.exs)
- Material study execution plan example:
  [plan_material_study.exs](examples/plan_material_study.exs)
- Material envelope workflow example:
  [run_material_envelope.exs](examples/run_material_envelope.exs)
- Material report example:
  [run_material_report.exs](examples/run_material_report.exs)
- Material research bundle validation example:
  [validate_material_research_bundle.exs](examples/validate_material_research_bundle.exs)
- Advanced solver example: [run_advanced_solvers.exs](examples/run_advanced_solvers.exs)
- Typical invocation:
  `cd sdks/elixir && KYUUBIKI_BASE_URL=http://127.0.0.1:4000 mix run examples/run_study.exs`
- Material envelope invocation:
  `cd sdks/elixir && KYUUBIKI_BASE_URL=http://127.0.0.1:4000 mix run examples/run_material_envelope.exs`
- Material execution-plan invocation:
  `cd sdks/elixir && mix run examples/plan_material_study.exs`
- Material report invocation:
  `cd sdks/elixir && mix run examples/run_material_report.exs`
- Material research bundle invocation:
  `cd sdks/elixir && mix run examples/validate_material_research_bundle.exs`
- Validate a generated bundle:
  `cd sdks/elixir && mix run examples/validate_material_research_bundle.exs ../../tmp/material-research-bundle-composite.json`
- Smoke test:
  `cd sdks/elixir && mix test`
- Model collaboration test:
  `cd sdks/elixir && mix test test/model_collaboration_test.exs`
- Model research frontier test:
  `cd sdks/elixir && mix test test/model_research_frontier_test.exs`
- Model research validation test:
  `cd sdks/elixir && mix test test/model_research_validation_test.exs`
- Model research bootstrap preflight test:
  `cd sdks/elixir && mix test test/model_research_bootstrap_test.exs`
