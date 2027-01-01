use super::prelude::*;
use serde_json::{Value, json};

#[test]
fn solver_execution_capability_accepts_agent_builtin_solver_task() {
    let task = solver_task_fixture();
    let capability = SolverExecutionCapability::agent_builtin();

    let report =
        check_operator_task_execution_capability(&task, &capability).expect("report should build");

    assert!(report.accepted);
    assert_eq!(report.program_kind, "solver");
    assert_eq!(report.runtime_protocol, "kyuubiki.solver-rpc/v1");
    assert_eq!(report.dispatch_route, "solver_rpc");
    assert!(report.rejection_reasons.is_empty());
}

#[test]
fn builtin_solver_cannot_claim_an_explicit_library_digest() {
    let mut task = solver_task_fixture();
    task["execution_program"]["package_ref"] = json!("bundle://test-package");
    task["execution_program"]["package_version"] = json!("0.1.0");
    task["execution_program"]["package_integrity"] =
        json!({"algorithm":"sha256", "digest":"a".repeat(64)});
    task["runtime_hints"]["execution_mode"] = json!("local_bundle");
    let error = check_operator_task_execution_capability(
        &task,
        &SolverExecutionCapability::agent_builtin(),
    )
    .unwrap_err();
    assert_eq!(
        error.code,
        OperatorTaskSummaryErrorCode::ExecutionAbiMismatch
    );
}

#[test]
fn task_program_requires_a_canonical_library_pin() {
    let mut task = solver_task_fixture();
    task["operator"]["id"] = json!("solve.example");
    let program = &mut task["execution_program"];
    program["program_id"] = json!("solve.example");
    program["runtime_protocol"] = json!("kyuubiki.operator-execution/v1");
    program["abi"]["kind"] = json!("operator_task");
    program["entrypoint"] = json!({"kind":"operator_id","name":"solve.example"});
    program["package_ref"] = json!("bundle://test-package");
    program["package_version"] = json!("0.1.0");
    for malformed in [
        json!({"sha256":"a".repeat(64)}),
        json!({"algorithm":"sha256","digest":"abc"}),
    ] {
        task["execution_program"]["package_integrity"] = malformed;
        let error = check_operator_task_execution_capability(
            &task,
            &SolverExecutionCapability::agent_builtin(),
        )
        .unwrap_err();
        assert_eq!(error.code, OperatorTaskSummaryErrorCode::Invalid);
    }
}

#[test]
fn solver_execution_capability_accepts_both_modal_task_ir_routes() {
    for suffix in ["modal_frame_2d", "modal_frame_3d"] {
        let mut task = solver_task_fixture();
        task["operator"]["id"] = json!(format!("solve.{suffix}"));
        task["execution_program"]["program_id"] = task["operator"]["id"].clone();
        task["execution_program"]["entrypoint"]["name"] = json!(format!("solve_{suffix}"));
        let report = check_operator_task_execution_capability(
            &task,
            &SolverExecutionCapability::agent_builtin(),
        )
        .unwrap();
        assert!(report.accepted, "{:?}", report.rejection_reasons);
        assert_eq!(report.dispatch_route, "solver_rpc");
    }
}

#[test]
fn modal_task_ir_capability_does_not_admit_central_fetch_or_unknown_solvers() {
    for suffix in ["modal_frame_2d", "modal_frame_3d", "not_a_solver"] {
        let mut task = solver_task_fixture();
        task["operator"]["id"] = json!(format!("solve.{suffix}"));
        task["execution_program"]["program_id"] = task["operator"]["id"].clone();
        task["execution_program"]["entrypoint"]["name"] = json!(format!("solve_{suffix}"));
        if suffix != "not_a_solver" {
            task["runtime_hints"]["authority_mode"] = json!("central_operator_library");
            task["runtime_hints"]["execution_mode"] = json!("orchestra_fetch");
            task["runtime_hints"]["agent_fetchable"] = json!(true);
        }
        let report = check_operator_task_execution_capability(
            &task,
            &SolverExecutionCapability::agent_builtin(),
        )
        .unwrap();
        assert!(!report.accepted);
        let expected = if suffix == "not_a_solver" {
            "operator_id"
        } else {
            "package_fetch_required"
        };
        assert!(
            report
                .rejection_reasons
                .iter()
                .any(|r| r.contains(expected))
        );
    }
}

#[test]
fn builtin_solver_task_summary_rejects_contradictory_entrypoint_names() {
    for suffix in ["bar_1d", "modal_frame_2d", "modal_frame_3d"] {
        let mut task = solver_task_fixture();
        task["operator"]["id"] = json!(format!("solve.{suffix}"));
        task["execution_program"]["program_id"] = task["operator"]["id"].clone();
        task["execution_program"]["entrypoint"]["name"] = json!("solve_unsupported");
        let error = summarize_operator_task_execution_checked(&task).unwrap_err();
        assert_eq!(error.code, OperatorTaskSummaryErrorCode::EntrypointMismatch);
    }
}

