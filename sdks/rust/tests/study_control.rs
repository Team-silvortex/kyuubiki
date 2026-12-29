#[path = "support/study_service.rs"]
mod fixture;
use fixture::*;
use kyuubiki_headless_sdk::{
    FailureClass, KyuubikiAgentClient, RetriedStudyRunOutcome, RetryPolicy, SdkError, SdkResult,
    StudyStage::*,
};
use serde_json::json;
use std::ops::ControlFlow::{Break, Continue};
use std::time::Duration;

#[test]
fn draft_receipt_binds_submission_and_both_reads_without_consuming_the_outcome() {
    let sent = r#"{"job":{"job_id":"owned-1","project_id":"draft","simulation_case_id":"case-1"}}"#;
    let mut good = json!({
        "job":{"job_id":"owned-1","project_id":"draft","simulation_case_id":"case-1",
            "model_version_id":null,"worker_id":"agent@local","progress":1,
            "has_result":true,"status":"completed"},
        "result":{"input":{"test":1.0},"max_displacement":0.0004}
    });
    let result = json!({"job_id":"owned-1","result":good["result"]});
    let check = |submission: &str,
                 terminal: &serde_json::Value,
                 saved: &serde_json::Value,
                 valid: bool| {
        with_service(
            &[
                (POST, submission),
                (STATUS, &terminal.to_string()),
                (READ, &saved.to_string()),
            ],
            |client| {
                let model = json!({"test":1});
                let mut study = client
                    .prepare_study("truss_3d", &model, POLL, LIMIT)
                    .unwrap();
                for step in [Submit, Wait, ReadResult] {
                    assert!(study.completed_receipt().is_err());
                    study.advance(step).unwrap();
                }
                if valid {
                    assert_eq!(
                        json!(study.completed_receipt().unwrap()),
                        json!({
                            "schema_version":"kyuubiki.study-receipt/v1","solve_kind":"truss_3d",
                            "job_id":"owned-1","project_id":"draft","simulation_case_id":"case-1",
                            "worker_id":"agent@local","result":saved["result"]
                        })
                    );
                } else {
                    assert!(study.completed_receipt().is_err());
                }
                assert_eq!(study.into_outcome().unwrap().result.as_ref(), Some(saved));
            },
        );
    };
    check(sent, &good, &result, true);
    check(SENT, &good, &result, false);
    for (key, bad) in [
        ("simulation_case_id", json!("other")),
        ("project_id", json!("other")),
        ("model_version_id", json!("version")),
        ("worker_id", json!("")),
        ("has_result", json!(false)),
        ("progress", json!(0.5)),
    ] {
        let mut wrong = good.clone();
        wrong["job"][key] = bad;
        check(sent, &wrong, &result, false);
    }
    good["result"]["max_displacement"] = json!(0.004);
    check(sent, &good, &result, false);
    good["result"]["input"]["test"] = json!(1.0000000000000002);
    check(
        sent,
        &good,
        &json!({"job_id":"owned-1","result":good["result"]}),
        false,
    );
}

#[test]
fn caller_can_pause_at_every_boundary_and_change_controller_without_resubmission() {
    with_service(&[(POST, SENT), (STATUS, END), (READ, RESULT)], |agent| {
        let model = json!({"test":1});
        let mut run = agent
            .prepare_study("truss_3d", &model, POLL, LIMIT)
            .unwrap();
        assert_eq!(run.drive(|_| Ok(Break(()))).unwrap(), Submit);
        assert!(run.advance(Wait).is_err());
        assert_eq!(
            run.drive(|at| {
                if at.stage == Submit {
                    assert_eq!(at.job_id, None);
                    assert!(at.receipt.is_none());
                    return Ok(Continue(()));
                }
                assert_eq!(at.job_id, Some("owned-1"));
                assert_eq!(at.receipt.unwrap()["job"]["status"], "queued");
                Ok(Break(()))
            })
            .unwrap(),
            Wait
        );
        assert!(run.advance(Submit).is_err());
        assert!(
            run.drive(|_| Err(SdkError::Transport("controller offline".into())))
                .is_err()
        );
        assert_eq!(run.checkpoint().stage, Wait);
        run.advance(Wait).unwrap();
        assert_eq!(run.checkpoint().stage, ReadResult);
        assert_eq!(
            run.checkpoint().receipt.unwrap()["job"]["status"],
            "completed"
        );
        let mut observed = vec![];
        assert_eq!(
            run.drive(|at| {
                observed.push(at.stage);
                Ok(Continue(()))
            })
            .unwrap(),
            Finished
        );
        assert_eq!(observed, [ReadResult, Finished]);
        assert_eq!(
            run.checkpoint().receipt.unwrap()["result"]["max_displacement"],
            0.0004
        );
        assert!(run.advance(ReadResult).is_err());
        let out = run.into_outcome().unwrap();
        assert_eq!(out.history.len(), 1);
        assert_eq!(out.result.unwrap()["job_id"], "owned-1");
    });
}

