pub(crate) mod material;
mod workflow_diagnostics;

use serde_json::Value;

pub(crate) fn is_agent_native_builtin_operator(operator_id: &str) -> bool {
    operator_id == "bridge.solid_tetra_face_loads"
        || material::is_material_builtin_operator(operator_id)
        || workflow_diagnostics::supports(operator_id)
}

pub(crate) fn run_agent_native_builtin_task(
    operator_id: &str,
    task_ir: &Value,
) -> Result<Value, String> {
    if operator_id == "bridge.solid_tetra_face_loads" {
        if task_ir.pointer("/operator/kind").and_then(Value::as_str) != Some("workflow_bridge") {
            return Err("solid face loads require operator kind workflow_bridge".into());
        }
        let seed = task_ir.get("input_artifact").ok_or("missing solid seed")?;
        let config = task_ir.get("config").ok_or("missing face declarations")?;
        return kyuubiki_engine::run_transform_operator(operator_id, seed.clone(), config.clone());
    }
    if workflow_diagnostics::supports(operator_id) {
        workflow_diagnostics::run(operator_id, task_ir)
    } else {
        material::run_material_builtin_task(operator_id, task_ir)
    }
}
