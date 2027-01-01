use super::prelude::*;
use serde_json::{Value, json};

mod package_binding;

#[test]
fn canonical_json_sorts_nested_object_keys() {
    let value = json!({
        "z": 1,
        "a": {
            "b": true,
            "a": null
        },
        "list": [
            {
                "y": 2,
                "x": 1
            }
        ]
    });

    assert_eq!(
        canonical_json(&value),
        r#"{"a":{"a":null,"b":true},"list":[{"x":1,"y":2}],"z":1}"#
    );
}

#[test]
fn canonical_json_encodes_floats_without_exponent_notation() {
    let value = json!({
        "a": 160.0,
        "b": 1.2e-5,
        "c": 7.0e10,
        "d": 0.33
    });

    assert_eq!(
        canonical_json(&value),
        r#"{"a":160.0,"b":0.000012,"c":70000000000.0,"d":0.33}"#
    );
}

#[test]
fn canonical_json_sha256_is_order_independent() {
    assert_eq!(
        crate::canonical_json_sha256(&json!({"b": 2, "a": 1})),
        crate::canonical_json_sha256(&json!({"a": 1, "b": 2}))
    );
}

#[test]
fn operator_task_digest_matches_elixir_golden_fixture() {
    let task = golden_task_fixture(None);

    assert_eq!(
        compute_operator_task_digest(&task).expect("digest should compute"),
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f"
    );
}

#[test]
fn operator_task_digest_matches_elixir_float_golden_fixture() {
    let task = golden_float_task_fixture();

    assert_eq!(
        compute_operator_task_digest(&task).expect("digest should compute"),
        "d87818ffb27cc8f01e6a360f973ebf1d40025362b28cda0909078b99cd6139b7"
    );
}

#[test]
fn operator_task_digest_matches_fractional_schema_fixture() {
    let task: Value = serde_json::from_str(include_str!(
        "../../../../../../schemas/examples.operator-task-ir-float.json"
    ))
    .expect("fractional fixture should parse");

    assert_eq!(
        compute_operator_task_digest(&task).expect("digest should compute"),
        task["integrity"]["task_digest"]
            .as_str()
            .expect("fixture should carry task digest")
    );
    verify_operator_task_digest(&task).expect("fixture digest should verify");
}

#[test]
fn operator_task_digest_verifier_rejects_tampering() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["config"]["alpha"] = json!(false);

    assert_eq!(
        verify_operator_task_digest(&task),
        Err(OperatorTaskDigestError::Mismatch {
            expected: "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f"
                .to_string(),
            actual: "18a4f75f84d8a7c846934ae77eba61d40b7d1a8d45f7b29d7f31fe951e4008fd".to_string()
        })
    );
}

#[test]
fn prepared_task_agrees_with_standalone_checks_and_preserves_failure_order() {
    use crate::{
        OperatorTaskPreparationError as Error, PreparedOperatorTask, seal_operator_task_digest,
    };
    for encoding in [crate::TASK_DIGEST_FIXED15_V1, crate::TASK_DIGEST_TYPED_V2] {
        let mut task = golden_task_fixture(None);
        seal_operator_task_digest(&mut task, encoding).unwrap();
        let prepared = PreparedOperatorTask::verify(&task).unwrap();
        assert_eq!(
            prepared.summary,
            summarize_operator_task_execution_checked(&task).unwrap()
        );
        assert_eq!(
            prepared.preview,
            preview_operator_task_execution(&task).unwrap()
        );
        assert_eq!(
            prepared.admission_report,
            check_operator_task_admission(&task).unwrap()
        );
        let capability = crate::SolverExecutionCapability::agent_builtin();
        assert_eq!(
            prepared.check_capability(&capability),
            crate::check_operator_task_execution_capability(&task, &capability).unwrap()
        );

        task["runtime_hints"]["agent_fetchable"] = json!(false);
        task["execution_program"]["program_id"] = json!("transform.other");
        assert!(matches!(
            PreparedOperatorTask::verify(&task),
            Err(Error::Digest(_))
        ));
        seal_operator_task_digest(&mut task, encoding).unwrap();
        assert!(matches!(
            PreparedOperatorTask::verify(&task),
            Err(Error::Summary(_))
        ));
        task["execution_program"]["program_id"] = task["operator"]["id"].clone();
        seal_operator_task_digest(&mut task, encoding).unwrap();
        let Err(Error::Admission(report)) = PreparedOperatorTask::verify(&task) else {
            panic!("a valid seal must not bypass admission")
        };
        assert!(!report.accepted);
        assert_eq!(*report, check_operator_task_admission(&task).unwrap());
    }
}