#[test]
fn missing_or_invalid_submission_receipts_are_never_replayed() {
    for response in ["", r#"{"job":{}}"#, r#"{"job":{"job_id":"bad/id"}}"#] {
        with_service(&[(POST, response)], |agent| {
            let input = json!({"test":1});
            let mut run = agent
                .prepare_study("truss_3d", &input, POLL, LIMIT)
                .unwrap();
            assert!(run.drive(|_| Ok(Continue(()))).is_err());
            assert_eq!(run.checkpoint().stage, Reconcile);
            assert_eq!(run.checkpoint().job_id, None);
            assert!(
                run.drive(|_| panic!("cannot ask for another submission"))
                    .is_err()
            );
            assert!(run.advance(Submit).is_err());
            assert!(run.into_outcome().is_err());
        });
    }
}

#[test]
fn read_errors_preserve_the_original_job_for_explicit_read_only_recovery() {
    let wrong = r#"{"job":{"job_id":"another","status":"completed","progress":1.0}}"#;
    let stale = r#"{"job_id":"another","result":{"max_displacement":0.01}}"#;
    with_service(
        &[
            (POST, SENT),
            (STATUS, wrong),
            (STATUS, END),
            (READ, ""),
            (READ, stale),
            (READ, RESULT),
        ],
        |agent| {
            let model = json!({"test":1});
            let mut run = agent
                .prepare_study("truss_3d", &model, POLL, LIMIT)
                .unwrap();
            for stage in [Wait, ReadResult, ReadResult] {
                assert!(run.drive(|_| Ok(Continue(()))).is_err());
                assert_eq!(run.checkpoint().stage, stage);
                assert_eq!(run.checkpoint().job_id, Some("owned-1"));
                assert!(run.advance(Submit).is_err());
            }
            run.advance(ReadResult).unwrap();
            assert_eq!(
                run.into_outcome().unwrap().result.unwrap()["job_id"],
                "owned-1"
            );
        },
    );
}

#[test]
fn timed_out_submission_must_be_reconciled_and_timed_out_reads_may_only_resume() {
    let limit = Duration::from_millis(500);
    let input = json!({"test":1});
    with_service(&[(POST, HOLD)], |agent| {
        let mut run = agent
            .prepare_study("truss_3d", &input, POLL, limit)
            .unwrap();
        assert!(matches!(run.advance(Submit), Err(SdkError::Timeout(_))));
        assert_eq!(run.checkpoint().stage, Reconcile);
        assert!(run.drive(|_| panic!("cannot resubmit")).is_err());
    });
    with_service(
        &[
            (POST, SENT),
            (STATUS, HOLD),
            (STATUS, END),
            (READ, HOLD),
            (READ, RESULT),
        ],
        |agent| {
            let mut run = agent
                .prepare_study("truss_3d", &input, POLL, limit)
                .unwrap();
            for stage in [Wait, ReadResult] {
                assert!(matches!(
                    run.drive(|_| Ok(Continue(()))),
                    Err(SdkError::Timeout(_))
                ));
                assert_eq!(run.checkpoint().stage, stage);
                assert_eq!(run.checkpoint().job_id, Some("owned-1"));
                assert!(run.advance(Submit).is_err());
            }
            assert_eq!(run.drive(|_| Ok(Continue(()))).unwrap(), Finished);
            assert_eq!(
                run.into_outcome().unwrap().result.unwrap()["job_id"],
                "owned-1"
            );
        },
    );
}

