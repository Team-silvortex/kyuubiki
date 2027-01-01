pub(crate) mod material;
mod workflow_diagnostics;

use kyuubiki_protocol::OperatorTaskExecutionSummary;
use serde_json::Value;

// Missing, empty and "library-managed" are the unresolved forms used by
// legacy tasks. A concrete package binding never falls back by operator ID.
pub(crate) fn try_execute(
    summary: &OperatorTaskExecutionSummary,
    task: &Value,
) -> Result<Option<Value>, String> {
    let native = match summary.execution_mode.as_deref() {
        Some("agent_native" | "local_builtin") => summary
            .package_ref
            .as_deref()
            .is_none_or(|reference| reference.is_empty() || reference.starts_with("builtin://")),
        Some("orchestra_fetch") => matches!(
            summary.package_version.as_deref(),
            None | Some("" | "library-managed")
        ),
        _ => false,
    };
    if !native || !task["execution_program"]["package_integrity"].is_null() {
        return Ok(None);
    }

    let id = summary.operator_id.as_str();
    if let Some(handler) = material::handler(id) {
        if summary.operator_kind != "transform" {
            return Err(format!("{id} requires operator kind transform"));
        }
        let payload = task.get("input_artifact").ok_or("missing input_artifact")?;
        return handler(
            payload,
            task.get("config")
                .unwrap_or(&Value::Object(Default::default())),
        )
        .map(Some);
    }
    if id == "bridge.solid_tetra_face_loads" {
        if summary.operator_kind != "workflow_bridge" {
            return Err("solid face loads require operator kind workflow_bridge".into());
        }
        let seed = task.get("input_artifact").ok_or("missing solid seed")?;
        let config = task.get("config").ok_or("missing face declarations")?;
        return kyuubiki_engine::run_transform_operator(id, seed.clone(), config.clone()).map(Some);
    }
    if let Some(kind) = workflow_diagnostics::kind(id) {
        return workflow_diagnostics::run(id, kind, task).map(Some);
    }
    Ok(None)
}