#[test]
fn operator_task_execution_summary_exposes_agent_ready_fields() {
    let task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));

    let summary = summarize_operator_task_execution(&task).expect("summary should build");

    assert_eq!(summary.task_id, "fixture-task");
    assert_eq!(summary.operator_id, "transform.fixture");
    assert_eq!(summary.operator_kind, "transform");
    assert_eq!(summary.program_id, "transform.fixture");
    assert_eq!(summary.program_kind, "transform");
    assert_eq!(summary.runtime_protocol, "kyuubiki.operator-execution/v1");
    assert_eq!(summary.abi_kind, "operator_task");
    assert_eq!(summary.entrypoint_kind, "operator_id");
    assert_eq!(
        summary.package_ref.as_deref(),
        Some("orchestra://operator-package/transform.fixture")
    );
    assert_eq!(
        summary.authority_mode.as_deref(),
        Some("central_operator_library")
    );
    assert_eq!(summary.execution_mode.as_deref(), Some("orchestra_fetch"));
    assert_eq!(summary.cache_scope.as_deref(), Some("job"));
    assert_eq!(summary.agent_fetchable, Some(true));
}

#[test]
fn packaged_solver_uses_operator_abi_without_shadowing_builtin_rpc() {
    let mut task = golden_task_fixture(None);
    task["operator"]["id"] = json!("solve.external_q9");
    for pointer in [
        "/operator/execution/package_ref",
        "/execution_program/package_ref",
        "/runtime_hints/package_ref",
    ] {
        *task.pointer_mut(pointer).unwrap() =
            json!("orchestra://operator-package/solve.external_q9");
    }
    task["operator"]["kind"] = json!("solver");
    task["execution_program"]["program_id"] = json!("solve.external_q9");
    task["execution_program"]["program_kind"] = json!("solver");
    task["execution_program"]["entrypoint"]["name"] = json!("solve.external_q9");
    task["execution_program"]["entrypoint"]["operator_kind"] = json!("solver");
    task["runtime_hints"]["operator_kind"] = json!("solver");
    assert!(
        summarize_operator_task_execution(&task).is_err(),
        "placeholder is not a solver pin"
    );
    task["execution_program"]["package_version"] = json!("0.1.0");
    task["runtime_hints"]["package_version"] = json!("0.1.0");
    crate::seal_operator_task_digest(&mut task, crate::TASK_DIGEST_TYPED_V2).unwrap();
    let admitted = crate::PreparedOperatorTask::verify(&task).expect("external solver JSON ABI");
    assert_eq!(
        admitted.preview.dispatch_route,
        "fetch_package_then_operator_task"
    );
    for reference in [
        Value::Null,
        json!("builtin://external_q9"),
        json!("https://untrusted/package"),
    ] {
        let mut bad = task.clone();
        for pointer in [
            "/operator/execution/package_ref",
            "/execution_program/package_ref",
            "/runtime_hints/package_ref",
        ] {
            *bad.pointer_mut(pointer).unwrap() = reference.clone();
        }
        assert!(summarize_operator_task_execution(&bad).is_err());
    }
    let mut bad = task.clone();
    bad["execution_program"]["entrypoint"]["name"] = json!("solve.other");
    assert!(summarize_operator_task_execution(&bad).is_err());
    let mut bad = task.clone();
    bad["execution_program"]["package_version"] = Value::Null;
    bad["runtime_hints"]["package_version"] = Value::Null;
    assert!(summarize_operator_task_execution(&bad).is_err());
    let mut builtin_ids: Vec<_> = crate::RpcProtocolDescriptor::solver_agent_default()
        .methods
        .into_iter()
        .filter_map(|method| {
            let value = serde_json::to_value(method).unwrap();
            value
                .as_str()?
                .strip_prefix("solve_")
                .map(|name| format!("solve.{name}"))
        })
        .collect();
    builtin_ids.extend([
        // Defined in the wire protocol, but not advertised by the default Agent.
        "solve.frame_2d_p_delta_path".into(),
        "solve.stokes_flow_quad_2d".into(),
        "solve.stokes_flow_triangle_2d".into(),
    ]);
    for id in builtin_ids {
        let mut bad = task.clone();
        bad["operator"]["id"] = json!(id);
        bad["execution_program"]["program_id"] = json!(id);
        bad["execution_program"]["entrypoint"]["name"] = json!(id);
        let error = summarize_operator_task_execution_checked(&bad).unwrap_err();
        assert_eq!(
            error.code,
            OperatorTaskSummaryErrorCode::ExecutionAbiMismatch,
            "{id}"
        );
    }
}

