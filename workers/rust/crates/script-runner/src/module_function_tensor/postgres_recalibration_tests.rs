use super::{qualifications, read_json, recalibration_tests::current};
use serde_json::{Value, json};

fn checkpoint(tensor: &Value) -> Value {
    qualifications::evaluate(tensor, "orchestra-control-plane", "persistence_provenance")
        .into_iter()
        .find(|row| row["id"] == "postgres-revision-two-checkpoint-lifecycle")
        .unwrap()
}

#[test]
fn typed_postgres_tests_both_sides_of_checkpoint_commit() {
    use std::collections::BTreeSet;

    let (root, tensor, _, _) = current();
    let scope = qualifications::evaluate(&tensor, "orchestra-control-plane", "validation")
        .into_iter()
        .find(|s| s["id"] == "orchestra-source-typed-postgres-continuation")
        .unwrap();
    assert_eq!(scope["met"], true);
    assert_eq!(scope["achieved_grade"], "verified");
    let proof = read_json(
        &root,
        "releases/usability-evidence/current/typed-postgres-continuation-3.10.3.json",
    )
    .unwrap();
    assert_eq!(scope["scope"], proof["scope"]);
    assert_eq!(proof["observations"]["owned_schemas_after"], 0);
    let rows = proof["rounds"].as_array().unwrap();
    assert_eq!(rows.len(), 9);
    let mut cases = BTreeSet::new();
    let mut jobs = BTreeSet::new();
    let mut routed = BTreeSet::new();
    for row in rows {
        assert!(jobs.insert(row["job"].as_str().unwrap()));
        assert_eq!(row["generation"], 2);
        assert_eq!(row["encoding"], "kyuubiki.task-digest/typed-ieee754-v2");
        for key in ["diagnostic_digest", "envelope_sha256"] {
            let digest = row[key].as_str().unwrap();
            assert!(digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit()));
        }
        let counts = &row["checkpoint_counts"];
        let domain = row["domain"].as_str().unwrap();
        let lost = row["owner_restarted"].as_bool().unwrap();
        let missing = counts == &json!([1, 0, 0]);
        let blocked = missing && lost;
        assert_eq!(row["blocked_rechecked"], blocked);
        assert_eq!(row["retained"], blocked);
        assert_eq!(row["started_before"], if counts[0] == 0 { 1 } else { 2 });
        if blocked {
            assert_eq!(row["added_after"], 0);
            assert_eq!(row["status"], "failed");
            assert_eq!(row["recovery"], "recovery_blocked");
        } else {
            assert_eq!(row["added_after"], 1);
            assert_eq!(row["status"], "completed");
            assert_eq!(row["recovery"], "completed");
        }
        if counts == &json!([1, 1, 1]) && !lost {
            assert!(routed.insert((domain, row["branch"].as_bool().unwrap())));
        } else {
            assert_eq!(domain, "thermal");
            assert!(cases.insert((counts.to_string(), lost)));
        }
    }
    assert_eq!(
        routed,
        BTreeSet::from([
            ("thermal", true),
            ("electrostatic", false),
            ("magnetostatic", true),
            ("thermo", false),
            ("stokes_flow", true)
        ])
    );
    assert_eq!(
        cases,
        BTreeSet::from([
            ("[1,1,1]".into(), true),
            ("[0,0,1]".into(), false),
            ("[1,0,0]".into(), true),
            ("[1,0,0]".into(), false)
        ])
    );
}

fn millis(step: &Value, key: &str) -> u64 {
    step[key].as_u64().unwrap()
}

#[test]
fn postgres_receipts_survive_a_server_restart_and_reject_a_different_load() {
    let (root, mut tensor, _, _) = current();
    let proof = read_json(
        &root,
        "releases/usability-evidence/current/postgres-checkpoint-3.10.3.json",
    )
    .unwrap();
    let scope = checkpoint(&tensor);
    let claim = "postgres-checkpoint-adoption-replay-3103";
    assert_eq!(scope["claims"], json!([claim]));
    assert_eq!(scope["scope"], proof["scope"]);
    assert_eq!(scope["met"], true);
    assert_eq!(proof["kind"], "postgres-checkpoint-migration-replay");
    let trial = &proof["trial"];
    assert_eq!(trial["revision"], 2);
    assert_eq!(trial["reader"], 4);
    assert_eq!(trial["sql_type"], "jsonb");
    let steps = trial["stages"].as_array().unwrap();
    let [seed, copy, write, replay, source] = steps.as_slice() else {
        panic!("require an original, upgraded copy, live commit, replay and retained source");
    };
    let names = ["seed", "upgrade", "write", "replay", "verify-source"];
    for (step, name) in steps.iter().zip(names) {
        assert_eq!(step["step"], name);
        assert_eq!(step["server_version_num"], "160014");
        assert_eq!(step["retained"], seed["retained"]);
        assert!(millis(step, "server_started_ms") <= millis(step, "runtime_started_ms"));
    }
    assert!(
        steps
            .windows(2)
            .all(|p| { millis(&p[0], "runtime_started_ms") < millis(&p[1], "runtime_started_ms") })
    );
    for step in [seed, source] {
        assert_eq!(step["revision"], 1);
        assert_eq!(step["startup"], "refused");
    }
    for value in [
        &trial["sha256"],
        &seed["retained"],
        &write["receipts_sha256"],
        &copy["receipt_recipe"],
    ] {
        let hex = value.as_str().unwrap();
        assert!(hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()));
    }
    assert_eq!(copy["history"], json!([1, 2, 3, 4]));
    assert_eq!(write["writers_per_key"], 8);
    assert_eq!(write["rolled_back"], true);
    assert_eq!(write["receipt_count"], 2);
    assert_eq!(write["latest_load_n"], -175);
    let ids = write["versions"].as_array().unwrap();
    assert_eq!(ids.len(), 2);
    assert_ne!(ids[0], ids[1]);
    assert!(
        ids.iter()
            .chain([&write["model"]])
            .all(|v| v.as_str().is_some_and(|id| !id.is_empty()))
    );
    assert_eq!(write["server_started_ms"], seed["server_started_ms"]);
    assert!(millis(write, "runtime_started_ms") < millis(replay, "server_started_ms"));
    assert_eq!(replay["server_started_ms"], source["server_started_ms"]);
    for key in [
        "model",
        "versions",
        "receipt_count",
        "latest_load_n",
        "receipts_sha256",
    ] {
        assert_eq!(write[key], replay[key], "{key}");
    }
    assert_eq!(replay["exact_replays"], 2);
    assert_eq!(replay["changed_input"], "conflict");
    let suites = proof["independent_tests"]["suites"].as_array().unwrap();
    assert_eq!(suites.len(), 3);
    for (suite, tests) in suites.iter().zip([21, 39, 18]) {
        assert_eq!(suite["tests"], tests);
        assert_eq!(suite["skipped"], 0);
        assert_eq!(suite["failures"], 0);
    }

    // Neither the historical SQLite run nor an unexercised PostgreSQL recipe qualifies.
    let entry = tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|c| c["id"] == claim)
        .unwrap();
    entry["grade"] = json!("verified");
    assert_eq!(checkpoint(&tensor)["met"], false);
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .retain(|c| c["id"] != claim);
    assert_eq!(checkpoint(&tensor)["achieved_grade"], "unassessed");
}
