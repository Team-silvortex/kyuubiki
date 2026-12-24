use super::{qualifications, read_json, recalibration_tests};
use serde_json::{Value, json};
use std::collections::BTreeSet;

const FILE: &str = "releases/usability-evidence/current/installed-direct-owner-3.10.3.json";
const SCOPE: &str = "workbench-installed-direct-owner-recovery";
const CLAIM: &str = "mac-installed-direct-owner-3103";

fn digest(x: &Value) -> &str {
    let s = x.as_str().unwrap();
    assert!(s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
    s
}

fn validate_trial(trial: &Value) {
    assert_eq!(trial["passed"], true);
    assert_eq!(trial["desktop"]["version"], "3.10.3");
    digest(&trial["desktop"]["payloadSha256"]);
    digest(&trial["desktop"]["installerSha256"]);
    let candidates = trial["candidates"].as_array().unwrap();
    let app = candidates
        .iter()
        .find(|v| v["product"] == "Workbench")
        .unwrap();
    let restart = &trial["restart"];
    assert_eq!(app["pid"], restart["old"]);
    assert_eq!(digest(&app["sha256"]), digest(&restart["sha256"]));
    let pids =
        [&restart["old"], &restart["pid"], &trial["second"]].map(|pid| pid.as_u64().unwrap());
    assert_eq!(pids.into_iter().collect::<BTreeSet<_>>().len(), 3);
    let agents = trial["baseline"].as_array().unwrap();
    assert_eq!(agents.len(), 2);
    assert_ne!(agents[0]["instance"], agents[1]["instance"]);
    for a in agents {
        assert_eq!(a["starts"], 0);
        assert_eq!(a["os"], "macos");
        assert_eq!(a["verifiedSolver"], "run_operator_task_ir");
        assert_eq!(
            digest(&a["executable_sha256"]),
            digest(&agents[0]["executable_sha256"])
        );
    }
    let first = &trial["handle"];
    let next = &trial["followup"];
    for key in ["scope", "endpoint", "study_kind", "store_id"] {
        assert_eq!(first[key], next[key]);
    }
    digest(&first["scope"]);
    assert_eq!(first["study_kind"], "operator_task");
    assert_ne!(first["execution_id"], next["execution_id"]);
    let cancelled = &trial["cancelled"];
    assert_eq!(cancelled["id"], first["execution_id"]);
    assert_eq!(cancelled["store"], first["store_id"]);
    assert_eq!(cancelled["process"], agents[0]["instance"]);
    assert_eq!(digest(&cancelled["digest"]), digest(&trial["digest"]));
    assert_eq!(cancelled["status"], "failed");
    assert_eq!(cancelled["code"], "cancelled");
    let result = &trial["result"];
    assert_eq!(result["id"], next["execution_id"]);
    assert_eq!(result["store"], next["store_id"]);
    assert_ne!(digest(&result["digest"]), digest(&cancelled["digest"]));
    assert_eq!(result["mode"], "per_call_process");
    assert_eq!(result["operator"], "extract.template_summary");
    assert_eq!(result["sum"], 14);
    assert_eq!(
        digest(&result["library"]),
        digest(&trial["plugin"]["entrypoint_sha256"])
    );
    digest(&result["responseSha256"]);
    validate_timeline(trial, pids);
}

fn validate_timeline(trial: &Value, pids: [u64; 3]) {
    let first = &trial["handle"]["execution_id"];
    let next = &trial["followup"]["execution_id"];
    let restart = &trial["restart"];
    let killed = restart["killed"].as_u64().unwrap();
    let opened = restart["reopened"].as_u64().unwrap();
    assert!(killed <= opened);
    // The two captures distinguish independent harness reads (before the kill,
    // after cancellation, and after each acknowledgement) from GUI dispatches.
    let trace = trial["trace"].as_array().unwrap();
    let expected = [
        ("submit_durable_agent_task", "running"),
        ("fetch_durable_agent_execution", "running"),
        ("fetch_durable_agent_execution", "running"),
        ("cancel_durable_agent_execution", "requested"),
        ("fetch_durable_agent_execution", "failed"),
        ("fetch_durable_agent_execution", "foreign"),
        ("fetch_durable_agent_execution", "failed"),
        ("fetch_durable_agent_execution", "failed"),
        ("submit_durable_agent_task", "accepted"),
        ("fetch_durable_agent_execution", "completed"),
        ("fetch_durable_agent_execution", "completed"),
        ("fetch_durable_agent_execution", "completed"),
        ("fetch_durable_agent_execution", "completed"),
        ("fetch_durable_agent_execution", "failed"),
    ];
    assert_eq!(trace.len(), expected.len());
    let mut prior = 0;
    for (i, (event, (method, status))) in trace.iter().zip(expected).enumerate() {
        let at = event["at"].as_u64().unwrap();
        assert!(at >= prior);
        prior = at;
        assert!(if i < 2 { at <= killed } else { at >= opened });
        assert_eq!(event["method"], method);
        assert_eq!(event["dropped"], matches!(i, 0 | 3));
        assert_eq!(event["ok"], i != 5);
        assert_eq!(
            event["execution"],
            *if (8..13).contains(&i) { next } else { first }
        );
        assert_eq!(event["expectedStore"], trial["handle"]["store_id"]);
        if status == "foreign" {
            assert_eq!(event["which"], 1);
            assert_eq!(event["storeMismatch"], true);
            assert_eq!(event["error"], "durable_execution_unavailable");
        } else {
            assert_eq!(event["which"], 0);
            assert_eq!(event["returnedStore"], trial["handle"]["store_id"]);
            if status == "accepted" {
                assert!(matches!(
                    event["status"].as_str(),
                    Some("running" | "completed")
                ));
            } else {
                assert_eq!(event["status"], status);
            }
        }
    }
    let points: Vec<_> = trial["points"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["op"] != "check")
        .collect();
    let phases = [
        "ready",
        "restart",
        "cancelled",
        "restore",
        "second",
        "both",
        "released",
        "followup",
        "stale",
        "done",
    ];
    assert_eq!(points.len(), phases.len());
    for (i, (p, phase)) in points.iter().zip(phases).enumerate() {
        assert_eq!(p["op"], phase);
        let events = [0_usize, 1, 4, 6, 7, 8, 8, 10, 11, 12][i];
        assert_eq!(p["events"], events);
        let at = p["at"].as_u64().unwrap();
        if events > 0 {
            assert!(trace[events - 1]["at"].as_u64().unwrap() <= at);
        }
        assert!(at <= trace[events]["at"].as_u64().unwrap());
        assert_eq!(
            p["starts"],
            json!([
                if i == 0 {
                    0
                } else if i < 7 {
                    1
                } else {
                    2
                },
                0
            ])
        );
        let pending = match phase {
            "ready" | "released" | "done" => json!([]),
            "followup" | "stale" => json!([next]),
            _ => json!([first]),
        };
        assert_eq!(p["pending"], pending);
        let mut windows = p["pid"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x.as_u64().unwrap())
            .collect::<Vec<_>>();
        let mut want = match i {
            0 | 1 => vec![pids[0]],
            2..=4 => vec![pids[1]],
            _ => vec![pids[1], pids[2]],
        };
        windows.sort_unstable();
        want.sort_unstable();
        assert_eq!(windows, want);
    }
}

#[test]
fn installed_direct_owner_recovers_lost_replies_and_fences_stale_windows() {
    let (root, _, _, _) = recalibration_tests::current();
    let proof = read_json(&root, FILE).unwrap();
    assert_eq!(proof["schema"], "kyuubiki.installed-direct-owner-proof/v1");
    assert_eq!(proof["version"], "3.10.3");
    let trials = proof["trials"].as_array().unwrap();
    assert_eq!(trials.len(), 2);
    for trial in trials {
        validate_trial(trial);
    }
    for key in ["trial", "project"] {
        assert_ne!(trials[0][key], trials[1][key]);
    }
    for key in ["store_id", "execution_id"] {
        assert_ne!(trials[0]["handle"][key], trials[1]["handle"][key]);
    }
    let build = &trials[1]["editor"];
    assert_eq!(build["original"]["files"], build["served"]["files"]);
    assert!(build["original"]["files"].as_u64().unwrap() > 0);
    assert_ne!(
        digest(&build["original"]["sha256"]),
        digest(&build["served"]["sha256"])
    );
}

#[test]
fn direct_owner_evidence_does_not_qualify_uncertain_project_saves() {
    let (_, mut tensor, _, _) = recalibration_tests::current();
    let evaluate = |input: &Value| {
        qualifications::evaluate(input, "workbench-shell", "persistence_provenance")
    };
    let scopes = evaluate(&tensor);
    let direct = scopes.iter().find(|s| s["id"] == SCOPE).unwrap();
    assert_eq!(direct["claims"], json!([CLAIM]));
    assert_eq!(direct["achieved_grade"], "qualified");
    assert_eq!(direct["met"], true);
    let saves = scopes
        .iter()
        .find(|s| s["id"] == "workbench-uncertain-write-recovery-ui")
        .unwrap();
    assert!(
        !saves["claims"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c == CLAIM)
    );
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .retain(|c| c["id"] != CLAIM);
    let remaining = evaluate(&tensor);
    let gap = remaining.iter().find(|s| s["id"] == SCOPE).unwrap();
    assert_eq!(gap["met"], false);
    assert_eq!(gap["achieved_grade"], "unassessed");
}