#[test]
fn operator_task_execution_preview_exposes_central_package_dispatch() {
    let task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));

    let preview = preview_operator_task_execution(&task).expect("preview should build");

    assert_eq!(preview.task_id, "fixture-task");
    assert_eq!(preview.operator_id, "transform.fixture");
    assert_eq!(preview.operator_kind, "transform");
    assert_eq!(preview.dispatch_route, "fetch_package_then_operator_task");
    assert!(preview.package_fetch_required);
    assert_eq!(preview.package_readiness_gate, "central_package_readiness");
    assert_eq!(preview.result_serialization, "json");
    assert!(!preview.offline_runnable);
    assert_eq!(preview.dispatch_warnings, Vec::<String>::new());
}

#[test]
fn operator_task_execution_preview_exposes_local_offline_dispatch() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["execution_program"]["package_ref"] = json!("bundle://operators/transform.fixture");
    task["operator"]["execution"]["package_ref"] = json!("bundle://operators/transform.fixture");
    task["runtime_hints"]["package_ref"] = json!("bundle://operators/transform.fixture");
    task["runtime_hints"]["authority_mode"] = json!("offline_mesh");
    task["runtime_hints"]["execution_mode"] = json!("local_bundle");
    task["runtime_hints"]["agent_fetchable"] = json!(false);

    let preview = preview_operator_task_execution(&task).expect("preview should build");

    assert_eq!(preview.dispatch_route, "local_operator_task");
    assert!(!preview.package_fetch_required);
    assert_eq!(preview.package_readiness_gate, "local_package_readiness");
    assert!(preview.offline_runnable);
}

#[test]
fn operator_task_execution_preview_rejects_inconsistent_task_ir() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["runtime_hints"]["operator_kind"] = json!("solver");

    let error =
        preview_operator_task_execution(&task).expect_err("preview should reuse summary checks");

    assert_eq!(error.code, OperatorTaskSummaryErrorCode::MirrorMismatch);
    assert!(
        error
            .message
            .contains("runtime_hints.operator_kind must match operator.kind")
    );
}

#[test]
fn operator_task_execution_summary_rejects_inconsistent_abi() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["execution_program"]["abi"]["kind"] = json!("solver_rpc");

    let error = summarize_operator_task_execution(&task).expect_err("abi should be rejected");

    assert!(error.contains("inconsistent runtime protocol, abi, or entrypoint"));
}

#[test]
fn checked_operator_task_summary_reports_structured_error_codes() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["execution_program"]["abi"]["kind"] = json!("solver_rpc");

    let error =
        summarize_operator_task_execution_checked(&task).expect_err("abi should be rejected");

    assert_eq!(
        error.code,
        OperatorTaskSummaryErrorCode::ExecutionAbiMismatch
    );
    assert!(
        error
            .message
            .contains("inconsistent runtime protocol, abi, or entrypoint")
    );
}

#[test]
fn operator_task_execution_summary_rejects_inconsistent_operator_kind_mirrors() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["runtime_hints"]["operator_kind"] = json!("solver");

    let error = summarize_operator_task_execution(&task).expect_err("kind mirror should fail");

    assert!(error.contains("runtime_hints.operator_kind must match operator.kind"));
}

#[test]
fn operator_task_execution_summary_rejects_inconsistent_entrypoint_kind_mirror() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["execution_program"]["entrypoint"]["operator_kind"] = json!("export");

    let error =
        summarize_operator_task_execution(&task).expect_err("entrypoint kind mirror should fail");

    assert!(error.contains("execution_program.entrypoint.operator_kind must match operator.kind"));
}

#[test]
fn operator_task_execution_summary_rejects_inconsistent_package_ref_mirrors() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["runtime_hints"]["package_ref"] = json!("orchestra://operator-package/wrong");

    let error =
        summarize_operator_task_execution(&task).expect_err("package ref mirror should fail");

    assert!(error.contains("runtime_hints.package_ref must match execution_program.package_ref"));
}

