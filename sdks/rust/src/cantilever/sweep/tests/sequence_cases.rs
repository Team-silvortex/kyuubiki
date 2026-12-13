use super::resource_cases::{reference_gap, request};
use super::*;
use SequenceState::*;

fn run(q: &ResourceRequest, sensor: u32) -> SequenceReport {
    q.replay_sequence(sensor, usize::MAX).unwrap()
}

#[test]
fn baseline_stops_after_the_required_checks_and_respects_individual_fits() {
    let q = request();
    let report = run(&q, 100);
    assert_eq!(
        (report.state, report.spent, report.remaining),
        (Complete, 144, 36)
    );
    assert!(report.next.is_none());
    let steps = &report.history;
    assert_eq!(
        steps.iter().map(|h| h.action.level).collect::<Vec<_>>(),
        [1, 2, 3, 1, 3, 1, 2, 3, 1, 2, 3]
    );
    assert_eq!(
        steps
            .iter()
            .map(|h| h.action.span_mm as u32)
            .collect::<Vec<_>>(),
        [250, 250, 250, 100, 100, 250, 250, 250, 100, 100, 100]
    );
    assert!(steps[3].evidence.modulus_gpa.unwrap()[1] < 198.);
    assert!(!steps[3].evidence.passed);
    assert!(steps[4].evidence.passed);
    assert!(steps[8].evidence.modulus_gpa.unwrap()[0] < 200.);
    assert!(!steps[9].evidence.passed);
    for (i, h) in steps.iter().enumerate() {
        if h.action.level == 3 {
            assert_eq!(h.evidence.modulus_gpa, steps[i - 1].evidence.modulus_gpa);
            assert_eq!(h.evidence.margin_gpa, steps[i - 1].evidence.margin_gpa);
        }
    }
    assert!(
        report
            .evidence
            .iter()
            .all(|s| s.passed && s.checked_spans == 2)
    );
    assert!((report.evidence[1].margin_gpa.unwrap() - 0.34958905).abs() < 1e-6);
}

#[test]
fn tight_schedule_clearance_matches_independent_elimination_for_both_beams() {
    let mut q = request();
    q.costs.limit = 132;
    q.setup = SetupBudget::default();
    for specimen in &mut q.specimens {
        specimen.force_error_n = 0.;
        specimen.spans.remove(1);
    }
    let report = run(&q, 100);
    assert_eq!(report.state, Complete);
    assert_eq!(report.history.len(), 8);
    for (s, evidence) in q.specimens.iter().zip(report.evidence) {
        // Both probes, only the second load. The third load must not narrow the interval.
        let oracle = reference_gap(s, 0b11, &[1], 0.1).unwrap();
        assert!((evidence.margin_gpa.unwrap() - oracle).abs() < 1e-7);
    }
}

#[test]
fn changing_only_the_last_pair_can_skip_a_training_load_but_never_the_holdout() {
    let mut q = request();
    let baseline = q.replay_sequence(100, 9).unwrap();
    assert_eq!(baseline.next.unwrap().level, 2);
    // A different short-span observation can rule out E0 one step earlier.
    assert_eq!(baseline.history[8].reading.probe_um, 5.8);
    q.specimens[1].spans[0].probe_um[0] = 5.7;
    let revised = q.replay_sequence(100, 9).unwrap();
    assert_eq!(revised.spent, baseline.spent);
    assert_eq!(
        serde_json::to_value(&revised.history[..8]).unwrap(),
        serde_json::to_value(&baseline.history[..8]).unwrap()
    );
    assert_eq!(revised.next.unwrap().level, 3);
    assert!((revised.evidence[1].margin_gpa.unwrap() - 0.398542).abs() < 1e-6);
    assert!(!revised.evidence[1].passed);
}