#[test]
fn cancellation_and_failure_finish_without_fetching_or_inventing_a_result() {
    for status in ["cancelled", "failed"] {
        let reply = json!({"job":{"job_id":"owned-1","status":status,"progress":0.25}}).to_string();
        with_service(&[(POST, SENT), (STATUS, &reply)], |agent| {
            let model = json!({"test":1});
            let mut run = agent
                .prepare_study("truss_3d", &model, POLL, LIMIT)
                .unwrap();
            assert_eq!(run.drive(|_| Ok(Continue(()))).unwrap(), Finished);
            let out = run.into_outcome().unwrap();
            assert_eq!(out.terminal["job"]["status"], status);
            assert!(out.result.is_none());
        });
    }
}

#[test]
fn unsupported_kind_or_invalid_wait_bounds_fail_before_a_callback_or_request() {
    with_service(&[], |agent| {
        let model = json!({"test":1});
        assert!(agent.prepare_study("unknown", &model, POLL, LIMIT).is_err());
        assert!(
            agent
                .prepare_study("truss_3d", &model, Duration::ZERO, LIMIT)
                .is_err()
        );
        assert!(
            agent
                .prepare_study("truss_3d", &model, LIMIT, POLL)
                .is_err()
        );
        assert!(
            agent
                .prepare_study("truss_3d", &json!(null), POLL, LIMIT)
                .is_err()
        );
    });
}

fn retry(client: &KyuubikiAgentClient, max_attempts: usize) -> SdkResult<RetriedStudyRunOutcome> {
    client.run_study_with_retry(
        "truss_3d",
        &json!({"test": 1}),
        POLL,
        LIMIT,
        true,
        &RetryPolicy {
            max_attempts,
            retry_on: vec![
                FailureClass::Server,
                FailureClass::Transport,
                FailureClass::Unknown,
            ],
            backoff: Duration::ZERO,
            backoff_multiplier: 1.0,
        },
    )
}

#[test]
fn result_retry_only_repeats_the_interrupted_read() {
    with_service(
        &[(POST, SENT), (STATUS, END), (READ, BUSY), (READ, RESULT)],
        |client| {
            let run = retry(client, 2).unwrap();
            assert_eq!(run.attempt_count, 2);
            assert_eq!(run.attempts[0].1, FailureClass::Server);
            assert_eq!(
                run.outcome.result.unwrap()["result"]["max_displacement"],
                0.0004
            );
        },
    );
}

#[test]
fn retry_budget_is_shared_by_status_and_result_reads() {
    with_service(
        &[(POST, SENT), (STATUS, ""), (STATUS, END), (READ, BUSY)],
        |client| {
            assert!(matches!(
                retry(client, 2),
                Err(SdkError::HttpStatus {
                    status_code: 503,
                    ..
                })
            ));
        },
    );
    with_service(&[], |client| {
        assert!(matches!(retry(client, 0), Err(SdkError::Validation { .. })));
    });
}