#[test]
fn operator_task_execution_summary_rejects_inconsistent_package_version_mirror() {
    let mut task = golden_task_fixture(Some(
        "86c14d1f22af9d14ab35669a2fcb869afab097a9883e6deabf92a362d8f4469f",
    ));
    task["runtime_hints"]["package_version"] = json!("1.0.0");

    let error =
        summarize_operator_task_execution(&task).expect_err("package version mirror should fail");

    assert!(
        error
            .contains("runtime_hints.package_version must match execution_program.package_version")
    );
}

#[test]
fn operator_task_admission_accepts_coherent_central_and_offline_routes() {
    let central = golden_task_fixture(None);
    let central_report =
        check_operator_task_admission(&central).expect("central task should summarize");
    assert!(central_report.accepted);
    assert!(central_report.violations.is_empty());

    let mut offline = central;
    offline["execution_program"]["package_ref"] = json!("bundle://operators/transform.fixture");
    offline["operator"]["execution"]["package_ref"] = json!("bundle://operators/transform.fixture");
    offline["runtime_hints"]["package_ref"] = json!("bundle://operators/transform.fixture");
    offline["runtime_hints"]["authority_mode"] = json!("offline_mesh");
    offline["runtime_hints"]["execution_mode"] = json!("local_bundle");
    offline["runtime_hints"]["cache_scope"] = json!("none");
    offline["runtime_hints"]["agent_fetchable"] = json!(false);

    let offline_report =
        check_operator_task_admission(&offline).expect("offline task should summarize");
    assert!(offline_report.accepted);
    assert!(offline_report.violations.is_empty());
}

#[test]
fn operator_task_admission_rejects_digest_valid_authority_downgrades() {
    let mut task = golden_task_fixture(None);
    task["runtime_hints"]["authority_mode"] = json!("offline_mesh");

    let report = check_operator_task_admission(&task).expect("task should summarize");
    assert!(!report.accepted);
    let codes = report
        .violations
        .iter()
        .map(|violation| violation.code.as_str())
        .collect::<Vec<_>>();
    assert!(codes.contains(&"agent_fetch_requires_central_authority"));
    assert!(codes.contains(&"orchestra_fetch_requires_central_authority"));
    assert!(codes.contains(&"local_authority_forbids_orchestra_package"));
}

#[test]
fn operator_task_admission_rejects_coherent_but_wrong_central_package_identity() {
    let mut task = golden_task_fixture(None);
    for pointer in [
        "/operator/execution/package_ref",
        "/execution_program/package_ref",
        "/runtime_hints/package_ref",
    ] {
        *task.pointer_mut(pointer).expect("package ref pointer") =
            json!("orchestra://operator-package/transform.other");
    }

    let report = check_operator_task_admission(&task).expect("task should summarize");
    assert!(!report.accepted);
    assert_eq!(report.violations.len(), 1);
    assert_eq!(report.violations[0].code, "central_package_ref_mismatch");
}

#[test]
fn operator_task_admission_rejects_unbounded_or_duplicate_routing_values() {
    let mut task = golden_task_fixture(None);
    task["runtime_hints"]["required_capabilities"] = json!(["solver", "solver"]);
    task["runtime_hints"]["placement_tags"] = json!([42]);

    let report = check_operator_task_admission(&task).expect("task should summarize");
    let codes = report
        .violations
        .iter()
        .map(|violation| violation.code.as_str())
        .collect::<Vec<_>>();
    assert!(codes.contains(&"routing_value_duplicate"));
    assert!(codes.contains(&"routing_value_not_string"));
}

#[test]
fn operator_task_admission_rejects_resolution_path_traversal() {
    let mut task = golden_task_fixture(None);
    task["operator"]["id"] = json!("../transform.fixture");
    task["execution_program"]["program_id"] = json!("../transform.fixture");
    task["execution_program"]["entrypoint"]["name"] = json!("../transform.fixture");
    task["execution_program"]["package_ref"] =
        json!("orchestra://operator-package/../transform.fixture");
    task["operator"]["execution"]["package_ref"] =
        json!("orchestra://operator-package/../transform.fixture");
    task["runtime_hints"]["package_ref"] =
        json!("orchestra://operator-package/../transform.fixture");

    let report = check_operator_task_admission(&task).expect("task should summarize");
    assert!(!report.accepted);
    assert!(
        report
            .violations
            .iter()
            .any(|violation| violation.code == "operator_id_unsafe_for_resolution")
    );
}

