use kyuubiki_headless_sdk::{SdkError, WorkflowDatasetContract, WorkflowGraphDefinition};

#[test]
fn validates_reference_workflow_examples() {
    let dataset: WorkflowDatasetContract =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-dataset.json"))
            .expect("dataset example");
    dataset.validate().expect("dataset validates");

    let graph: WorkflowGraphDefinition =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-graph.json"))
            .expect("graph example");
    graph.validate().expect("graph validates");
}

#[test]
fn rejects_unknown_dataset_value_reference() {
    let mut graph: WorkflowGraphDefinition =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-graph.json"))
            .expect("graph example");
    graph.edges[0].dataset_value = Some("missing_value".into());
    match graph.validate() {
        Err(SdkError::Validation { errors }) => {
            assert!(errors.iter().any(|item| item.contains("missing_value")));
        }
        other => panic!("expected validation error, got {other:?}"),
    }
}

#[test]
fn rejects_empty_dataset_schema_ref_fields() {
    let mut dataset: WorkflowDatasetContract =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-dataset.json"))
            .expect("dataset example");
    dataset.values[0].schema_ref.as_mut().unwrap().schema = " ".into();
    match dataset.validate() {
        Err(SdkError::Validation { errors }) => {
            assert!(errors.iter().any(|item| item.contains("schema_ref.schema")));
        }
        other => panic!("expected validation error, got {other:?}"),
    }
}

#[test]
fn rejects_dataset_semantic_artifact_mismatch() {
    let mut graph: WorkflowGraphDefinition =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-graph.json"))
            .expect("graph example");
    graph.dataset_contract.as_mut().unwrap().values[0].semantic_type =
        Some("study_model/not_heat".into());
    match graph.validate() {
        Err(SdkError::Validation { errors }) => {
            assert!(errors.iter().any(|item| item.contains("semantic_type")));
        }
        other => panic!("expected validation error, got {other:?}"),
    }
}

#[test]
fn rejects_edge_dataset_value_that_disagrees_with_ports() {
    let mut graph: WorkflowGraphDefinition =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-graph.json"))
            .expect("graph example");
    graph.nodes[1].inputs[0].dataset_value = Some("heat_result".into());
    match graph.validate() {
        Err(SdkError::Validation { errors }) => {
            assert!(
                errors
                    .iter()
                    .any(|item| item.contains("does not match target input port dataset_value"))
            );
        }
        other => panic!("expected validation error, got {other:?}"),
    }
}

#[test]
fn validates_execution_hints() {
    let mut graph: WorkflowGraphDefinition =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-graph.json"))
            .expect("graph example");
    graph.dispatch_policy = Some("central_fetch".into());
    graph.placement_tags = vec!["mesh-enabled".into()];
    graph.required_capabilities = vec!["artifact-cache".into()];
    graph.operator_fetch_plan = vec![kyuubiki_headless_sdk::WorkflowOperatorFetchEntry {
        node_id: "thermal_solve".into(),
        operator_id: "solve.thermal.steady_state".into(),
        package_ref: Some("kyuubiki://operators/solve.thermal.steady_state".into()),
        version: Some("1.0.0".into()),
        integrity: Some("sha256:demo".into()),
        cache_scope: Some("agent".into()),
    }];
    graph.defaults = Some(kyuubiki_headless_sdk::WorkflowDefaults {
        max_parallel_solves: None,
        cache_policy: Some("cached".into()),
        orchestrated: Some(false),
        dispatch_policy: Some("central_fetch".into()),
        placement_tags: vec!["cpu".into()],
        required_capabilities: vec!["solver.thermal".into()],
    });
    graph.nodes[1].placement_tags = vec!["gpu-preferred".into()];
    graph.nodes[1].required_capabilities = vec!["solver.thermal".into()];
    graph.validate().expect("graph validates");
}

