use kyuubiki_headless_sdk::{
    WorkflowGraphDefinition, WorkflowIteration, workflow_edge, workflow_operator_fetch_entry,
};
use serde_json::{Value, json};

fn source() -> (WorkflowGraphDefinition, WorkflowIteration, Value) {
    let recipe: Value =
        serde_json::from_str(include_str!("../fixtures/load-ramp.iteration.json")).unwrap();
    (
        serde_json::from_value(recipe["graph"].clone()).unwrap(),
        serde_json::from_value(recipe["iteration"].clone()).unwrap(),
        recipe["input_artifacts"].clone(),
    )
}

#[test]
fn compiler_matches_the_exact_request_used_by_workbench_engine_and_live_agents() {
    let (graph, step, inputs) = source();
    let compiled = graph.try_repeat_until(step).unwrap();
    let expected: Value =
        serde_json::from_str(include_str!("../fixtures/load-ramp.workflow.json")).unwrap();
    assert_eq!(json!({"graph":compiled,"input_artifacts":inputs}), expected);
    let mut missing = compiled;
    missing.edges.retain(|e| e.id != "target__carry2.gate");
    assert!(missing.validate().is_err());
}

#[test]
fn optional_repetition_preserves_placement_and_operator_fetch_contracts() {
    let (mut graph, mut step, _) = source();
    graph
        .operator_fetch_plan
        .push(workflow_operator_fetch_entry("thin", "solve.bar_1d").with_version("1.2.3"));
    let node = graph.nodes.iter_mut().find(|n| n.id == "thin").unwrap();
    node.placement_tags = vec!["lane-a".into()];
    node.required_capabilities = vec!["axial".into()];
    step.max_rounds = 1;
    let once = graph.clone().try_repeat_until(step.clone()).unwrap();
    assert_eq!(json!(once), json!(graph));
    step.max_rounds = 32;
    let expanded = graph.try_repeat_until(step).unwrap();
    assert_eq!(expanded.operator_fetch_plan.len(), 32);
    let last = expanded.operator_fetch_plan.last().unwrap();
    assert_eq!(last.node_id, "thin__r32");
    assert_eq!(last.version.as_deref(), Some("1.2.3"));
    let node = expanded
        .nodes
        .iter()
        .find(|n| n.id == last.node_id)
        .unwrap();
    assert_eq!(node.placement_tags, ["lane-a"]);
    assert_eq!(node.required_capabilities, ["axial"]);
}

#[test]
fn feedback_rejects_incompatible_state_side_exits_and_ordinary_cycles() {
    let (graph, step, _) = source();
    for (node, port) in [("thin", "result"), ("start", "model"), ("wide", "unknown")] {
        let bad = WorkflowIteration::new(("start", "model"), (node, port), "target", 3);
        assert!(graph.clone().try_repeat_until(bad).is_err());
    }
    let mut typed = graph.clone();
    typed
        .nodes
        .iter_mut()
        .find(|n| n.id == "ramp")
        .unwrap()
        .outputs[0]
        .dataset_value = Some("other".into());
    assert!(typed.try_repeat_until(step.clone()).is_err());
    for exit in ["if_true", "if_false"] {
        let mut missing = graph.clone();
        missing.edges.retain(|e| e.from.port != exit);
        assert!(missing.try_repeat_until(step.clone()).is_err());
    }
    let mut bypass = graph.clone();
    bypass
        .edges
        .iter_mut()
        .find(|e| e.to.node == "reached")
        .unwrap()
        .from = workflow_edge("x", "compare", "pair", "reached", "pair", "artifact/pair").from;
    assert!(bypass.try_repeat_until(step.clone()).is_err());
    let mut cycle = graph;
    cycle.edges[0].from.node = "wide".into();
    assert!(cycle.try_repeat_until(step).is_err());
}

#[test]
fn repetition_rejects_collisions_and_counts_mapped_cases_at_their_upper_bound() {
    let (mut graph, mut step, _) = source();
    for bad in [0, 33] {
        step.max_rounds = bad;
        assert!(graph.clone().try_repeat_until(step.clone()).is_err());
    }
    step.max_rounds = 3;
    let mut collision = graph.clone();
    collision.edges[0].id = "target__carry2.value".into();
    assert!(collision.try_repeat_until(step.clone()).is_err());
    for node in &mut graph.nodes {
        if node.kind == "solve" {
            node.config = Some(json!({"map_cases":{"max_cases":32,"fields":["tip_displacement"]}}));
        }
    }
    graph.validate().unwrap();
    step.max_rounds = 32;
    assert!(
        graph
            .try_repeat_until(step)
            .unwrap_err()
            .to_string()
            .contains("2048")
    );
}
