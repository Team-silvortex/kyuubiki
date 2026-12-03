defmodule KyuubikiWeb.WorkflowBuiltinOperatorRegistry do
  @moduledoc false

  alias KyuubikiWeb.WorkflowCatalogSupport
  alias KyuubikiWeb.WorkflowSummaryOperatorSpecs

  @transform_specs [
    {"transform.evaluate_acoustic_guard", "evaluate_acoustic_guard",
     "Evaluate acoustic summaries against visible warn/block threshold rules.",
     ["transform", "physics", "acoustic", "guard", "decision", "headless_safe"]},
    {"transform.benchmark_acoustic_pair", "benchmark_acoustic_pair",
     "Compare two acoustic candidates with weighted min/max criteria.",
     ["transform", "physics", "acoustic", "benchmark", "decision", "headless_safe"]},
    {"transform.score_acoustic_quality", "score_acoustic_quality",
     "Score acoustic response summaries against SPL, intensity, pressure, and damping targets.",
     ["transform", "physics", "acoustic", "quality", "optimization", "headless_safe"]},
    {"transform.evaluate_modal_guard", "evaluate_modal_guard",
     "Evaluate modal summaries against frequency, mass, period, or participation threshold rules.",
     ["transform", "physics", "modal", "guard", "decision", "headless_safe"]},
    {"transform.benchmark_modal_pair", "benchmark_modal_pair",
     "Compare two modal candidates with weighted min/max criteria.",
     ["transform", "physics", "modal", "benchmark", "decision", "headless_safe"]},
    {"transform.score_modal_quality", "score_modal_quality",
     "Score modal summaries against frequency, mass, participation, and spread targets.",
     ["transform", "physics", "modal", "quality", "optimization", "headless_safe"]},
    {"transform.evaluate_dynamic_guard", "evaluate_dynamic_guard",
     "Evaluate dynamic response summaries against frequency, displacement, velocity, acceleration, or force threshold rules.",
     ["transform", "physics", "dynamic", "guard", "decision", "headless_safe"]},
    {"transform.benchmark_dynamic_pair", "benchmark_dynamic_pair",
     "Compare two dynamic response candidates with weighted min/max criteria.",
     ["transform", "physics", "dynamic", "benchmark", "decision", "headless_safe"]},
    {"transform.score_dynamic_quality", "score_dynamic_quality",
     "Score dynamic response summaries against resonance, displacement, acceleration, and force targets.",
     ["transform", "physics", "dynamic", "quality", "optimization", "headless_safe"]},
    {"transform.evaluate_structural_guard", "evaluate_structural_guard",
     "Evaluate structural summaries against displacement, stress, mass, or stiffness threshold rules.",
     ["transform", "physics", "structural", "guard", "decision", "headless_safe"]},
    {"transform.benchmark_structural_pair", "benchmark_structural_pair",
     "Compare two structural candidates with weighted min/max criteria.",
     ["transform", "physics", "structural", "benchmark", "decision", "headless_safe"]},
    {"transform.score_structural_quality", "score_structural_quality",
     "Score structural summaries against displacement, stress, mass, and stiffness targets.",
     ["transform", "physics", "structural", "quality", "optimization", "headless_safe"]},
    {"transform.score_thermal_quality", "score_thermal_quality",
     "Score thermal and thermo-mechanical summaries against temperature, flux, and stress targets.",
     ["transform", "physics", "thermal", "quality", "optimization", "headless_safe"]},
    {"transform.score_electrostatic_quality", "score_electrostatic_quality",
     "Score electrostatic summaries against field, energy-density, and potential-span targets.",
     ["transform", "physics", "electrostatic", "quality", "optimization", "headless_safe"]},
    {"transform.score_magnetostatic_quality", "score_magnetostatic_quality",
     "Score magnetostatic summaries against field, flux, energy-density, and current targets.",
     ["transform", "physics", "magnetostatic", "quality", "optimization", "headless_safe"]},
    {"transform.score_cfd_quality", "score_cfd_quality",
     "Score CFD summaries against divergence, Reynolds, dissipation, velocity, and pressure targets.",
     ["transform", "physics", "cfd", "quality", "optimization", "headless_safe"]},
    {"transform.evaluate_transport_guard", "evaluate_transport_guard",
     "Evaluate transport summaries against flux, Peclet, concentration, or source threshold rules.",
     ["transform", "physics", "transport", "guard", "decision", "headless_safe"]},
    {"transform.benchmark_transport_pair", "benchmark_transport_pair",
     "Compare two transport candidates with weighted min/max criteria.",
     ["transform", "physics", "transport", "benchmark", "decision", "headless_safe"]},
    {"transform.score_transport_quality", "score_transport_quality",
     "Score transport summaries against flux, Peclet, concentration-span, and source targets.",
     ["transform", "physics", "transport", "quality", "optimization", "headless_safe"]},
    {"transform.evaluate_material_margins", "material_margin",
     "Evaluate material and physics safety margins from solver summaries using configured field limits.",
     ["transform", "material", "failure_index", "safety_factor", "optimization", "headless_safe"]},
    {"transform.compose_material_study_envelope", "material_study_envelope",
     "Compose multi-domain material study envelopes from solver summaries for ranking and Pareto workflow graphs.",
     [
       "transform",
       "material",
       "envelope",
       "multi_physics",
       "ranking",
       "pareto",
       "optimization",
       "headless_safe"
     ]},
    {"transform.rank_material_candidates", "material_candidate_rank",
     "Rank material candidates from margin summaries and emit the best feasible design with failure reason counts.",
     ["transform", "material", "ranking", "candidate_selection", "optimization", "headless_safe"]},
    {"transform.validate_material_card", "material_card_preflight",
     "Validate a versioned material card for provenance, unit expectations, confidence level, and study-specific required parameters.",
     [
       "transform",
       "material",
       "material_card",
       "preflight",
       "provenance",
       "unit_check",
       "headless_safe"
     ]},
    {"transform.validate_material_card_batch", "material_card_batch_preflight",
     "Validate a batch of material cards and summarize usable, blocked, trust-level, and issue-count signals for material screening.",
     [
       "transform",
       "material",
       "material_card",
       "batch_preflight",
       "provenance",
       "unit_check",
       "candidate_selection",
       "headless_safe"
     ]},
    {"transform.build_material_card_candidate_summaries", "material_card_candidate_summaries",
     "Convert material-card batch preflight reports into candidate summaries that downstream material scoring operators can consume.",
     [
       "transform",
       "material",
       "material_card",
       "candidate_summary",
       "optimization",
       "headless_safe"
     ]},
    {"transform.estimate_material_fatigue_life", "material_fatigue_life",
     "Estimate material fatigue life and fatigue safety factors from stress amplitudes using Basquin and optional Goodman correction.",
     [
       "transform",
       "material",
       "fatigue",
       "life_estimation",
       "safety_factor",
       "optimization",
       "headless_safe"
     ]},
    {"transform.evaluate_material_thermal_shock", "material_thermal_shock",
     "Estimate thermal shock stress, fracture risk, and safety factors from temperature-cycle material properties.",
     [
       "transform",
       "material",
       "thermal_shock",
       "temperature_cycle",
       "fracture_risk",
       "safety_factor",
       "optimization",
       "headless_safe"
     ]},
    {"transform.score_material_candidates", "material_candidate_score",
     "Score material candidates with normalized weighted min/max criteria for optimization-driven material exploration.",
     [
       "transform",
       "material",
       "score",
       "weighted_objective",
       "candidate_selection",
       "optimization",
       "headless_safe"
     ]},
    {"transform.explain_material_card_screening", "material_card_screening_report",
     "Convert scored material-card rankings into an explainable screening report for headless material research workflows.",
     [
       "transform",
       "material",
       "material_card",
       "screening_report",
       "explainability",
       "candidate_selection",
       "headless_safe"
     ]},
    {"transform.plan_material_experiments", "material_experiment_plan",
     "Convert scored material rankings into a prioritized experiment shortlist for automated material exploration loops.",
     [
       "transform",
       "material",
       "experiment_plan",
       "shortlist",
       "candidate_selection",
       "optimization",
       "headless_safe"
     ]},
    {"transform.analyze_material_experiment_results", "material_experiment_result_analysis",
     "Analyze observed material experiment results against planned scores and emit validated candidate rankings.",
     [
       "transform",
       "material",
       "experiment_result",
       "validation",
       "candidate_selection",
       "optimization",
       "headless_safe"
     ]},
    {"transform.decide_material_iteration", "material_iteration_decision",
     "Decide whether a material exploration loop should stop, continue, or replan from validated experiment results.",
     [
       "transform",
       "material",
       "iteration_decision",
       "automation",
       "validation",
       "optimization",
       "headless_safe"
     ]},
    {"transform.prepare_material_next_round_request", "material_next_round_request",
     "Prepare a standard next-round material exploration request from an iteration decision for orchestration handoff.",
     [
       "transform",
       "material",
       "next_round",
       "orchestration",
       "automation",
       "optimization",
       "headless_safe"
     ]},
    {"transform.build_material_exploration_snapshot", "material_exploration_snapshot",
     "Build a durable material exploration state snapshot from a next-round orchestration request.",
     [
       "transform",
       "material",
       "snapshot",
       "state",
       "orchestration",
       "automation",
       "headless_safe"
     ]},
    {"transform.extract_material_pareto_frontier", "material_pareto_frontier",
     "Extract the Pareto frontier from material candidates using configured min/max objectives and feasibility flags.",
     ["transform", "material", "pareto", "multi_objective", "optimization", "headless_safe"]},
    {"transform.compose_diagnostics_bundle", "compose_diagnostics_bundle",
     "Compose multiple diagnostics payloads into a single workflow diagnostics bundle with domain, source, and metric-group metadata.",
     ["transform", "diagnostics", "bundle", "compose", "headless_safe"]},
    {"transform.compose_diagnostics_report_payload", "compose_diagnostics_report_payload",
     "Compose a diagnostics bundle and guard result into a standard report payload for downstream export operators.",
     ["transform", "diagnostics", "bundle", "report", "compose", "headless_safe"]},
    {"transform.select_focus_payload", "select_focus_payload",
     "Select one standard focus payload by metric id from a diagnostics report payload for downstream workflow chaining.",
     ["transform", "diagnostics", "focus", "select", "headless_safe"]},
    {"transform.compose_focus_chain_input", "compose_focus_chain_input",
     "Compose a selected focus payload into a standard downstream chain input with bindings and orchestration annotations.",
     ["transform", "diagnostics", "focus", "chain", "compose", "headless_safe"]},
    {"transform.compose_focus_bridge_request", "compose_focus_bridge_request",
     "Compose a focus chain input into a standard bridge request payload with explicit bridge operator and bridge config.",
     ["transform", "diagnostics", "focus", "bridge", "compose", "headless_safe"]},
    {"transform.resolve_focus_bridge_execution", "resolve_focus_bridge_execution",
     "Resolve a focus bridge request into a directly executable bridge payload with operator id, source payload, and bridge config.",
     ["transform", "diagnostics", "focus", "bridge", "execute", "headless_safe"]},
    {"transform.execute_focus_bridge_execution", "execute_focus_bridge_execution",
     "Execute a resolved focus bridge execution payload and emit the resulting bridge output with execution lineage.",
     ["transform", "diagnostics", "focus", "bridge", "run", "headless_safe"]},
    {"transform.evaluate_diagnostics_bundle_guard", "evaluate_diagnostics_bundle_guard",
     "Evaluate a workflow diagnostics bundle against visible warn/block rules and emit a unified guard decision.",
     ["transform", "diagnostics", "bundle", "guard", "headless_safe"]},
    {"transform.evaluate_thermal_guard", "evaluate_thermal_guard",
     "Evaluate a thermal or thermo-mechanical diagnostic payload against visible threshold rules and emit pass, warn, or block guard state.",
     ["transform", "thermal", "guard", "threshold", "headless_safe"]},
    {"transform.evaluate_electrostatic_guard", "evaluate_electrostatic_guard",
     "Evaluate an electrostatic diagnostic payload against visible threshold rules and emit pass, warn, or block guard state.",
     ["transform", "electrostatic", "guard", "threshold", "headless_safe"]},
    {"transform.evaluate_magnetostatic_guard", "evaluate_magnetostatic_guard",
     "Evaluate a magnetostatic diagnostic payload against visible threshold rules and emit pass, warn, or block guard state.",
     ["transform", "magnetostatic", "guard", "threshold", "headless_safe"]},
    {"transform.validate_electrostatic_heat_bridge", "validate_electrostatic_heat_bridge",
     "Rebuild and verify a bridged heat model against its electrostatic source result and bridge contract before downstream solve execution.",
     ["transform", "workflow_bridge", "electrostatic", "heat", "integrity", "headless_safe"]},
    {"transform.benchmark_coupled_heat_pair", "benchmark_coupled_heat_pair",
     "Benchmark paired heat or thermo-mechanical summaries against weighted min/max criteria and emit a side-by-side winner breakdown.",
     ["transform", "thermal", "benchmark", "compare", "headless_safe"]},
    {"transform.benchmark_electrostatic_pair", "benchmark_electrostatic_pair",
     "Benchmark paired electrostatic summaries against weighted min/max criteria and emit a side-by-side winner breakdown.",
     ["transform", "electrostatic", "benchmark", "compare", "headless_safe"]},
    {"transform.benchmark_magnetostatic_pair", "benchmark_magnetostatic_pair",
     "Benchmark paired magnetostatic summaries against weighted min/max criteria and emit a side-by-side winner breakdown.",
     ["transform", "magnetostatic", "benchmark", "compare", "headless_safe"]},
    {"transform.evaluate_cfd_guard", "evaluate_cfd_guard",
     "Evaluate CFD diagnostics against visible threshold rules and emit pass, warn, or block guard state.",
     ["transform", "fluid", "cfd", "guard", "threshold", "headless_safe"]},
    {"transform.benchmark_cfd_pair", "benchmark_cfd_pair",
     "Benchmark paired CFD summaries against weighted min/max criteria and emit a side-by-side winner breakdown.",
     ["transform", "fluid", "cfd", "benchmark", "compare", "headless_safe"]},
    {"transform.validate_heat_thermo_bridge", "validate_heat_thermo_bridge",
     "Rebuild and verify a bridged thermo-mechanical model against its heat source result and bridge contract before downstream solve execution.",
     [
       "transform",
       "workflow_bridge",
       "thermal",
       "thermo_mechanical",
       "integrity",
       "headless_safe"
     ]}
  ]

  @extract_specs [
    {"extract.transport_result_diagnostics", "transport_result_diagnostics",
     "Extract complete physical and explicitly declared upwind stabilization diagnostics through the Rust engine.",
     ["extract", "transport", "diagnostics", "headless_safe"]},
    {"extract.result_summary", "result_summary",
     "Extract a compact summary from a solver result artifact.",
     ["extract", "summary", "headless_safe"]},
    {"extract.field_statistics", "field_statistics",
     "Extract min/max/mean/sum/count statistics from a numeric field on result nodes or elements.",
     ["extract", "statistics", "field", "headless_safe"]},
    {"extract.field_hotspots", "field_hotspots",
     "Extract hotspot candidates from a numeric result field using an absolute or percentile threshold.",
     ["extract", "hotspot", "threshold", "field", "headless_safe"]},
    {"extract.electrostatic_result_diagnostics", "electrostatic_result_diagnostics",
     "Extract electrostatic diagnostics such as potential span, charge-density totals, and peak electric-field magnitude from an electrostatic result.",
     ["extract", "electrostatic", "diagnostics", "field", "headless_safe"]},
    {"extract.electrostatic_peak_field", "electrostatic_peak_field",
     "Extract the peak electric-field element and flux-density extrema from an electrostatic quad result.",
     ["extract", "electrostatic", "peak_field", "postprocess", "headless_safe"]},
    {"extract.magnetostatic_result_diagnostics", "magnetostatic_result_diagnostics",
     "Extract magnetostatic diagnostics such as vector-potential span, current-density totals, and peak H/B field magnitudes.",
     ["extract", "magnetostatic", "diagnostics", "field", "headless_safe"]},
    {"extract.magnetostatic_peak_field", "magnetostatic_peak_field",
     "Extract the peak magnetostatic H-field element and B-field extrema from a magnetostatic quad result.",
     ["extract", "magnetostatic", "peak_field", "postprocess", "headless_safe"]},
    {"extract.stokes_flow_result_diagnostics", "stokes_flow_result_diagnostics",
     "Extract CFD diagnostics such as velocity range, pressure range, divergence error, Reynolds number, and viscous dissipation from a Stokes flow result.",
     ["extract", "fluid", "cfd", "stokes", "diagnostics", "headless_safe"]},
    {"extract.thermal_result_diagnostics", "thermal_result_diagnostics",
     "Extract thermal diagnostics such as temperature span, heat-load totals, and peak gradient or flux magnitudes from a heat result.",
     ["extract", "thermal", "diagnostics", "heat", "headless_safe"]},
    {"extract.heat_peak_flux", "heat_peak_flux",
     "Extract the peak heat-flux element and temperature-gradient extrema from a heat quad result.",
     ["extract", "thermal", "heat_flux", "postprocess", "headless_safe"]},
    {"extract.thermo_result_diagnostics", "thermo_result_diagnostics",
     "Extract thermo-mechanical diagnostics such as temperature-delta spread, peak displacement, and peak stress from a thermal structural result.",
     ["extract", "thermo_mechanical", "diagnostics", "headless_safe"]},
    {"extract.thermo_peak_response", "thermo_peak_response",
     "Extract the peak displacement node and peak von-Mises element from a thermo-mechanical quad result.",
     ["extract", "thermo_mechanical", "peak_response", "postprocess", "headless_safe"]},
    {"extract.bridge_integrity_diagnostics", "bridge_integrity_diagnostics",
     "Extract a bridge-integrity validation report into a standard diagnostics payload for bundle guard and report workflows.",
     ["extract", "workflow_bridge", "integrity", "diagnostics", "headless_safe"]}
  ]

  @export_specs [
    {"export.summary_json", "summary_json",
     "Export a compact summary artifact as structured JSON content.",
     ["export", "json", "summary", "headless_safe"]},
    {"export.summary_csv", "summary_csv",
     "Export a compact summary artifact as CSV text for downstream delivery.",
     ["export", "csv", "summary", "headless_safe"]},
    {"export.alert_markdown", "alert_markdown",
     "Export a summary payload as a readable markdown alert document.",
     ["export", "markdown", "alert", "headless_safe"]},
    {"export.diagnostics_bundle_markdown", "diagnostics_bundle_markdown",
     "Export a workflow diagnostics bundle and optional guard result as a readable markdown report.",
     ["export", "markdown", "diagnostics", "bundle", "headless_safe"]}
  ]

  def list do
    heat_to_thermo_bridge_specs() ++
      electrostatic_to_heat_bridge_specs() ++
      magnetostatic_to_heat_bridge_specs() ++
      [solid_face_load_spec()] ++
      Enum.map(WorkflowSummaryOperatorSpecs.transform_specs(), &transform_spec/1) ++
      Enum.map(@transform_specs, &transform_spec/1) ++
      Enum.map(@extract_specs, &extract_spec/1) ++
      Enum.map(@export_specs, &export_spec/1)
  end

  defp solid_face_load_spec do
    %{
      "id" => "bridge.solid_tetra_face_loads",
      "kind" => "workflow_bridge",
      "domain" => "mechanical",
      "family" => "solid_tetra_face_loads",
      "summary" =>
        "Distribute global face resultants (N) or inward-positive normal pressure (Pa) over exterior tetrahedral facets.",
      "capability_tags" => ["partial", "workflow_bridge", "surface_load", "tetra", "3d"],
      "model_artifact_type" => "study_model/solid_tetra_3d",
      "model_dataset_value" => "solid_tetra_3d_model",
      "config_schema" => %{
        "schema" => "kyuubiki.bridge-contract.solid_tetra_face_loads.v1",
        "version" => "1"
      },
      "config_example" => %{
        "faces" => [
          %{"side" => "x_max", "total_force_n" => [2, -4, 3]},
          %{"side" => "z_max", "total_force_n" => [6, 1, -2]}
        ]
      }
    }
  end

  defp heat_to_thermo_bridge_specs do
    [
      heat_to_thermo_spec(
        "bridge.temperature_field_to_thermo_quad_2d",
        "quad",
        "result/heat_plane_quad_2d",
        "study_model/thermal_plane_quad_2d",
        "Heat quad result payload to bridge from",
        "Thermo-mechanical quad model with bridged nodal temperature deltas",
        WorkflowCatalogSupport.thermo_quad_seed_model_example()
      ),
      heat_to_thermo_spec(
        "bridge.temperature_field_to_thermo_triangle_2d",
        "triangle",
        "result/heat_plane_triangle_2d",
        "study_model/thermal_plane_triangle_2d",
        "Heat triangle result payload to bridge from",
        "Thermo-mechanical triangle model with bridged nodal temperature deltas",
        WorkflowCatalogSupport.thermo_triangle_seed_model_example()
      )
    ]
  end

  defp electrostatic_to_heat_bridge_specs do
    [
      electrostatic_to_heat_spec(
        "bridge.electrostatic_field_to_heat_quad_2d",
        "quad",
        "result/electrostatic_plane_quad_2d",
        "study_model/heat_plane_quad_2d",
        "Electrostatic quad result payload to bridge from",
        "Heat quad model with bridged nodal heat loads",
        ["node_i", "node_j", "node_k", "node_l"]
      ),
      electrostatic_to_heat_spec(
        "bridge.electrostatic_field_to_heat_triangle_2d",
        "triangle",
        "result/electrostatic_plane_triangle_2d",
        "study_model/heat_plane_triangle_2d",
        "Electrostatic triangle result payload to bridge from",
        "Heat triangle model with bridged nodal heat loads",
        ["node_i", "node_j", "node_k"]
      )
    ]
  end

  defp magnetostatic_to_heat_bridge_specs do
    [
      %{
        "id" => "bridge.magnetostatic_field_to_heat_quad_2d",
        "kind" => "workflow_bridge",
        "domain" => "electromagnetic",
        "family" => "magnetostatic_to_heat_quad_2d",
        "summary" =>
          "Bridge magnetostatic quad fields or stored magnetic energy density into heat loads for downstream thermal solves.",
        "capability_tags" => [
          "verified",
          "workflow_bridge",
          "magnetostatic",
          "stored_energy",
          "heat",
          "quad",
          "2d"
        ],
        "origin" => "built_in",
        "config_schema" => %{
          "schema" => "kyuubiki.bridge-contract.magnetostatic_to_heat.v1",
          "version" => "1"
        },
        "config_example" => %{
          "contract" => %{
            "source" => %{
              "distribution" => "element_to_nodes",
              "field" => "magnetic_flux_density_magnitude",
              "node_index_fields" => ["node_i", "node_j", "node_k", "node_l"]
            },
            "transform" => %{"scale" => 1.0, "reduction" => "mean"},
            "target" => %{"field" => "heat_load"}
          }
        },
        "source_artifact_type" => "result/magnetostatic_plane_quad_2d",
        "target_artifact_type" => "study_model/heat_plane_quad_2d",
        "input_description" => "Magnetostatic quad result payload to bridge from",
        "output_description" => "Heat quad model with bridged nodal heat loads",
        "validation" => %{
          "baseline_status" => "verified",
          "baseline_cases" => ["magnetostatic_to_heat_quad_bridge"],
          "smoke_paths" => ["bridge.magnetostatic_field_to_heat_quad_2d"]
        },
        "runtime" => %{
          "bridge_type" => "magnetostatic_to_heat",
          "config_schema" => %{
            "source" => %{
              "distribution" => "element_to_nodes",
              "field" => "magnetic_flux_density_magnitude",
              "node_index_fields" => ["node_i", "node_j", "node_k", "node_l"]
            },
            "transform" => %{"scale" => 1.0, "reduction" => "mean"},
            "target" => %{"field" => "heat_load"}
          }
        },
        "execution" => %{
          "mode" => "workflow_bridge_runtime",
          "entrypoint" => "bridge.magnetostatic_field_to_heat_quad_2d"
        },
        "package" => %{
          "uri" => "orchestra://operator/bridge.magnetostatic_field_to_heat_quad_2d",
          "version" => "1.0.0",
          "integrity" => "built-in"
        },
        "contracts" => [
          %{
            "input" => "result/magnetostatic_plane_quad_2d",
            "output" => "study_model/heat_plane_quad_2d",
            "mapping" => "field_to_heat_load"
          }
        ]
      }
    ]
  end

  defp electrostatic_to_heat_spec(
         id,
         shape,
         source_artifact_type,
         target_artifact_type,
         input_description,
         output_description,
         node_index_fields
       ) do
    %{
      "id" => id,
      "domain" => "electromagnetic",
      "family" => "electrostatic_to_heat_#{shape}_2d",
      "kind" => "workflow_bridge",
      "bridge_type" => "electrostatic_to_heat",
      "shape" => shape,
      "summary" =>
        "Bridge electrostatic #{shape} field magnitudes into nodal heat loads for a downstream heat #{shape} model.",
      "capability_tags" => ["workflow_bridge", "electrostatic", "heat", shape, "2d"],
      "config_schema" => %{
        "schema" => "kyuubiki.bridge-contract.electrostatic_to_heat.v1",
        "version" => "1"
      },
      "config_example" => %{
        "contract" =>
          WorkflowCatalogSupport.electrostatic_to_heat_bridge_contract_example(
            50.0,
            node_index_fields
          )
      },
      "source_artifact_type" => source_artifact_type,
      "target_artifact_type" => target_artifact_type,
      "input_description" => input_description,
      "output_description" => output_description
    }
  end

  defp heat_to_thermo_spec(
         id,
         shape,
         source_artifact_type,
         target_artifact_type,
         input_description,
         output_description,
         seed_model
       ) do
    %{
      "id" => id,
      "domain" => "thermo_mechanical",
      "family" => "thermal_plane_#{shape}_2d",
      "kind" => "workflow_bridge",
      "bridge_type" => "heat_to_thermo",
      "shape" => shape,
      "summary" =>
        "Bridge heat #{shape} temperatures into nodal temperature deltas for a downstream thermo-mechanical #{shape} model.",
      "capability_tags" => ["workflow_bridge", "temperature_field", "thermo", shape, "2d"],
      "config_schema" => %{
        "schema" => "kyuubiki.bridge-contract.heat_to_thermo.v1",
        "version" => "1"
      },
      "config_example" => %{
        "seed_model" => seed_model,
        "contract" => WorkflowCatalogSupport.heat_to_thermo_bridge_contract_example()
      },
      "source_artifact_type" => source_artifact_type,
      "target_artifact_type" => target_artifact_type,
      "input_description" => input_description,
      "output_description" => output_description
    }
  end

  defp transform_spec({id, family, summary, capability_tags}),
    do: simple_spec(id, "multi_domain", family, "transform", summary, capability_tags)

  defp extract_spec({id, family, summary, capability_tags}),
    do: simple_spec(id, "multi_domain", family, "extract", summary, capability_tags)

  defp export_spec({id, family, summary, capability_tags}),
    do: simple_spec(id, "multi_domain", family, "export", summary, capability_tags)

  defp simple_spec(id, domain, family, kind, summary, capability_tags) do
    %{
      "id" => id,
      "domain" => domain,
      "family" => family,
      "kind" => kind,
      "summary" => summary,
      "capability_tags" => capability_tags
    }
  end
end