#[test]
fn solver_execution_capability_rejects_unsupported_solver_method() {
    let task = solver_task_fixture();
    let mut capability = SolverExecutionCapability::agent_builtin();
    capability.operator_ids = vec!["solve.thermal_bar_1d".to_string()];

    let report =
        check_operator_task_execution_capability(&task, &capability).expect("report should build");

    assert!(!report.accepted);
    assert!(
        report
            .rejection_reasons
            .iter()
            .any(|reason| reason.contains("operator_id"))
    );
}

#[test]
fn solver_execution_capability_does_not_admit_operator_task_programs() {
    let mut task = solver_task_fixture();
    task["operator"]["kind"] = json!("transform");
    task["execution_program"]["program_kind"] = json!("transform");
    task["execution_program"]["runtime_protocol"] = json!("kyuubiki.operator-execution/v1");
    task["execution_program"]["abi"]["kind"] = json!("operator_task");
    task["execution_program"]["entrypoint"]["kind"] = json!("operator_id");
    task["execution_program"]["entrypoint"]["name"] = json!("solve.bar_1d");
    task["execution_program"]["entrypoint"]["operator_kind"] = json!("transform");
    task["runtime_hints"]["operator_kind"] = json!("transform");

    let report = check_operator_task_execution_capability(
        &task,
        &SolverExecutionCapability::agent_builtin(),
    )
    .expect("valid operator TaskIR should still produce a capability report");

    assert!(!report.accepted);
    assert!(report.rejection_reasons.len() >= 4);
    assert!(
        report
            .rejection_reasons
            .iter()
            .any(|reason| reason.contains("runtime_protocol"))
    );
    assert!(
        report
            .rejection_reasons
            .iter()
            .any(|reason| reason.contains("program_kind"))
    );
}

#[test]
fn solver_execution_capability_rejects_fetch_when_agent_is_offline_only() {
    let mut task = solver_task_fixture();
    task["runtime_hints"]["execution_mode"] = json!("orchestra_fetch");
    task["runtime_hints"]["authority_mode"] = json!("central_operator_library");
    task["runtime_hints"]["agent_fetchable"] = json!(true);
    task["runtime_hints"]["cache_scope"] = json!("job");
    let capability = SolverExecutionCapability::agent_builtin();

    let report =
        check_operator_task_execution_capability(&task, &capability).expect("report should build");

    assert!(!report.accepted);
    assert!(
        report
            .rejection_reasons
            .iter()
            .any(|reason| reason.contains("package_fetch_required"))
    );
}

fn solver_task_fixture() -> Value {
    json!({
        "schema_version": OPERATOR_TASK_IR_SCHEMA,
        "task_id": "solver-fixture-task",
        "operator": {
            "id": "solve.bar_1d",
            "family": "thermal",
            "kind": "solver"
        },
        "descriptor_authoring": {
            "schema_version": "kyuubiki.operator-descriptor-authoring/v1",
            "mode": "rust_native",
            "runtime": "rust",
            "source": "fixture",
            "hot_reloadable": false,
            "execution_language": "language_neutral"
        },
        "node": {},
        "input_artifact": {
            "nodes": [
                { "id": 0, "x": 0.0, "temperature": 300.0, "fixed": true },
                { "id": 1, "x": 1.0, "heat": 10.0 }
            ],
            "elements": [
                { "id": 0, "n1": 0, "n2": 1, "conductivity": 5.0, "area": 1.0 }
            ]
        },
        "config": {},
        "execution_program": {
            "schema_version": "kyuubiki.operator-execution-program/v1",
            "program_id": "solve.bar_1d",
            "program_family": "thermal",
            "program_kind": "solver",
            "runtime_protocol": "kyuubiki.solver-rpc/v1",
            "abi": {
                "kind": "solver_rpc",
                "input_encoding": "json",
                "output_encoding": "json"
            },
            "entrypoint": {
                "kind": "solver_method",
                "name": "solve_bar_1d",
                "operator_kind": "solver"
            },
            "bindings": {
                "input_artifact": "task.input_artifact",
                "config": "task.config",
                "output_artifact": "task.output_artifact"
            }
        },
        "dataset_contract": {},
        "orchestration_context": {},
        "runtime_hints": {
            "authority_mode": "agent_local",
            "execution_mode": "agent_native",
            "placement_tags": ["thermal", "solver"],
            "required_capabilities": ["kyuubiki.solver-rpc/v1"],
            "cache_scope": "none",
            "agent_fetchable": false,
            "operator_kind": "solver"
        }
    })
}