fn golden_task_fixture(task_digest: Option<&str>) -> Value {
    let mut task = json!({
        "schema_version": OPERATOR_TASK_IR_SCHEMA,
        "task_id": "fixture-task",
        "operator": {
            "id": "transform.fixture",
            "family": "fixture",
            "kind": "transform",
            "execution": {
                "package_ref": "orchestra://operator-package/transform.fixture"
            }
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
            "x": 1
        },
        "config": {
            "alpha": true
        },
        "execution_program": {
            "schema_version": "kyuubiki.operator-execution-program/v1",
            "program_id": "transform.fixture",
            "program_family": "fixture",
            "program_kind": "transform",
            "operator_category_id": null,
            "package_ref": "orchestra://operator-package/transform.fixture",
            "package_version": "library-managed",
            "package_integrity": null,
            "runtime_protocol": "kyuubiki.operator-execution/v1",
            "abi": {
                "kind": "operator_task",
                "input_encoding": "json",
                "output_encoding": "json"
            },
            "entrypoint": {
                "kind": "operator_id",
                "name": "transform.fixture",
                "operator_kind": "transform"
            },
            "bindings": {
                "input_artifact": "task.input_artifact",
                "config": "task.config",
                "output_artifact": "task.output_artifact"
            },
            "node_binding": {
                "node_id": null,
                "input_ports": [],
                "output_ports": []
            }
        },
        "dataset_contract": {},
        "orchestration_context": {},
        "runtime_hints": {
            "authority_mode": "central_operator_library",
            "execution_mode": "orchestra_fetch",
            "source_ref": null,
            "package_ref": "orchestra://operator-package/transform.fixture",
            "package_version": "library-managed",
            "placement_tags": [],
            "required_capabilities": [],
            "cache_scope": "job",
            "agent_fetchable": true,
            "operator_kind": "transform"
        }
    });

    if let Some(digest) = task_digest {
        task["integrity"] = json!({
            "task_digest": digest
        });
    }

    task
}

fn golden_float_task_fixture() -> Value {
    json!({
        "schema_version": OPERATOR_TASK_IR_SCHEMA,
        "task_id": "float-fixture-task",
        "operator": {
            "id": "transform.float_fixture",
            "family": "fixture",
            "kind": "transform",
            "execution": {
                "package_ref": "orchestra://operator-package/transform.float_fixture"
            }
        },
        "descriptor_authoring": {
            "schema_version": "kyuubiki.operator-descriptor-authoring/v1",
            "mode": "rust_native",
            "runtime": "rust",
            "source": "float_fixture",
            "hot_reloadable": false,
            "execution_language": "language_neutral"
        },
        "node": {},
        "input_artifact": {
            "temperature_delta": 160.0,
            "thermal_expansion": 1.2e-5,
            "youngs_modulus": 70.0e9,
            "poisson_ratio": 0.33
        },
        "config": {
            "constraint_factor": 0.7
        },
        "execution_program": {
            "schema_version": "kyuubiki.operator-execution-program/v1",
            "program_id": "transform.float_fixture",
            "program_family": "fixture",
            "program_kind": "transform",
            "operator_category_id": null,
            "package_ref": "orchestra://operator-package/transform.float_fixture",
            "package_version": "library-managed",
            "package_integrity": null,
            "runtime_protocol": "kyuubiki.operator-execution/v1",
            "abi": {
                "kind": "operator_task",
                "input_encoding": "json",
                "output_encoding": "json"
            },
            "entrypoint": {
                "kind": "operator_id",
                "name": "transform.float_fixture",
                "operator_kind": "transform"
            },
            "bindings": {
                "input_artifact": "task.input_artifact",
                "config": "task.config",
                "output_artifact": "task.output_artifact"
            },
            "node_binding": {
                "node_id": null,
                "input_ports": [],
                "output_ports": []
            }
        },
        "dataset_contract": {},
        "orchestration_context": {},
        "runtime_hints": {
            "authority_mode": "central_operator_library",
            "execution_mode": "orchestra_fetch",
            "source_ref": null,
            "package_ref": "orchestra://operator-package/transform.float_fixture",
            "package_version": "library-managed",
            "placement_tags": [],
            "required_capabilities": [],
            "cache_scope": "job",
            "agent_fetchable": true,
            "operator_kind": "transform"
        }
    })
}
