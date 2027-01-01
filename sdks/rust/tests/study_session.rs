#[allow(dead_code)]
#[path = "support/study_service.rs"]
mod fixture;

use fixture::{LIMIT, with_service};
use kyuubiki_headless_sdk::study_session::{Phase, StudySession};
use kyuubiki_headless_sdk::{SdkError, SdkResult};
use serde_json::{Value, json};

const ID: &str = "00112233445566778899aabbccddeeff";
const READ: &str = "GET /api/v1/study-sessions/00112233445566778899aabbccddeeff";
const ADVANCE: &str = "POST /api/v1/study-sessions/00112233445566778899aabbccddeeff/advance";
const JOB: &str = "GET /api/v1/jobs/00112233445566778899aabbccddeeff";

fn source() -> Value {
    serde_json::from_str(include_str!("../fixtures/study-session.paused.json")).unwrap()
}

fn rejected<T>(result: SdkResult<T>) -> bool {
    matches!(result, Err(SdkError::Validation { .. }))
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

fn published(done: &Value) -> Value {
    json!({"job":{"job_id":ID, "project_id":"p", "model_version_id":null, "status":"completed","progress":1.0},
        "result":{"workflow_id":"w", "node_runs":done["receipts"],"artifacts":{"out.x":42},
          "completed_nodes":["a","out"], "skipped_nodes":["b"], "failed_nodes":[],
          "recovery":{"state":"completed","envelope_sha256":"a".repeat(64)}}})
}

#[test]
fn accepts_one_segment_and_verifies_the_independent_job_record() {
    let done = next(true);
    let job = published(&done);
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
            assert_eq!(serde_json::to_value(&end).unwrap(), done);
            assert_eq!(client.read_study_session_result(&end).unwrap(), job);
        },
    );
}

