#[path = "../../../tests/support/study_service.rs"]
mod fixture;
use fixture::*;
use kyuubiki_headless_sdk::StudyStage::*;
use kyuubiki_lese_study::{VisitError, run};
use serde_json::json;
use std::ops::ControlFlow::{Break, Continue};

const SCRIPT: &str = include_str!("../examples/study.lese");

#[test]
fn native_and_lese_can_alternate_at_the_same_checkpoint() {
    with_service(&[(POST, SENT), (STATUS, END), (READ, RESULT)], |agent| {
        let model = json!({"test":1});
        let mut study = agent
            .prepare_study("truss_3d", &model, POLL, LIMIT)
            .unwrap();
        assert_eq!(
            study
                .drive(|c| Ok(if c.stage == Wait {
                    Break(())
                } else {
                    Continue(())
                }))
                .unwrap(),
            Wait
        );
        let visit = run(&mut study, "fn main() = study.wait()", &[Wait], 1).unwrap();
        assert_eq!(visit.performed, [Wait]);
        assert_eq!(visit.stage, ReadResult);
        assert_eq!(study.checkpoint().job_id, Some("owned-1"));
        assert_eq!(study.drive(|_| Ok(Continue(()))).unwrap(), Finished);
        assert_eq!(
            study.into_outcome().unwrap().result.unwrap()["job_id"],
            "owned-1"
        );
    });
}

#[test]
fn fully_managed_study_has_to_fetch_the_actual_result() {
    with_service(&[(POST, SENT), (STATUS, END), (READ, RESULT)], |agent| {
        let model = json!({"test":1});
        let mut study = agent
            .prepare_study("truss_3d", &model, POLL, LIMIT)
            .unwrap();
        let visit = run(&mut study, SCRIPT, &[Submit, Wait, ReadResult], 3).unwrap();
        assert_eq!(visit.performed, [Submit, Wait, ReadResult]);
        assert_eq!(visit.stage, Finished);
        assert!(run(&mut study, SCRIPT, &[Submit, Wait, ReadResult], 3).is_err());
        assert_eq!(
            study.into_outcome().unwrap().result.unwrap()["result"]["max_displacement"],
            0.0004
        );
    });
}

#[test]
fn failed_solver_is_not_a_successful_read_even_when_the_program_ends_normally() {
    let failed = r#"{"job":{"job_id":"owned-1","status":"failed","progress":0.1}}"#;
    with_service(&[(POST, SENT), (STATUS, failed)], |agent| {
        let model = json!({"test":1});
        let mut study = agent
            .prepare_study("truss_3d", &model, POLL, LIMIT)
            .unwrap();
        let visit = run(&mut study, SCRIPT, &[Submit, Wait, ReadResult], 3).unwrap();
        assert_eq!(visit.performed, [Submit, Wait]);
        let outcome = study.into_outcome().unwrap();
        assert_eq!(outcome.terminal["job"]["status"], "failed");
        assert!(outcome.result.is_none());
    });
}

#[test]
fn no_effects_for_bad_source_partial_grants_cold_unauthorized_branches_or_wrong_order() {
    with_service(&[], |agent| {
        let model = json!({"test":1});
        let mut study = agent
            .prepare_study("truss_3d", &model, POLL, LIMIT)
            .unwrap();
        for (source, allowed, max) in [
            ("fn main() = true", vec![Submit], 1),
            ("fn main() = study.wait()", vec![Wait], 1),
            ("fn main() = unknown()", vec![Submit], 1),
            ("fn main() = study.submit()", vec![Submit], 0),
            ("fn main() = study.submit()", vec![Submit, Submit], 1),
            ("fn main() = study.submit()", vec![Finished], 1),
            (
                "fn main() = choose(when: true, then: study.submit(), otherwise: study.wait())",
                vec![Submit],
                1,
            ),
            (SCRIPT, vec![Submit], 1),
        ] {
            assert!(run(&mut study, source, &allowed, max).is_err(), "{source}");
            assert_eq!(study.checkpoint().stage, Submit, "{source}");
        }
    });
}

#[test]
fn fuel_independent_depth_gate_preserves_an_acknowledged_submit_for_native_takeover() {
    with_service(&[(POST, SENT), (STATUS, END), (READ, RESULT)], |agent| {
        let model = json!({"test":1});
        let mut study = agent
            .prepare_study("truss_3d", &model, POLL, LIMIT)
            .unwrap();
        assert!(matches!(
            run(&mut study, SCRIPT, &[Submit, Wait, ReadResult], 1),
            Err(VisitError::Budget)
        ));
        assert_eq!(study.checkpoint().stage, Wait);
        assert_eq!(study.checkpoint().job_id, Some("owned-1"));
        assert!(matches!(
            run(&mut study, "fn main() = study.submit()", &[Submit], 1),
            Err(VisitError::Order)
        ));
        assert_eq!(study.drive(|_| Ok(Continue(()))).unwrap(), Finished);
    });
}

#[test]
fn uncertain_submission_cannot_be_retried_after_switching_controllers() {
    with_service(&[(POST, "")], |agent| {
        let model = json!({"test":1});
        let mut study = agent
            .prepare_study("truss_3d", &model, POLL, LIMIT)
            .unwrap();
        assert!(matches!(
            run(&mut study, SCRIPT, &[Submit, Wait, ReadResult], 3),
            Err(VisitError::Host(_))
        ));
        assert_eq!(study.checkpoint().stage, Reconcile);
        assert!(run(&mut study, SCRIPT, &[Submit, Wait, ReadResult], 3).is_err());
        assert!(study.drive(|_| Ok(Continue(()))).is_err());
    });
}

#[test]
fn adapter_and_desktop_share_the_pin_but_native_builds_do_not_resolve_any_lese_packages() {
    let pin: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../../config/leselang-test-lock.json"
    ))
    .unwrap();
    let revision = pin["revision"].as_str().unwrap();
    let version = pin["projectVersion"].as_str().unwrap();
    let lock = include_str!("../Cargo.lock");
    let mut count = 0;
    for entry in lock
        .split("[[package]]")
        .filter(|e| e.contains("name = \"leselang-"))
    {
        count += 1;
        assert!(entry.contains(&format!("version = \"{version}\"")));
        assert!(entry.contains(&format!("?rev={revision}#{revision}")));
    }
    assert!(count > 0);
    for native in [
        include_str!("../../../Cargo.lock"),
        include_str!("../../../../../workers/rust/Cargo.lock"),
    ] {
        assert!(!native.contains("leselang-"));
    }
}
