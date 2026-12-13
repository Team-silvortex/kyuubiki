pub(crate) use crate::workflow_condition::evaluate_condition_operator;
use crate::{
    operator_sdk_runtime::{
        run_registered_export_operator, run_registered_extract_operator,
        run_registered_transform_operator,
    },
    workflow_solve_executor::SUPPORTED_SOLVE_OPERATORS,
};
use serde_json::Value;

pub use crate::workflow_solve_executor::{
    run_solve_operator, solve_operator_runtime_manifest, verify_solver_result_provenance,
};

const SUPPORTED_TRANSFORM_OPERATORS: &[&str] = &[
    crate::solid_face_loads::ID,
    "bridge.temperature_field_to_thermo_quad_2d",
    "bridge.temperature_field_to_thermo_triangle_2d",
    "bridge.electrostatic_field_to_heat_quad_2d",
    "bridge.electrostatic_field_to_heat_triangle_2d",
    "bridge.magnetostatic_field_to_heat_quad_2d",
    "transform.first_available",
    "transform.pass_when",
    "transform.merge_summary_pair",
    "transform.compare_summary_pair",
    "transform.validate_summary_tolerance",
    "transform.aggregate_summary_collection",
    "transform.normalize_summary_fields",
    "transform.select_best_summary",
    "transform.compose_quality_objective",
    "transform.rank_quality_candidates",
    "transform.prepare_quality_next_round_request",
    "transform.compose_quality_lineage_report",
    "transform.build_quality_parameter_sweep_plan",
    "transform.materialize_quality_sweep_expansion",
    "transform.expand_parameter_sweep",
    "transform.summarize_parameter_sweep",
    "transform.join_parameter_sweep_results",
    "transform.score_parameter_sweep",
    "transform.map_parameter_sweep_scores_to_quality_candidates",
    "transform.compose_material_study_envelope",
    "transform.evaluate_material_margins",
    "transform.rank_material_candidates",
    "transform.extract_material_pareto_frontier",
    "transform.evaluate_acoustic_guard",
    "transform.benchmark_acoustic_pair",
    "transform.score_acoustic_quality",
    "transform.evaluate_modal_guard",
    "transform.benchmark_modal_pair",
    "transform.score_modal_quality",
    "transform.evaluate_dynamic_guard",
    "transform.benchmark_dynamic_pair",
    "transform.score_dynamic_quality",
    "transform.evaluate_structural_guard",
    "transform.benchmark_structural_pair",
    "transform.score_structural_quality",
    "transform.evaluate_thermal_guard",
    "transform.benchmark_coupled_heat_pair",
    "transform.score_thermal_quality",
    "transform.evaluate_electrostatic_guard",
    "transform.benchmark_electrostatic_pair",
    "transform.score_electrostatic_quality",
    "transform.evaluate_magnetostatic_guard",
    "transform.benchmark_magnetostatic_pair",
    "transform.score_magnetostatic_quality",
    "transform.evaluate_cfd_guard",
    "transform.benchmark_cfd_pair",
    "transform.score_cfd_quality",
    "transform.evaluate_transport_guard",
    "transform.benchmark_transport_pair",
    "transform.score_transport_quality",
    "transform.evaluate_coupled_readiness",
    "transform.compose_diagnostics_bundle",
    "transform.evaluate_diagnostics_bundle_guard",
    "transform.compose_diagnostics_report_payload",
    "transform.select_focus_payload",
    "transform.compose_focus_chain_input",
    "transform.compose_focus_bridge_request",
    "transform.resolve_focus_bridge_execution",
    "transform.execute_focus_bridge_execution",
];

const SUPPORTED_EXTRACT_OPERATORS: &[&str] = &[
    "extract.result_summary",
    "extract.field_statistics",
    "extract.field_hotspots",
    "extract.electrostatic_result_diagnostics",
    "extract.electrostatic_peak_field",
    "extract.magnetostatic_result_diagnostics",
    "extract.magnetostatic_peak_field",
    "extract.transport_result_diagnostics",
    "extract.stokes_flow_result_diagnostics",
    "extract.thermal_result_diagnostics",
    "extract.heat_peak_flux",
    "extract.thermo_result_diagnostics",
    "extract.thermo_peak_response",
];

const SUPPORTED_EXPORT_OPERATORS: &[&str] = &[
    "export.summary_json",
    "export.summary_csv",
    "export.alert_markdown",
    "export.diagnostics_bundle_markdown",
];

pub fn artifact_key(node_id: &str, port_id: &str) -> String {
    format!("{node_id}.{port_id}")
}

pub fn supported_workflow_operator_ids() -> Vec<&'static str> {
    SUPPORTED_SOLVE_OPERATORS
        .iter()
        .chain(SUPPORTED_TRANSFORM_OPERATORS.iter())
        .chain(SUPPORTED_EXTRACT_OPERATORS.iter())
        .chain(SUPPORTED_EXPORT_OPERATORS.iter())
        .copied()
        .collect()
}

pub fn is_supported_workflow_operator(operator_id: &str) -> bool {
    SUPPORTED_SOLVE_OPERATORS.contains(&operator_id)
        || SUPPORTED_TRANSFORM_OPERATORS.contains(&operator_id)
        || SUPPORTED_EXTRACT_OPERATORS.contains(&operator_id)
        || SUPPORTED_EXPORT_OPERATORS.contains(&operator_id)
}

pub fn transform_operator_accepts_partial_inputs(operator_id: &str) -> bool {
    operator_id == "transform.first_available"
}