#[test]
fn retry_never_replays_an_uncertain_submission() {
    with_service(&[(POST, BUSY)], |client| {
        assert!(matches!(
            retry(client, 2),
            Err(SdkError::HttpStatus {
                status_code: 503,
                ..
            })
        ));
    });
    with_service(&[(POST, r#"{"job":{"status":"queued"}}"#)], |client| {
        assert!(matches!(retry(client, 2), Err(SdkError::Validation { .. })));
    });
}

#[test]
fn requested_result_cannot_disappear_after_a_completed_job() {
    with_service(&[(POST, SENT), (STATUS, END), (READ, MISSING)], |client| {
        assert!(matches!(
            retry(client, 2),
            Err(SdkError::HttpStatus {
                status_code: 404,
                ..
            })
        ));
    });
    with_service(&[(STATUS, END), (READ, MISSING)], |client| {
        assert!(matches!(
            client.fetch_job_bundle("owned-1", true),
            Err(SdkError::HttpStatus {
                status_code: 404,
                ..
            })
        ));
    });
    with_service(&[(STATUS, END)], |client| {
        let (_, result) = client.fetch_job_bundle("owned-1", false).unwrap();
        assert!(result.is_none());
    });
}

#[test]
fn paged_results_reject_same_job_replay_and_mid_scan_total_changes() {
    let first = "GET /api/v1/results/owned-1/chunks/nodes?offset=0&limit=2";
    let second = "GET /api/v1/results/owned-1/chunks/nodes?offset=2&limit=2";
    let page = r#"{"job_id":"owned-1","kind":"nodes","offset":0,"limit":2,"returned":2,"total":3,"items":[0,1]}"#;
    for bad in [
        page,
        r#"{"job_id":"owned-1","kind":"nodes","offset":2,"limit":2,"returned":2,"total":4,"items":[2,3]}"#,
        r#"{"job_id":"owned-1","kind":"elements","offset":2,"limit":2,"returned":1,"total":3,"items":[2]}"#,
        r#"{"job_id":"owned-1","kind":"nodes","offset":2,"limit":2,"returned":1,"total":3,"items":[]}"#,
    ] {
        with_service(&[(first, page), (second, bad)], |client| {
            let mut pages = client.iter_result_chunks("owned-1", "nodes", 2, 0, None);
            assert_eq!(pages.next().unwrap().unwrap()["items"], json!([0, 1]));
            assert!(matches!(
                pages.next(),
                Some(Err(SdkError::Validation { .. }))
            ));
            assert!(pages.next().is_none());
        });
    }

    let end = "GET /api/v1/results/owned-1/chunks/nodes?offset=5&limit=0";
    let empty = r#"{"job_id":"owned-1","kind":"nodes","offset":3,"limit":1,"returned":0,"total":3,"items":[]}"#;
    with_service(&[(end, empty)], |client| {
        assert_eq!(
            client
                .browse_result_chunks("owned-1", "nodes", 5, 0)
                .unwrap()["returned"],
            0
        );
        assert!(
            client
                .iter_result_chunks("owned-1", "nodes", 2, 0, Some(0))
                .next()
                .is_none()
        );
    });
}

#[test]
fn matching_job_id_is_not_a_result_body() {
    for broken in [
        r#"{"job_id":"owned-1"}"#,
        r#"{"job_id":"owned-1","result":null}"#,
        r#"{"job_id":"owned-1","result":[]}"#,
    ] {
        with_service(&[(POST, SENT), (STATUS, END), (READ, broken)], |client| {
            assert!(matches!(retry(client, 2), Err(SdkError::Validation { .. })));
        });
    }
}

#[test]
fn missing_and_foreign_receipts_are_not_solver_outcomes() {
    for wrong in [
        r#"{"job":{"job_id":"old","status":"completed"}}"#,
        r#"{"job":{"job_id":"old","status":"running"}}"#,
        r#"{"job":{"status":"failed"}}"#,
    ] {
        with_service(&[(POST, SENT), (STATUS, wrong)], |client| {
            assert!(matches!(retry(client, 2), Err(SdkError::Validation { .. })));
        });
    }
    let chunk = "GET /api/v1/results/owned-1/chunks/nodes?offset=0&limit=2";
    with_service(
        &[
            (READ, r#"{"job_id":"old","result":{}}"#),
            (chunk, r#"{"job_id":"old","items":[]}"#),
            (STATUS, r#"{"job":{"job_id":"owned-1","status":"failed"}}"#),
        ],
        |client| {
            let plane = client.session.control_plane.as_ref().unwrap();
            assert!(matches!(
                plane.fetch_result("owned-1"),
                Err(SdkError::Validation { .. })
            ));
            assert!(matches!(
                client.browse_result_chunks("owned-1", "nodes", 0, 2),
                Err(SdkError::Validation { .. })
            ));
            let known = client.session.wait_for_job("owned-1", POLL, LIMIT).unwrap();
            assert_eq!(known.terminal["job"]["status"], "failed");
        },
    );
}
