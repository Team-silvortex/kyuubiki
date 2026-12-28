use super::*;

fn shared_fixture() -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/model-task-completion.json");
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

#[test]
#[ignore = "started by the isolated headless_live model_task_clients test"]
fn sdk_task_live() {
    let path =
        std::path::PathBuf::from(std::env::var_os("KYUUBIKI_TASK_COMPLETION_TRIAL").unwrap());
    let data: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let port = u16::try_from(data["port"].as_u64().unwrap()).unwrap();
    let session =
        KyuubikiSession::from_control_plane(&format!("http://127.0.0.1:{port}"), None).unwrap();
    let dispatcher = SessionModelActionDispatcher::new(&session);
    let receipts: Vec<_> = data["cases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|payload| {
            let action = if payload.get("task").is_some() {
                "operator_task_execute"
            } else {
                "operator_task_batch_execute"
            };
            let (plan, approval) = plan(action, payload.clone());
            execute_model_headless_plan(&dispatcher, &plan, Some(&approval), &Verifier).unwrap()
        })
        .collect();
    std::fs::write(
        path.with_extension("receipts"),
        serde_json::to_vec(&receipts).unwrap(),
    )
    .unwrap();
}

#[test]
fn sdk_batch_evidence_and_order_independent_case_binding_match_orchestra() {
    let fixture = shared_fixture();
    let mut batch = fixture["batch"].clone();
    let execute = |batch: &Value| {
        run(
            "operator_task_batch_execute",
            json!({"batch":batch}),
            fixture["execution"].clone(),
        )
        .status
    };
    assert_eq!(execute(&batch), ModelResearchExecutionStatus::Completed);
    batch["run_id"] = json!("different-run");
    assert_eq!(execute(&batch), ModelResearchExecutionStatus::Completed);
    batch["metadata"]["notes"] = json!({});
    assert_eq!(execute(&batch), ModelResearchExecutionStatus::Failed);
    for field in ["metadata", "case_metadata"] {
        let mut changed = fixture["batch"].clone();
        changed.as_object_mut().unwrap().remove(field);
        assert_eq!(execute(&changed), ModelResearchExecutionStatus::Failed);
    }
}

#[test]
fn model_receipts_must_satisfy_the_same_success_checks_as_orchestra() {
    let fixture = shared_fixture();
    let task = &fixture["batch"]["tasks"][0]["task_ir"];
    let execute = |output| run("operator_task_execute", json!({"task":task}), output).status;
    assert_eq!(
        execute(fixture["single"].clone()),
        ModelResearchExecutionStatus::Completed
    );
    for changes in fixture["invalid_agent_success"].as_array().unwrap() {
        let mut output = fixture["single"].clone();
        output["result"]
            .as_object_mut()
            .unwrap()
            .extend(changes.as_object().unwrap().clone());
        assert_eq!(
            execute(output),
            ModelResearchExecutionStatus::Failed,
            "{changes}"
        );
    }
    for changes in fixture["invalid_batch_success"].as_array().unwrap() {
        let mut output = fixture["execution"].clone();
        output
            .as_object_mut()
            .unwrap()
            .extend(changes.as_object().unwrap().clone());
        let receipt = run(
            "operator_task_batch_execute",
            json!({"batch":fixture["batch"]}),
            output,
        );
        assert_eq!(
            receipt.status,
            ModelResearchExecutionStatus::Failed,
            "{changes}"
        );
    }
}