#[test]
fn stale_or_modified_receipts_do_not_trigger_writes_and_a_lost_write_is_never_retried() {
    let previous: StudySession = serde_json::from_value(source()).unwrap();
    let mut other = source();
    other["project_id"] = json!("other");
    let mut same_revision = source();
    same_revision["receipts"][0]["status"] = json!("failed");
    for changed in [next(false), other, same_revision] {
        with_service(
            &[(READ, &changed.to_string()), (READ, &source().to_string())],
            |service| {
                let client = service.session.control_plane.as_ref().unwrap();
                assert!(rejected(client.advance_study_session(&previous, 3)));
                assert_eq!(client.read_study_session(ID).unwrap(), previous);
            },
        );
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
fn only_a_reviewed_pause_can_advance_and_only_a_fresh_completion_can_fetch_a_job() {
    let paused: StudySession = serde_json::from_value(source()).unwrap();
    let done: StudySession = serde_json::from_value(next(true)).unwrap();
    let mut changed = next(true);
    changed["receipts"][2]["status"] = json!("failed");
    // The last read is a sentinel: an unexpected POST or job fetch consumes it.
    with_service(
        &[(READ, &changed.to_string()), (READ, &source().to_string())],
        |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            for stop in [0, 1, 4] {
                assert!(rejected(client.advance_study_session(&paused, stop)));
            }
            for phase in [Phase::Cancelled, Phase::Failed, Phase::RecoveryBlocked] {
                let mut stopped = paused.clone();
                stopped.phase = phase;
                stopped.validate().unwrap();
                assert!(rejected(client.advance_study_session(&stopped, 3)));
            }
            let running = serde_json::from_value(next(false)).unwrap();
            assert!(rejected(client.advance_study_session(&running, 3)));
            assert!(rejected(client.read_study_session_result(&paused)));
            assert!(rejected(client.read_study_session_result(&done)));
            assert_eq!(client.read_study_session(ID).unwrap(), paused);
        },
    );
}

#[test]
fn a_single_advance_and_its_poll_reject_rewritten_history_or_another_controller() {
    let paused = serde_json::from_value(source()).unwrap();
    let running = serde_json::from_value(next(false)).unwrap();
    for (path, value) in [
        ("/session_id", json!("b".repeat(32))),
        ("/model_version_id", json!("v2")),
        ("/envelope_sha256", json!("c".repeat(64))),
        ("/segments/0/controller", json!("headless")),
        ("/segments/1/controller", json!("workbench")),
        ("/segments/1/stop_after", json!(2)),
        ("/receipts/0/status", json!("skipped")),
        ("/node_ids", json!(["b", "a", "out"])),
    ] {
        let mut other = next(true);
        *other.pointer_mut(path).unwrap() = value;
        let other = other.to_string();
        with_service(
            &[
                (READ, &source().to_string()),
                (ADVANCE, &other),
                (READ, &other),
                (READ, &source().to_string()),
            ],
            |service| {
                let client = service.session.control_plane.as_ref().unwrap();
                assert!(rejected(client.advance_study_session(&paused, 3)), "{path}");
                assert!(
                    rejected(client.wait_study_session(&running, LIMIT)),
                    "{path}"
                );
                assert_eq!(client.read_study_session(ID).unwrap(), paused);
            },
        );
    }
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
    let job = published(&done);
    let mut missing_model = job.clone();
    missing_model["job"]
        .as_object_mut()
        .unwrap()
        .remove("model_version_id");
    let mut missing_group = job.clone();
    missing_group["result"]
        .as_object_mut()
        .unwrap()
        .remove("failed_nodes");
    let altered = [
        ("/job/model_version_id", json!(false)),
        ("/job/model_version_id", json!("v1")),
        ("/job/job_id", json!("another")),
        ("/job/project_id", json!("another")),
        ("/job/progress", json!(0.99)),
        ("/result/workflow_id", json!("another")),
        ("/result/recovery/envelope_sha256", json!("b".repeat(64))),
        ("/result/recovery/state", json!("running")),
        ("/result/completed_nodes", json!(["out", "a"])),
        ("/result/skipped_nodes", json!([])),
        ("/result/failed_nodes", json!(["out"])),
        ("/result/node_runs/1/status", json!("failed")),
        ("/result/node_runs/2/node_id", json!("b")),
        ("/result/artifacts", json!([])),
    ]
    .into_iter()
    .map(|(path, value)| {
        let mut bad = job.clone();
        *bad.pointer_mut(path).unwrap() = value;
        bad
    });
    let receipt = serde_json::from_value(done.clone()).unwrap();
    let response = done.to_string();
    for bad in altered.chain([missing_model, missing_group]) {
        with_service(&[(READ, &response), (JOB, &bad.to_string())], |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            assert!(rejected(client.read_study_session_result(&receipt)));
        });
    }
}

#[test]
fn a_drained_batch_advances_from_the_actual_count_and_keeps_failed_nodes() {
    let mut paused = source();
    paused["receipts"]
        .as_array_mut()
        .unwrap()
        .push(json!({"node_id":"b","status":"failed"}));
    let mut done = next(true);
    done["segments"][1]["from"] = json!(2);
    done["receipts"][1]["status"] = json!("failed");
    let mut job = published(&done);
    job["result"]["skipped_nodes"] = json!([]);
    job["result"]["failed_nodes"] = json!(["b"]);
    with_service(
        &[
            (READ, &paused.to_string()),
            (ADVANCE, &done.to_string()),
            (READ, &done.to_string()),
            (JOB, &job.to_string()),
        ],
        |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            let paused = serde_json::from_value(paused).unwrap();
            assert!(rejected(client.advance_study_session(&paused, 2)));
            let end = client.advance_study_session(&paused, 3).unwrap();
            assert_eq!(client.read_study_session_result(&end).unwrap(), job);
        },
    );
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
            ("POST /api/v1/study-sessions", &response),
        ],
        |service| {
            let client = service.session.control_plane.as_ref().unwrap();
            let mut graph = json!({"id":"w","nodes":[{"id":"a"},{"id":"b"},{"id":"out"}]});
            let start = |graph: &Value| client.start_study_session(ID, graph, &json!({}), 1);
            assert_eq!(start(&graph).unwrap().session_id, ID);
            graph["id"] = json!("different");
            assert!(rejected(start(&graph)));
            graph["id"] = json!("w");
            graph["nodes"].as_array_mut().unwrap().swap(0, 1);
            assert!(rejected(start(&graph)));
        },
    );
}