#[test]
fn parallel_bar_graph_preserves_placement_and_validates_bounded_parallelism() {
    use kyuubiki_headless_sdk::workflow_defaults;
    use serde_json::{Value, json};

    let request: Value =
        serde_json::from_str(include_str!("../fixtures/parallel-bars.workflow.json")).unwrap();
    let mut graph: WorkflowGraphDefinition =
        serde_json::from_value(request["graph"].clone()).unwrap();
    graph.validate().unwrap();
    assert_eq!(
        graph.defaults.as_ref().unwrap().max_parallel_solves,
        Some(2)
    );
    assert_eq!(graph.nodes[2].placement_tags, ["owned-live-owner"]);
    assert_eq!(graph.nodes[3].placement_tags, ["owned-live-peer"]);
    assert!(
        serde_json::to_value(workflow_defaults())
            .unwrap()
            .get("max_parallel_solves")
            .is_none()
    );
    for limit in [0, 1, 2, 8, 9] {
        graph.defaults = Some(workflow_defaults().with_max_parallel_solves(limit));
        assert_eq!(graph.validate().is_ok(), (1..=8).contains(&limit));
        assert_eq!(
            serde_json::to_value(&graph).unwrap()["defaults"]["max_parallel_solves"],
            limit
        );
    }
    for invalid in [json!(null), json!(-1), json!(1.5), json!("2"), json!(true)] {
        let mut value = request["graph"].clone();
        value["defaults"]["max_parallel_solves"] = invalid;
        assert!(serde_json::from_value::<WorkflowGraphDefinition>(value).is_err());
    }
}

#[test]
fn adaptive_graph_validates_templates_and_gated_edges_before_submission() {
    use kyuubiki_headless_sdk::workflow_node;
    use serde_json::{Value, json};
    let request: Value =
        serde_json::from_str(include_str!("../fixtures/adaptive-bars.workflow.json")).unwrap();
    let mut graph: WorkflowGraphDefinition =
        serde_json::from_value(request["graph"].clone()).unwrap();
    graph.validate().unwrap();
    let solve = graph.nodes.iter().find(|n| n.id == "solve_first").unwrap();
    let built = workflow_node("programmed", "solve")
        .with_config(json!({"on_error":"fail"}))
        .try_with_case_map(8, vec!["tip_displacement".into()])
        .unwrap();
    let settings = built.config.as_ref().unwrap();
    assert_eq!(settings["on_error"], "fail");
    assert_eq!(
        settings["map_cases"],
        solve.config.as_ref().unwrap()["map_cases"]
    );
    assert!(
        built
            .clone()
            .try_with_case_map(33, vec!["tip_displacement".into()])
            .is_err()
    );
    assert!(
        built
            .clone()
            .try_with_case_map(1, vec!["case_id".into()])
            .is_err()
    );
    assert!(
        built
            .clone()
            .try_with_case_map(1, vec!["v".into(), "v".into()])
            .is_err()
    );
    assert!(
        workflow_node("bad", "transform")
            .try_with_case_map(1, vec!["v".into()])
            .is_err()
    );
    graph.edges.retain(|e| e.to.port != "gate");
    assert!(graph.validate().is_err());
}

#[test]
fn rejects_invalid_dispatch_policy() {
    let mut graph: WorkflowGraphDefinition =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-graph.json"))
            .expect("graph example");
    graph.dispatch_policy = Some("mystery_mode".into());
    match graph.validate() {
        Err(SdkError::Validation { errors }) => {
            assert!(errors.iter().any(|item| item.contains("dispatch_policy")));
        }
        other => panic!("expected validation error, got {other:?}"),
    }
}

#[test]
fn planning_graphs_are_not_executable_when_boundary_kinds_do_not_match() {
    let graph: WorkflowGraphDefinition =
        serde_json::from_str(include_str!("../fixtures/examples.workflow-graph.json")).unwrap();
    graph.validate_for_execution().unwrap();
    let mut planning = graph.clone();
    planning.entry_nodes = graph.output_nodes.clone();
    planning.validate().unwrap();
    assert!(planning.validate_for_execution().is_err());
    planning.entry_nodes = graph.entry_nodes;
    planning.output_nodes = planning.entry_nodes.clone();
    planning.validate().unwrap();
    assert!(planning.validate_for_execution().is_err());
}
