use super::{array, json, validate};
use crate::module_function_tensor::{
    qualifications, read_json, read_text, recalibration_tests::current,
};
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::Path;

const PROVIDER: &str = "hub-installed-lese-provider-3106";
const TAKEOVER: &str = "workbench-installed-lese-signed-takeover-3106";

fn claim<'a>(tensor: &'a mut Value, id: &str) -> &'a mut Value {
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|v| v["id"] == id)
        .unwrap()
}

fn record(root: &Path, tensor: &mut Value, id: &str) -> Value {
    let pin = &claim(tensor, id)["retained_receipt"];
    let row = read_json(root, pin["path"].as_str().unwrap()).unwrap();
    assert_eq!(row["claim_id"], id);
    assert_eq!(row["checkpoint"], "daji 3.10.6");
    assert_eq!(row["platform"], "macos-arm64");
    row
}

#[test]
fn receipts_cannot_be_reused_for_another_journey_or_widened_to_more_dimensions() {
    let (root, mut tensor, _, _) = current();
    let pin = claim(&mut tensor, PROVIDER)["retained_receipt"].clone();
    claim(&mut tensor, PROVIDER)["retained_receipt"]["sha256"] = json!("0".repeat(64));
    assert!(
        validate(&root, &tensor)
            .unwrap_err()
            .contains("digest mismatch")
    );
    claim(&mut tensor, PROVIDER)["retained_receipt"] = pin;
    claim(&mut tensor, PROVIDER)["dimensions"] = json!(["execution", "recovery"]);
    assert!(validate(&root, &tensor).unwrap_err().contains("dimensions"));
    claim(&mut tensor, PROVIDER)["dimensions"] = json!(["execution"]);
    let mut duplicate = array(&tensor, "qualification_requirements")
        .iter()
        .find(|r| r["id"] == "hub-lese-installed-provider")
        .unwrap()
        .clone();
    duplicate["id"] = json!("another-provider");
    duplicate["scope"] = json!("another/installed/journey");
    tensor["qualification_requirements"]
        .as_array_mut()
        .unwrap()
        .push(duplicate);
    assert!(
        validate(&root, &tensor)
            .unwrap_err()
            .contains("exactly one")
    );
    tensor["qualification_requirements"]
        .as_array_mut()
        .unwrap()
        .pop();
    claim(&mut tensor, PROVIDER)["status"] = json!("partial");
    validate(&root, &tensor).unwrap();
    let rows = qualifications::evaluate(&tensor, "hub-shell", "gui_automation");
    let met = |id: &str| rows.iter().find(|r| r["id"] == id).unwrap()["met"] == true;
    assert!(!met("hub-lese-installed-provider"));
    assert!(met("hub-lese-local-grant"));
}

fn number(job: &Value, name: &str) -> f64 {
    let value = job[name].as_f64().unwrap();
    assert!(value.is_finite() && value > 0.0);
    value
}

#[test]
fn installed_cloud_selection_and_interrupted_manual_run_are_distinct() {
    let (root, mut tensor, _, _) = current();
    let cloud = record(&root, &mut tensor, PROVIDER);
    let manual = record(&root, &mut tensor, TAKEOVER);
    let notes = read_text(&root, cloud["record"].as_str().unwrap()).unwrap();
    let mut projects = BTreeSet::new();
    let mut jobs = BTreeSet::new();
    let mut versions = BTreeSet::new();
    for run in array(&cloud, "runs").iter().chain(array(&manual, "runs")) {
        let project = run["project"].as_str().unwrap();
        assert!(projects.insert(project) && notes.contains(project));
        for row in array(run, "jobs") {
            let job = row["job"].as_str().unwrap();
            assert!(jobs.insert(job) && notes.contains(job));
            assert!(versions.insert(row["version"].as_str().unwrap()));
        }
    }
    assert_eq!((projects.len(), jobs.len(), versions.len()), (4, 18, 18));
    let runs = array(&cloud, "runs");
    assert_eq!(runs.len(), 3);
    let mut calls = 0;
    let mut solves = 0;
    for (i, run) in runs.iter().enumerate() {
        let rows = array(run, "jobs");
        let digest = run["html_sha256"].as_str().unwrap();
        assert!(digest.len() == 64 && notes.contains(digest));
        assert_eq!(run["agent_count"], 2);
        let startup = read_json(&root, run["startup_record"].as_str().unwrap()).unwrap();
        assert_eq!(startup["expected_version"], "3.10.6");
        assert_eq!(startup["platform"], "macos");
        assert_eq!(startup["passed"], 3);
        calls += run["calls"].as_u64().unwrap();
        solves += rows.len();
        let (mm, mpa) = if i == 0 { (0.1, 35.0) } else { (0.45, 50.0) };
        let passing: Vec<_> = rows
            .iter()
            .enumerate()
            .filter(|(_, j)| number(j, "displacement_mm") <= mm && number(j, "stress_mpa") <= mpa)
            .map(|(index, _)| index + 1)
            .collect();
        assert_eq!(json!(passing), run["passed"]);
        let volume = |trial: usize| number(&rows[trial - 1], "volume_mm3");
        let best = passing
            .into_iter()
            .min_by(|&a, &b| volume(a).total_cmp(&volume(b)))
            .unwrap();
        assert_eq!(run["selected"], best);
        assert_eq!(best, [3, 6, 2][i]);
    }
    assert_eq!(cloud["counts"]["model_calls"], calls);
    assert_eq!(cloud["counts"]["automatic_solves"], solves);
    assert_eq!(cloud["counts"]["sdk_reads"], 3 * solves);
    assert_eq!((calls, solves), (21, 15));
    let [run] = array(&manual, "runs") else {
        panic!("one interrupted study")
    };
    let [first, before, after] = array(run, "jobs") else {
        panic!("two automatic jobs and one manual job")
    };
    assert_eq!(first["owner"], "model");
    assert_eq!(before["owner"], "model");
    assert_eq!(after["owner"], "operator");
    assert_eq!(run["active_version"], after["version"]);
    assert_eq!(before["tip_z_n"], -100);
    assert_eq!(after["tip_z_n"], -200);
    assert_eq!(before["area_mm2"], after["area_mm2"]);
    for (key, scale) in [
        ("volume_mm3", 1.0),
        ("displacement_mm", 2.0),
        ("stress_mpa", 2.0),
        ("energy_j", 4.0),
    ] {
        assert!((number(after, key) / number(before, key) - scale).abs() < 1e-12);
    }
}
