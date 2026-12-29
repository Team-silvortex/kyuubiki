use super::{qualifications, read_json, recalibration_tests::current};
use serde_json::{Value, json};

fn source_scope(tensor: &Value, module: &str, paradigm: &str, name: &str) -> Value {
    qualifications::evaluate(tensor, module, paradigm)
        .into_iter()
        .find(|row| row["id"] == name)
        .unwrap_or_else(|| panic!("missing scenario {name}"))
}

#[test]
fn source_handoff_requires_its_own_proof_and_does_not_qualify_the_installation() {
    let (_, mut tensor, _, _) = current();
    for (module, paradigm, id) in [
        ("sdk-headless", "runtime_api", "rust-callback-draft-return"),
        (
            "workbench-shell",
            "sdk_headless",
            "workbench-rust-study-session",
        ),
        (
            "orchestra-control-plane",
            "workflow_composition",
            "orchestra-study-session-reconciliation",
        ),
    ] {
        let verified = source_scope(&tensor, module, paradigm, id);
        assert_eq!(verified["met"], true, "{id}");
        assert_eq!(verified["achieved_grade"], "verified");
        assert_eq!(verified["retained_receipts"].as_array().unwrap().len(), 1);
        let claim = &verified["retained_receipts"][0]["claim_id"];
        let claims = tensor["evidence_claims"].as_array_mut().unwrap();
        claims.iter_mut().find(|c| c["id"] == *claim).unwrap()["status"] = json!("partial");
        let withdrawn = source_scope(&tensor, module, paradigm, id);
        assert_eq!(withdrawn["met"], false, "{id}");
        assert_eq!(withdrawn["retained_receipts"], json!([]));
    }
    let workbench = |id| source_scope(&tensor, "workbench-shell", "sdk_headless", id);
    assert_eq!(workbench("workbench-four-client-execution")["met"], true);
    assert_eq!(workbench("workbench-headless-portable-rust")["met"], true);
}

#[test]
fn file_ownership_and_takeover_do_not_certify_a_changed_goal_handback() {
    let (root, mut tensor, _, matrix) = current();
    let id = "workbench-installed-change-and-redelegate";
    let index = tensor["qualification_requirements"]
        .as_array()
        .unwrap()
        .iter()
        .position(|rule| rule["id"] == id)
        .unwrap();
    let rule = &mut tensor["qualification_requirements"][index];
    assert_eq!(rule["target"], "qualified");
    assert_eq!(rule["dimension"], "ux_closure");
    // Even once the real trial is registered, test the counterfactual without it.
    let unrelated = json!([
        "workbench-source-document-save-ownership",
        "hub-source-document-selection-ownership",
        "workbench-installed-lese-signed-takeover-3106",
        "workbench-installed-lese-held-write-3103",
    ]);
    for claim in rule["claims"].as_array().unwrap() {
        assert!(!unrelated.as_array().unwrap().contains(claim));
    }
    rule["claims"] = json!([]);
    let handback = source_scope(&tensor, "workbench-shell", "gui_automation", id);
    assert_eq!(handback["met"], false);
    assert_eq!(handback["achieved_grade"], "unassessed");
    assert_eq!(handback["retained_receipts"], json!([]));

    // This installed claim has the right axes and grade, but its retained
    // receipt belongs to takeover, not to returning work after a change.
    let takeover = "workbench-installed-lese-signed-takeover-3106";
    qualifications::validate_config(&root, &tensor, &matrix).unwrap();
    tensor["qualification_requirements"][index]["claims"] = json!([takeover]);
    let error = qualifications::validate_config(&root, &tensor, &matrix).unwrap_err();
    assert!(
        error.contains(takeover) && error.contains("exactly one named scope"),
        "{error}"
    );
}

#[test]
fn retained_handoff_counts_distinguish_drained_nodes_from_solver_starts() {
    let (root, tensor, _, _) = current();
    let receipt = |module, paradigm, id| {
        let row = source_scope(&tensor, module, paradigm, id);
        let path = row["retained_receipts"][0]["path"].as_str().unwrap();
        read_json(&root, path).unwrap()
    };
    let installed = source_scope(
        &tensor,
        "workbench-shell",
        "sdk_headless",
        "workbench-installed-study-session",
    );
    assert_eq!(installed["target_grade"], "qualified");
    assert_eq!(installed["met"], false);
    assert_eq!(installed["retained_receipts"], json!([]));

    let single = receipt("sdk-headless", "runtime_api", "rust-callback-draft-return");
    assert_eq!(single["workbench_job_writes"], json!([]));
    assert_eq!(single["cancelled_late_display"], true);
    assert_eq!(single["wrong_input_rejected"], true);
    let sum = |row: &Value| {
        row.as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_u64().unwrap())
            .sum::<u64>()
    };
    assert_eq!(sum(&single["agent_starts"]), 1);

    let same_job = receipt(
        "workbench-shell",
        "sdk_headless",
        "workbench-rust-study-session",
    );
    let recovery = receipt(
        "orchestra-control-plane",
        "workflow_composition",
        "orchestra-study-session-reconciliation",
    );
    let flows = same_job["workflows"].as_array().unwrap();
    assert_eq!(flows.len(), 2);
    assert_ne!(flows[0]["job_id"], flows[1]["job_id"]);
    for (id, requested, reached, starts, completed, skipped) in [
        (
            "workflow.heat-to-thermo-quad-2d",
            [2, 3, 8],
            [2, 3, 8],
            [1, 0, 1],
            8,
            0,
        ),
        ("load-ramp", [5, 13, 27], [6, 14, 27], [2, 2, 0], 18, 9),
    ] {
        let run = flows.iter().find(|flow| flow["workflow_id"] == id).unwrap();
        assert_ne!(run["job_id"], run["control_job_id"]);
        assert_eq!(
            run["controllers"],
            json!(["workbench", "headless", "workbench"])
        );
        assert_eq!(run["requested_stops"], json!(requested));
        assert_eq!(run["resolved_counts"], json!(reached));
        assert_eq!(run["completed"], completed);
        assert_eq!(run["skipped"], skipped);
        assert_eq!(run["failed"], 0);
        let per_segment = run["agent_starts_by_segment"].as_array().unwrap();
        assert_eq!(per_segment.iter().map(sum).collect::<Vec<_>>(), starts);
        assert_eq!(
            sum(&run["uninterrupted_agent_starts"]),
            starts.iter().sum::<u64>()
        );
        let history = recovery["history"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["job_id"] == run["job_id"])
            .unwrap();
        assert_eq!(history["attempt"], 1);
        assert_eq!(history["generation"], 3);
    }
    let race = &recovery["conflict"];
    let ramp = flows
        .iter()
        .find(|flow| flow["workflow_id"] == "load-ramp")
        .unwrap();
    assert_eq!(race["job_id"], ramp["job_id"]);
    assert_eq!(race["stale_write_status"], 409);
    assert_eq!(race["reconciled_revision"], race["accepted_revision"]);
    assert_eq!(race["resolved"], ramp["resolved_counts"][1]);
    let lost = &recovery["lost_responses"];
    assert_eq!(lost["server_status"], json!([202, 202]));
    assert_eq!(lost["reconciled_revisions"], json!([1, 2]));
    assert_eq!(lost["final_phase"], "cancelled");
    assert_eq!(sum(&recovery["agent_starts_during_loss_and_unmatched"]), 0);
}
