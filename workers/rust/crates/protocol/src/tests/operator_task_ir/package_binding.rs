use super::golden_task_fixture;
use crate::{
    OperatorTaskSummaryErrorCode, summarize_operator_task_execution,
    summarize_operator_task_execution_checked, verify_operator_task_digest,
};
use serde_json::{Value, json};

#[test]
fn solver_rpc_binds_to_registered_method_even_outside_the_agent_task_subset() {
    for (id, method, expected) in [
        (
            "solve.external_q9",
            "solve_external_q9",
            Some(OperatorTaskSummaryErrorCode::ExecutionAbiMismatch),
        ),
        (
            "solve.stokes_flow_quad_2d",
            "solve_beam_1d",
            Some(OperatorTaskSummaryErrorCode::EntrypointMismatch),
        ),
        (
            "solve.stokes_flow_quad_2d",
            "solve_stokes_flow_plane_quad_2d",
            None,
        ),
    ] {
        let mut task = golden_task_fixture(None);
        task["operator"] = json!({"id":id,"kind":"solver"});
        task["runtime_hints"]["operator_kind"] = json!("solver");
        let program = &mut task["execution_program"];
        program["program_id"] = json!(id);
        program["program_kind"] = json!("solver");
        program["runtime_protocol"] = json!("kyuubiki.solver-rpc/v1");
        program["abi"]["kind"] = json!("solver_rpc");
        program["entrypoint"] = json!({"name":method,"kind":"solver_method"});
        let result = summarize_operator_task_execution_checked(&task);
        assert_eq!(
            result.err().map(|error| error.code),
            expected,
            "{id}: {method}"
        );
    }
}

#[test]
fn project_package_kinds_compile_to_canonical_task_kinds_without_rewriting_the_pin() {
    for kind in [
        "extract",
        "transform",
        "solver",
        "workflow_bridge",
        "export",
        "solve",
        "unknown",
    ] {
        let id = "demo.operation";
        let pin = crate::ProjectOperatorPin {
            package_id: "demo".into(),
            package_version: "0.1.0".into(),
            manifest_sha256: "a".repeat(64),
            entrypoint_sha256: "b".repeat(64),
            operators: vec![crate::ProjectOperatorEntry {
                operator_id: id.into(),
                kind: kind.into(),
            }],
        };
        let result =
            crate::build_project_operator_task("project", &pin, id, "task", json!({}), json!({}));
        if kind == "unknown" {
            assert_eq!(result.unwrap_err(), "project_operator_invalid_pin");
            continue;
        }
        let mut task = result.unwrap();
        let expected = if kind == "solve" { "solver" } else { kind };
        assert_eq!(pin.operators[0].kind, kind);
        assert_eq!(task["operator"]["kind"], expected);
        assert_eq!(task["execution_program"]["program_kind"], expected);
        assert_eq!(
            task["execution_program"]["entrypoint"]["operator_kind"],
            expected
        );
        assert_eq!(task["runtime_hints"]["operator_kind"], expected);
        assert_eq!(task["execution_program"]["abi"]["kind"], "operator_task");
        if kind == "solve" {
            for pointer in [
                "/operator/kind",
                "/execution_program/program_kind",
                "/execution_program/entrypoint/operator_kind",
                "/runtime_hints/operator_kind",
            ] {
                *task.pointer_mut(pointer).unwrap() = json!(kind);
            }
            assert!(
                summarize_operator_task_execution(&task).is_err(),
                "graph spelling is not valid Task IR"
            );
        }
    }
}

#[test]
fn task_version_can_resolve_a_placeholder_but_cannot_override_a_pinned_descriptor() {
    let mut task = golden_task_fixture(None);
    task["execution_program"]["package_version"] = json!("0.2.0");
    task["runtime_hints"]["package_version"] = json!("0.2.0");
    for version in ["library-managed", "0.2.0"] {
        task["operator"]["execution"]["package_version"] = json!(version);
        summarize_operator_task_execution(&task).expect("valid version binding");
    }
    task["operator"]["execution"]["package_version"] = json!("0.1.0");
    let error = summarize_operator_task_execution_checked(&task).unwrap_err();
    assert_eq!(error.code, OperatorTaskSummaryErrorCode::MirrorMismatch);
    assert!(error.message.contains("operator.execution.package_version"));
}

#[test]
fn sealed_task_still_requires_valid_program_and_binding_fields() {
    for (path, value) in [
        (
            "/execution_program/schema_version",
            json!("kyuubiki.operator-execution-program/v0"),
        ),
        ("/execution_program/package_version", json!(17)),
        ("/runtime_hints/package_ref", json!(false)),
        ("/operator/execution/package_version", json!([])),
    ] {
        let mut task = golden_task_fixture(None);
        let (parent, key) = path.rsplit_once('/').unwrap();
        task.pointer_mut(parent).unwrap()[key] = value;
        crate::seal_operator_task_digest(&mut task, crate::TASK_DIGEST_TYPED_V2).unwrap();
        let error = summarize_operator_task_execution_checked(&task).unwrap_err();
        assert_eq!(error.code, OperatorTaskSummaryErrorCode::Invalid);
    }
}

#[test]
fn descriptor_integrity_pins_cannot_be_removed_or_replaced_by_resealing() {
    let digest = "a".repeat(64);
    let canonical = json!({"algorithm":"sha256","digest":digest});
    for authored in [canonical.clone(), json!({"sha256":digest})] {
        let mut task = golden_task_fixture(None);
        task["operator"]["execution"]["integrity"] = authored;
        task["execution_program"]["package_integrity"] = canonical.clone();
        let error = summarize_operator_task_execution_checked(&task).unwrap_err();
        assert_eq!(error.code, OperatorTaskSummaryErrorCode::MissingField);
        task["execution_program"]["package_version"] = json!("0.1.0");
        task["runtime_hints"]["package_version"] = json!("0.1.0");
        summarize_operator_task_execution(&task).unwrap();
        for changed in [
            Value::Null,
            json!({"algorithm":"sha256","digest":"b".repeat(64)}),
        ] {
            task["execution_program"]["package_integrity"] = changed;
            crate::seal_operator_task_digest(&mut task, crate::TASK_DIGEST_TYPED_V2).unwrap();
            verify_operator_task_digest(&task).unwrap();
            let error = summarize_operator_task_execution_checked(&task).unwrap_err();
            assert_eq!(error.code, OperatorTaskSummaryErrorCode::MirrorMismatch);
        }
    }
}
