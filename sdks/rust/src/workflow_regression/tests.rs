use super::*;

fn fixture() -> RegressionSuite {
    let request: Value =
        serde_json::from_str(include_str!("../../fixtures/load-ramp.workflow.json")).unwrap();
    RegressionSuite {
        schema_version: SUITE.into(),
        program: serde_json::from_str(include_str!("../../fixtures/load-ramp.gate.json")).unwrap(),
        workflows: vec![WorkflowPair {
            before: request["graph"].clone(),
            after: request["graph"].clone(),
        }],
    }
}

#[test]
fn reject_ambiguous_rules_and_a_bad_last_pair_before_any_submission() {
    let suite = fixture();
    suite.validate().unwrap();
    let reject = |edit: fn(&mut RegressionSuite)| {
        let mut bad = suite.clone();
        edit(&mut bad);
        assert!(bad.validate().is_err());
    };
    reject(|s| s.schema_version.push('2'));
    reject(|s| s.program.version = 2);
    reject(|s| s.program.metrics[0].absolute = f64::NAN);
    reject(|s| s.program.metrics[0].relative_percent = -1.);
    reject(|s| s.program.metrics[0].path = "/bad~2".into());
    reject(|s| s.program.metrics.push(s.program.metrics[0].clone()));
    reject(|s| s.program.cases[0].name = s.program.cases[1].name.clone());
    reject(|s| s.program.cases[0].inputs["start"] = Value::Null);
    reject(|s| s.program.allow_branch_changes = vec!["unknown".into()]);
    reject(|s| s.program.allow_branch_changes = vec!["*".into()]);
    reject(|s| s.workflows.resize(43, s.workflows[0].clone()));
    reject(|s| s.workflows[0].before["editor_subgraphs"] = json!([]));
    reject(|s| s.workflows[0].after["editor_results"] = json!({"version": 1}));
    reject(|s| {
        s.workflows.push(s.workflows[0].clone());
        s.workflows[1].after["id"] = json!("other");
    });
    let mut extra = serde_json::to_value(suite).unwrap();
    extra["program"]["metrics"][1]["relative_pct"] = json!(100);
    assert!(serde_json::from_value::<RegressionSuite>(extra).is_err());
}

#[test]
fn worst_margin_is_not_the_largest_absolute_delta() {
    let mut suite = fixture();
    suite.program.metrics.truncate(1);
    suite.program.metrics[0].path = "/nodes/*/d~1~0".into();
    suite.program.metrics[0].absolute = 0.125;
    suite.program.metrics[0].relative_percent = 1.;
    let (left, right) = suite.prepare().unwrap().pop().unwrap();
    let before = json!({"completed_nodes":["thin"],"skipped_nodes":["target","target__r2","target__r3"],
        "artifacts":{"thin.result":{"nodes":[{"d/~":-1000},{"d/~":0}]}}});
    let check = |values: Value| {
        let mut after = before.clone();
        after["artifacts"]["thin.result"]["nodes"] = values;
        let checks = compare::evaluate(&suite.program, &left, &right, &before, &after);
        assert_eq!(checks.len(), 1);
        checks[0].clone()
    };
    let worst = check(json!([{"d/~":-995},{"d/~":0.25}]));
    assert_eq!(worst["path"], "/nodes/1/d~1~0");
    assert_eq!(worst["count"], 2);
    assert_eq!(worst["allowed"], 0.125);
    assert_eq!(worst["pass"], false);
    assert_eq!(check(json!([{"d/~":-990},{"d/~":0.125}]))["pass"], true);
    for bad in [
        json!([]),
        json!([{}]),
        json!([{"d/~":-1000},{"d/~":"0"}]),
        Value::Null,
    ] {
        assert_eq!(check(bad)["kind"], "missing");
    }
}

#[test]
fn a_waiver_does_not_allow_contradictory_or_duplicate_decisions() {
    let mut suite = fixture();
    suite.program.metrics.truncate(1);
    suite.program.allow_branch_changes = vec!["target".into()];
    let (left, right) = suite.prepare().unwrap().pop().unwrap();
    let before = json!({"completed_nodes":["thin","target"],"skipped_nodes":["target__r2","target__r3"],
        "artifacts":{"thin.result":{"tip_displacement":0.0}},
        "branch_decisions":[{"node_id":"target","chosen_output":"if_true","predicate_result":true}]});
    let pass = |after: &Value| {
        compare::evaluate(&suite.program, &left, &right, &before, after)
            .iter()
            .all(|c| c["pass"] == true)
    };
    let mut after = before.clone();
    after["branch_decisions"][0]["predicate_result"] = json!(false);
    assert!(!pass(&after));
    after["branch_decisions"][0]["chosen_output"] = json!("if_false");
    assert!(pass(&after));
    let decision = &after["branch_decisions"][0];
    let duplicate = json!([decision, decision]);
    for bad in [duplicate, json!([]), json!([{}]), json!("not a list")] {
        after["branch_decisions"] = bad;
        assert!(!pass(&after));
    }
}