pub fn transform_operator_requires_port_map(operator_id: &str) -> bool {
    transform_operator_accepts_input_envelope(operator_id)
        || operator_id == "transform.pass_when"
        || transform_operator_accepts_seed_input(operator_id)
        || operator_id == "transform.merge_summary_pair"
        || operator_id == "transform.compare_summary_pair"
        || operator_id == "transform.validate_summary_tolerance"
        || operator_id == "transform.aggregate_summary_collection"
        || operator_id == "transform.select_best_summary"
        || operator_id == "transform.compose_quality_objective"
        || operator_id == "transform.compose_quality_lineage_report"
        || operator_id == "transform.evaluate_coupled_readiness"
        || operator_id == "transform.compose_diagnostics_bundle"
        || operator_id == "transform.compose_diagnostics_report_payload"
        || operator_id == "transform.resolve_focus_bridge_execution"
}

pub(crate) fn transform_operator_accepts_seed_input(operator_id: &str) -> bool {
    matches!(
        operator_id,
        "bridge.temperature_field_to_thermo_quad_2d"
            | "bridge.temperature_field_to_thermo_triangle_2d"
    )
}

pub(crate) fn transform_operator_accepts_input_envelope(operator_id: &str) -> bool {
    matches!(
        operator_id,
        "transform.benchmark_structural_pair"
            | "transform.benchmark_acoustic_pair"
            | "transform.benchmark_modal_pair"
            | "transform.benchmark_dynamic_pair"
            | "transform.benchmark_transport_pair"
            | "transform.benchmark_coupled_heat_pair"
            | "transform.benchmark_electrostatic_pair"
            | "transform.benchmark_magnetostatic_pair"
            | "transform.benchmark_cfd_pair"
            | "transform.join_parameter_sweep_results"
    )
}

pub fn run_transform_operator(
    operator_id: &str,
    payload: Value,
    config: Value,
) -> Result<Value, String> {
    if operator_id == "transform.first_available" {
        return Ok(payload);
    }

    match operator_id {
        crate::solid_face_loads::ID
        | "transform.pass_when"
        | "bridge.temperature_field_to_thermo_quad_2d"
        | "bridge.temperature_field_to_thermo_triangle_2d"
        | "bridge.electrostatic_field_to_heat_quad_2d"
        | "bridge.electrostatic_field_to_heat_triangle_2d"
        | "bridge.magnetostatic_field_to_heat_quad_2d"
        | "transform.merge_summary_pair"
        | "transform.compare_summary_pair"
        | "transform.validate_summary_tolerance"
        | "transform.aggregate_summary_collection"
        | "transform.normalize_summary_fields"
        | "transform.select_best_summary"
        | "transform.compose_quality_objective"
        | "transform.rank_quality_candidates"
        | "transform.prepare_quality_next_round_request"
        | "transform.compose_quality_lineage_report"
        | "transform.build_quality_parameter_sweep_plan"
        | "transform.materialize_quality_sweep_expansion"
        | "transform.expand_parameter_sweep"
        | "transform.summarize_parameter_sweep"
        | "transform.join_parameter_sweep_results"
        | "transform.score_parameter_sweep"
        | "transform.map_parameter_sweep_scores_to_quality_candidates"
        | "transform.compose_material_study_envelope"
        | "transform.evaluate_material_margins"
        | "transform.rank_material_candidates"
        | "transform.extract_material_pareto_frontier"
        | "transform.evaluate_acoustic_guard"
        | "transform.benchmark_acoustic_pair"
        | "transform.score_acoustic_quality"
        | "transform.evaluate_modal_guard"
        | "transform.benchmark_modal_pair"
        | "transform.score_modal_quality"
        | "transform.evaluate_dynamic_guard"
        | "transform.benchmark_dynamic_pair"
        | "transform.score_dynamic_quality"
        | "transform.evaluate_structural_guard"
        | "transform.benchmark_structural_pair"
        | "transform.score_structural_quality"
        | "transform.evaluate_thermal_guard"
        | "transform.benchmark_coupled_heat_pair"
        | "transform.score_thermal_quality"
        | "transform.evaluate_electrostatic_guard"
        | "transform.benchmark_electrostatic_pair"
        | "transform.score_electrostatic_quality"
        | "transform.evaluate_magnetostatic_guard"
        | "transform.benchmark_magnetostatic_pair"
        | "transform.score_magnetostatic_quality"
        | "transform.evaluate_cfd_guard"
        | "transform.benchmark_cfd_pair"
        | "transform.score_cfd_quality"
        | "transform.evaluate_transport_guard"
        | "transform.benchmark_transport_pair"
        | "transform.score_transport_quality"
        | "transform.evaluate_coupled_readiness"
        | "transform.compose_diagnostics_bundle"
        | "transform.evaluate_diagnostics_bundle_guard"
        | "transform.select_focus_payload"
        | "transform.compose_focus_chain_input"
        | "transform.compose_focus_bridge_request"
        | "transform.resolve_focus_bridge_execution"
        | "transform.execute_focus_bridge_execution" => {
            run_registered_transform_operator(operator_id, payload, config)
        }
        "transform.compose_diagnostics_report_payload" => {
            run_registered_transform_operator(operator_id, payload, config)
        }
        _ => Err(format!(
            "unsupported transform operator in first executor: {operator_id}"
        )),
    }
}

pub fn run_extract_operator(
    operator_id: &str,
    payload: Value,
    config: Value,
) -> Result<Value, String> {
    run_registered_extract_operator(operator_id, payload, config)
}

pub fn run_export_operator(
    operator_id: &str,
    payload: Value,
    config: Value,
) -> Result<Value, String> {
    run_registered_export_operator(operator_id, payload, config)
}
