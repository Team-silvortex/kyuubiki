use super::*;
use serde_json::json;
use std::{hint::black_box, time::Instant};

const N: usize = 2048;

fn large_case() -> (StudySession, StudySession, Value) {
    let ids: Vec<_> = (0..N).map(|i| format!("node_{i}")).collect();
    let mut done: StudySession =
        serde_json::from_str(include_str!("../../fixtures/study-session.paused.json")).unwrap();
    done.phase = Phase::Completed;
    done.model_version_id = Some("v1".into());
    done.total_nodes = N;
    done.revision = N;
    done.segments = (0..N)
        .map(|from| Segment {
            controller: Controller::Headless,
            from,
            stop_after: from + 1,
        })
        .collect();
    done.receipts = ids
        .iter()
        .enumerate()
        .map(|(i, id)| NodeReceipt {
            node_id: id.clone(),
            status: [
                NodeStatus::Completed,
                NodeStatus::Failed,
                NodeStatus::Skipped,
            ][i % 3],
        })
        .collect();
    let group = |offset| ids.iter().skip(offset).step_by(3).collect::<Vec<_>>();
    let job = json!({
        "job": {"job_id":done.session_id, "project_id":"p", "model_version_id":"v1",
                "status":"completed", "progress":1.0},
        "result": {"workflow_id":"w", "node_runs":done.receipts, "artifacts":{},
                   "completed_nodes":group(0), "failed_nodes":group(1), "skipped_nodes":group(2),
                   "recovery":{"state":"completed","envelope_sha256":done.envelope_sha256}}
    });
    done.node_ids = ids;
    let mut paused = done.clone();
    paused.phase = Phase::Paused;
    paused.revision -= 1;
    paused.segments.pop();
    paused.receipts.pop();
    (paused, done, job)
}

#[test]
fn full_history_and_ordered_failures_are_checked_through_the_last_node() {
    let (mut paused, done, mut job) = large_case();
    paused.validate().unwrap();
    done.validate().unwrap();
    let next = || done.segments.last().cloned();
    done.check_progress(&paused, next()).unwrap();
    done.check_result(&job).unwrap();
    assert!(done.check_progress(&paused, None).is_err());
    paused.segments[N - 2].controller = Controller::Workbench;
    assert!(done.check_progress(&paused, next()).is_err());
    paused.segments[N - 2].controller = Controller::Headless;
    paused.receipts[N - 2].status = NodeStatus::Skipped;
    assert!(done.check_progress(&paused, next()).is_err());

    let failed = job["result"]["failed_nodes"].as_array_mut().unwrap();
    let last = failed.len() - 1;
    failed.swap(last - 1, last);
    assert!(done.check_result(&job).is_err());
    job["result"]["failed_nodes"]
        .as_array_mut()
        .unwrap()
        .swap(last - 1, last);
    done.check_result(&job).unwrap();
    job["result"]["node_runs"][N - 1]["status"] = json!("completed");
    assert!(done.check_result(&job).is_err());
}

#[test]
#[ignore = "manual timing of pre-parsed receipts; no transport or timing threshold"]
fn measure_large_receipt_rules() {
    fn median_ns(mut run: impl FnMut()) -> u128 {
        let mut samples = [0; 9];
        run();
        for sample in &mut samples {
            let start = Instant::now();
            for _ in 0..64 {
                run();
            }
            *sample = start.elapsed().as_nanos() / 64;
        }
        samples.sort_unstable();
        samples[4]
    }
    let (paused, done, job) = large_case();
    let progress = median_ns(|| {
        black_box(&done)
            .check_progress(black_box(&paused), done.segments.last().cloned())
            .unwrap()
    });
    let result = median_ns(|| black_box(&done).check_result(black_box(&job)).unwrap());
    eprintln!("{N} nodes, median ns/op (9 x 64): progress={progress}, result={result}");
}