#[test]
fn prefix_is_independent_of_unacquired_values_and_archive_order() {
    let q = request();
    let reference = run(&q, 100);
    for n in 0..=reference.history.len() {
        let mut masked = q.clone();
        for sample in &mut masked.specimens {
            sample.spans.reverse();
            for s in &mut sample.spans {
                for level in 0..3 {
                    if !reference.history[..n].iter().any(|h| {
                        h.action.target_nm == sample.target_nm
                            && h.action.span_mm == s.span_mm
                            && usize::from(h.action.level) == level + 1
                    }) {
                        s.loads_n[level] = f64::NAN;
                        s.probe_um[level] = -1.;
                        s.tips_um[level] = f64::INFINITY;
                    }
                }
            }
        }
        let prefix = masked.replay_sequence(100, n).unwrap();
        assert_eq!(prefix.next, reference.history.get(n).map(|h| h.action));
        assert_eq!(
            serde_json::to_value(&prefix.history).unwrap(),
            serde_json::to_value(&reference.history[..n]).unwrap()
        );
        if prefix.next.is_some() {
            assert!(masked.replay_sequence(100, n + 1).is_err());
        }
    }
}

#[test]
fn cost_reserve_is_enforced_before_new_mounts_and_never_rebills_rental() {
    let mut q = request();
    q.costs.limit = 131;
    let blocked = run(&q, 100);
    assert_eq!(
        (blocked.state, blocked.shortfall, blocked.spent),
        (BudgetStop, 1, 0)
    );
    assert!(blocked.history.is_empty() && blocked.next.is_none());
    q.costs.limit = 132;
    let tight = run(&q, 100);
    assert_eq!(
        (tight.state, tight.spent, tight.remaining),
        (Complete, 132, 0)
    );
    assert_eq!(tight.history.len(), 8);
    for pair in tight.history.chunks_exact(2) {
        assert_eq!((pair[0].action.level, pair[1].action.level), (2, 3));
    }
    q.costs.limit = 104;
    let mid = run(&q, 200);
    assert_eq!(mid.state, BudgetStop);
    assert!(mid.spent <= 104 && mid.shortfall > 0 && !mid.history.is_empty());
    q.costs.limit = 180;
    let all = run(&q, 200);
    assert_eq!(all.state, Exhausted);
    assert!(all.next.is_none());
    assert_eq!(all.history.last().unwrap().action.span_mm, 225.);
    assert_eq!(all.remaining, 59);
    assert!(q.sequence(99).is_err());
    q.costs.rounds = 2;
    assert!(q.sequence(100).is_err());
}

#[test]
fn a_conflict_is_charged_and_vetoes_acceptance_without_a_retry() {
    let mut q = request();
    q.specimens[1].spans[0].tips_um[2] += 5.;
    let mismatch = run(&q, 100);
    assert_eq!((mismatch.state, mismatch.spent), (CheckHoldout, 144));
    assert!(!mismatch.evidence[1].passed && mismatch.next.is_none());
    assert_eq!(
        mismatch.evidence[1].modulus_gpa,
        mismatch.history[9].evidence.modulus_gpa
    );
    q.specimens[0].spans[2].tips_um[1] += 5.;
    let conflict = run(&q, 100);
    assert_eq!((conflict.state, conflict.spent), (CheckFit, 93));
    assert_eq!(conflict.history.len(), 2);
}

#[test]
fn online_submission_is_bound_to_the_requested_position_and_load() {
    let q = request();
    let mut study = q.sequence(100).unwrap();
    let first = study.report().next.unwrap();
    let r = q.specimens[0].spans[2];
    let reading = SequenceReading {
        force_n: r.loads_n[0],
        probe_um: r.probe_um[0],
        tip_um: r.tips_um[0],
    };
    assert!(
        study
            .observe(
                SequenceAction {
                    span_mm: 100.,
                    ..first
                },
                reading
            )
            .is_err()
    );
    assert!(
        study
            .observe(
                first,
                SequenceReading {
                    force_n: 2.4,
                    ..reading
                }
            )
            .is_err()
    );
    assert_eq!(study.report().spent, 0);
    study.observe(first, reading).unwrap();
    assert!(study.observe(first, reading).is_err());
    assert_eq!(study.report().spent, 89);
    assert_eq!(study.report().next.unwrap().load_n, 2.4);
}
