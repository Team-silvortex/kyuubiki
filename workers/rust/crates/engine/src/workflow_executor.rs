pub(crate) use crate::workflow_condition::evaluate_condition_operator;
use crate::{
    operator_sdk_runtime::{
        BuiltInOperatorRegistryKind as Registry, built_in_operator_registry_ref,
        run_registered_export_operator, run_registered_extract_operator,
        run_registered_transform_operator,
    },
    workflow_solve_executor::SUPPORTED_SOLVE_OPERATORS,
};
use kyuubiki_protocol::WorkflowNodeKind;
use serde_json::Value;

pub use crate::workflow_solve_executor::{
    run_solve_operator, solve_operator_runtime_manifest, verify_solver_result_provenance,
};

// Workflow bridges share transform handlers. Package hosts are deliberately not
// consulted: activating a project extension does not change other graphs.
const DATA_REGISTRIES: [(WorkflowNodeKind, Registry); 3] = [
    (WorkflowNodeKind::Transform, Registry::Transform),
    (WorkflowNodeKind::Extract, Registry::Extract),
    (WorkflowNodeKind::Export, Registry::Export),
];

pub fn artifact_key(node_id: &str, port_id: &str) -> String {
    format!("{node_id}.{port_id}")
}

pub fn supported_workflow_operator_ids() -> Vec<&'static str> {
    let mut ids = SUPPORTED_SOLVE_OPERATORS.to_vec();
    for (_, registry) in DATA_REGISTRIES {
        ids.extend(built_in_operator_registry_ref(registry).operator_ids());
    }
    ids
}

pub fn is_supported_workflow_operator(operator_id: &str) -> bool {
    workflow_operator_kind(operator_id).is_some()
}

pub(crate) fn workflow_operator_kind(operator_id: &str) -> Option<WorkflowNodeKind> {
    if SUPPORTED_SOLVE_OPERATORS.contains(&operator_id) {
        return Some(WorkflowNodeKind::Solve);
    }
    DATA_REGISTRIES.into_iter().find_map(|(kind, registry)| {
        built_in_operator_registry_ref(registry)
            .contains(operator_id)
            .then_some(kind)
    })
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

    if !built_in_operator_registry_ref(Registry::Transform).contains(operator_id) {
        return Err(format!(
            "unsupported transform operator in first executor: {operator_id}"
        ));
    }
    run_registered_transform_operator(operator_id, payload, config)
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
