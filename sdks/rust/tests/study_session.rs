#[allow(dead_code)]
#[path = "support/study_service.rs"]
mod fixture;

use fixture::{LIMIT, with_service};
use kyuubiki_headless_sdk::study_session::{Phase, StudySession};
use serde_json::{Value, json};

const ID: &str = "00112233445566778899aabbccddeeff";
const READ: &str = "GET /api/v1/study-sessions/00112233445566778899aabbccddeeff";
const ADVANCE: &str = "POST /api/v1/study-sessions/00112233445566778899aabbccddeeff/advance";
const JOB: &str = "GET /api/v1/jobs/00112233445566778899aabbccddeeff";

fn source() -> Value {
    serde_json::from_str(include_str!("../fixtures/study-session.paused.json")).unwrap()
}

fn next(done: bool) -> Value {
    let mut v = source();
    v["revision"] = json!(2);
    v["segments"]
        .as_array_mut()
        .unwrap()
        .push(json!({"controller":"headless", "from":1, "stop_after":3}));
    v["phase"] = json!(if done { "completed" } else { "running" });
    if done {
        v["receipts"].as_array_mut().unwrap().extend([
            json!({"node_id":"b", "status":"skipped"}),
            json!({"node_id":"out", "status":"completed"}),
        ]);
    }
    v
}

#[test]
fn accepts_one_segment_and_verifies_the_independent_job_record() {
    let done = next(true);
    let job = json!({"job":{"job_id":ID, "project_id":"p", "model_version_id":null, "status":"completed","progress":1.0},
        "result":{"workflow_id":"w", "node_runs":done["receipts"],"artifacts":{"out.x":42},
          "completed_nodes":["a","out"], "skipped_nodes":["b"], "failed_nodes":[],
          "recovery":{"state":"completed","envelope_sha256":"a".repeat(64)}}});
    with_service(
        &[
            (READ, &source().to_string()),
            (ADVANCE, &next(false).to_string()),
            (READ, &done.to_string()),
            (READ, &done.to_string()),
            (JOB, &job.to_string()),
        ],
        |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            let receipt = serde_json::from_value(source()).unwrap();
            let accepted = client.advance_study_session(&receipt, 3).unwrap();
            assert_eq!(accepted.phase, Phase::Running);
            let end = client.wait_study_session(&accepted, LIMIT).unwrap();
            assert_eq!(end.phase, Phase::Completed);
            assert_eq!(client.read_study_session_result(&end).unwrap(), job);
        },
    );
}

#[test]
fn stale_or_modified_receipts_do_not_trigger_writes_and_a_lost_write_is_never_retried() {
    let previous: StudySession = serde_json::from_value(source()).unwrap();
    let mut other = source();
    other["project_id"] = json!("other");
    for changed in [next(false), other] {
        with_service(&[(READ, &changed.to_string())], |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            assert!(client.advance_study_session(&previous, 3).is_err());
        });
    }
    with_service(
        &[
            (READ, &source().to_string()),
            (ADVANCE, ""),
            (READ, &next(true).to_string()),
        ],
        |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            assert!(client.advance_study_session(&previous, 3).is_err());
            assert_eq!(
                client.read_study_session(ID).unwrap().phase,
                Phase::Completed
            );
        },
    );
}

#[test]
fn rejects_unknown_fields_duplicates_missing_nodes_and_rollback() {
    for (path, value) in [
        ("/session_id", json!("../other")),
        ("/receipts/1/node_id", json!("a")),
        ("/receipts/2/node_id", json!("unknown")),
        ("/receipts/2/status", json!("pending")),
        ("/node_ids/2", json!("b")),
        ("/total_nodes", json!(2)),
        ("/segments/1/from", json!(0)),
        ("/segments/0/stop_after", json!(3)),
        ("/revision", json!(1)),
        ("/phase", json!("paused")),
        ("/receipts", source()["receipts"].clone()),
    ] {
        let mut v = next(true);
        *v.pointer_mut(path).unwrap() = value;
        assert!(
            !serde_json::from_value::<StudySession>(v).is_ok_and(|s| s.validate().is_ok()),
            "{path}"
        );
    }
    let mut v = source();
    v["url"] = json!("not-a-service");
    assert!(serde_json::from_value::<StudySession>(v).is_err());
    let mut missing = source();
    missing.as_object_mut().unwrap().remove("model_version_id");
    assert!(serde_json::from_value::<StudySession>(missing).is_err());
}

#[test]
fn independent_result_must_include_all_three_consistent_node_groups() {
    let done = next(true);
    let job = json!({"job":{"job_id":ID, "project_id":"p", "model_version_id":null, "status":"completed","progress":1.0},
        "result":{"workflow_id":"w", "node_runs":done["receipts"],"artifacts":{"out.x":42},
          "completed_nodes":["a","out"], "skipped_nodes":["b"], "failed_nodes":[],
          "recovery":{"state":"completed","envelope_sha256":"a".repeat(64)}}});
    for key in ["completed_nodes", "skipped_nodes", "failed_nodes"] {
        let mut bad = job.clone();
        bad["result"][key] = json!(["out"]);
        with_service(
            &[(READ, &done.to_string()), (JOB, &bad.to_string())],
            |service| {
                let client = service.session.control_plane.as_ref().unwrap();
                let receipt = serde_json::from_value(done.clone()).unwrap();
                assert!(client.read_study_session_result(&receipt).is_err());
            },
        );
    }
}

#[test]
fn first_receipt_must_bind_the_requested_workflow_and_node_order() {
    let mut v = source();
    v["segments"][0]["controller"] = json!("headless");
    let response = v.to_string();
    with_service(
        &[
            ("POST /api/v1/study-sessions", &response),
            ("POST /api/v1/study-sessions", &response),
        ],
        |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            let mut graph = json!({"id":"w","nodes":[{"id":"a"},{"id":"b"},{"id":"out"}]});
            assert_eq!(
                client
                    .start_study_session(ID, &graph, &json!({}), 1)
                    .unwrap()
                    .session_id,
                ID
            );
            graph["id"] = json!("different");
            assert!(
                client
                    .start_study_session(ID, &graph, &json!({}), 1)
                    .is_err()
            );
        },
    );
}
