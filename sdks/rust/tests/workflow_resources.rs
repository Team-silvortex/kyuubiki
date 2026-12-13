use kyuubiki_headless_sdk::{
    PhysicalResources, WorkflowGraphDefinition, workflow_graph, workflow_node,
    workflow_resources::{OperatorResourceManifest, ResourcePlan},
};
use serde_json::{Value, json};

const PACKAGE: &[u8] = include_bytes!("../examples/cantilever_lab/retest-workflow.json");
const MANIFEST: &str = include_str!("../examples/cantilever_lab/retest-operator.json");

fn operator() -> OperatorResourceManifest {
    serde_json::from_str(MANIFEST).unwrap()
}

fn graph() -> WorkflowGraphDefinition {
    let nodes = ["load-a", "load-b"]
        .map(|id| workflow_node(id, "extract").with_operator_id("extract.lab_displacement"));
    workflow_graph(
        "retest",
        "Retest",
        "1",
        vec!["load-a".into()],
        nodes.into(),
        vec![],
    )
}

fn reading(count: u32) -> Value {
    json!({"resource_id":"lab.read","unit":"reading","quantity":count,"basis":"per_use"})
}

#[test]
fn workbench_export_and_sdk_graph_agree_without_dispatching_or_rewriting_inputs() {
    let wb = ResourcePlan::from_workflow_package(PACKAGE, &[operator()]).unwrap();
    let mut g = graph();
    for node in &mut g.nodes {
        node.physical_resources = Some(serde_json::from_value(json!([reading(2)])).unwrap());
    }
    let before = serde_json::to_value(&g).unwrap();
    let plan = g.physical_resource_plan(&[operator()]).unwrap();
    assert_eq!(
        serde_json::to_value(wb.requirements()).unwrap(),
        serde_json::to_value(plan.requirements()).unwrap()
    );
    let rows = plan.requirements();
    assert_eq!(
        rows.iter()
            .map(|r| (r.resource_id.as_str(), r.quantity))
            .collect::<Vec<_>>(),
        [("lab.load", 2), ("lab.mount", 1), ("lab.read", 4)]
    );
    assert_eq!(rows[1].uses.len(), 2);
    assert_eq!(rows[1].uses[0].package_version.as_deref(), Some("1.0.0"));
    assert!(rows[2].uses[0].package_id.is_none());
    assert_eq!(serde_json::to_value(g).unwrap(), before);
}

#[test]
fn missing_packages_and_unknown_usage_differ_from_explicit_empty_lists() {
    let plan = ResourcePlan::from_workflow_package(PACKAGE, &[]).unwrap();
    assert_eq!(plan.undeclared_nodes(), ["load-a", "load-b"]);
    assert_eq!(plan.requirements()[0].quantity, 4);
    let g = graph();
    assert!(
        serde_json::to_value(&g).unwrap()["nodes"][0]
            .get("physical_resources")
            .is_none()
    );
    let mut old: Value = serde_json::from_str(MANIFEST).unwrap();
    old["operators"][0]
        .as_object_mut()
        .unwrap()
        .remove("physical_resources");
    let plan = g
        .physical_resource_plan(&[serde_json::from_value(old.clone()).unwrap()])
        .unwrap();
    assert_eq!(plan.undeclared_nodes(), ["load-a", "load-b"]);
    old["operators"][0]["physical_resources"] = json!([]);
    let explicit = g
        .physical_resource_plan(&[serde_json::from_value(old).unwrap()])
        .unwrap();
    assert!(explicit.undeclared_nodes().is_empty());
    assert!(explicit.requirements().is_empty());
}

#[test]
fn reject_conflicts_and_invalid_usage_before_aggregation() {
    for bad in [
        Value::Null,
        json!([reading(0)]),
        json!([reading(1), reading(2)]),
    ] {
        assert!(serde_json::from_value::<PhysicalResources>(bad).is_err());
    }
    let mut g = graph();
    assert!(g.physical_resource_plan(&[operator(), operator()]).is_err());
    for item in [
        json!({"resource_id":"lab.mount","unit":"mount","quantity":2,"basis":"per_workflow"}),
        json!({"resource_id":"lab.load","unit":"cycle","quantity":1,"basis":"per_workflow"}),
        json!({"resource_id":"lab.read","unit":"minute","quantity":1,"basis":"per_use"}),
    ] {
        g.nodes[0].physical_resources = Some(serde_json::from_value(json!([item])).unwrap());
        assert!(g.physical_resource_plan(&[operator()]).is_err());
    }
    let mut wb: Value = serde_json::from_slice(PACKAGE).unwrap();
    wb["workflow"]["graph"]["nodes"][1]["id"] = json!("load-a");
    assert!(
        ResourcePlan::from_workflow_package(&serde_json::to_vec(&wb).unwrap(), &[operator()])
            .is_err()
    );
}
