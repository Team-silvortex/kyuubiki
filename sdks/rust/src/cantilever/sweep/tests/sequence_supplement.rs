use super::*;
#[path = "sequence_stress.rs"]
mod stress;

const QUOTE: SensorQuote = SensorQuote {
    sensor_nm: 50,
    fee: 40,
};

fn stopped(dir: &Path) -> SequenceCheckpoint {
    let old = stop(dir, 9);
    let mut writer = SequenceWriter::new(dir);
    let mut log = writer.submit(start_batch(&old, 202.)).unwrap();
    while let Some(a) = log.report.next {
        log = writer
            .submit(SequenceEvent::Measurement(submit(
                &log,
                Some(synthetic(a, 202.)),
            )))
            .unwrap();
    }
    assert_eq!(
        (log.report.state, log.report.remaining),
        (SequenceState::BudgetStop, 2)
    );
    log
}

fn first(revision: &str, p: Supplement) -> SequenceEvent {
    SequenceEvent::Supplement(SupplementSubmission {
        revision: revision.to_owned(),
        supplement: p,
        reading: synthetic_at(p.fit, 202., p.sensor_nm),
    })
}

#[test]
fn compare_thick_beam_supplements_against_independent_forward_readings() {
    compare(false);
}

fn replan_after_miss(dir: &Path, previous: &SequenceCheckpoint) {
    let mut writer = SequenceWriter::new(dir);
    let rev = &previous.revision;
    // The instrument has already been rented. Reopening must not charge it again.
    assert!(writer.plan_supplement(rev, Some(QUOTE)).is_err());
    let plan = writer
        .plan_supplement(rev, Some(SensorQuote { fee: 0, ..QUOTE }))
        .unwrap();
    assert_eq!(plan.ranked.len(), 72);
    assert!(plan.ranked.iter().all(|row| row.option.fit.span_mm != 150.
        && row.option.top_up == 13
        && row.option.fee == 0));
    let best = &plan.ranked[0];
    assert!(best.projected_pass);
    let p = best.option;
    assert_eq!(
        (p.fit.span_mm, p.fit.probe_pct, p.sensor_nm),
        (125., 10, 50)
    );
    let training = writer.submit(first(rev, p)).unwrap();
    let a = training.report.next.unwrap();
    let done = writer
        .submit(SequenceEvent::Measurement(submit(
            &training,
            Some(synthetic_at(a, 202., p.sensor_nm)),
        )))
        .unwrap();
    let r = done.report;
    println!(
        "second recommendation {:?}, evidence {:?}",
        best, r.evidence[1]
    );
    assert_eq!(r.evidence[1].checked_spans, 4);
    assert_eq!(r.state, SequenceState::Complete);
    assert_eq!((r.spent, r.limit, r.remaining), (244, 244, 0));
    assert!(r.next.is_none());
    assert!(writer.plan_supplement(&done.revision, None).is_err());
    assert_eq!(
        serde_json::to_value(&r.history[..17]).unwrap(),
        serde_json::to_value(&previous.report.history).unwrap()
    );
    assert_eq!(
        SequenceCheckpoint::reopen(dir).unwrap().revision,
        done.revision
    );
}

#[test]
#[ignore = "replay 90 independent on-disk journals"]
fn exhaustive_supplement_replay() {
    compare(true);
}

#[test]
fn supplement_is_atomic_and_requires_an_independent_check() {
    let temp = Temp::new();
    let dir = temp.0.join("guard");
    let original = stopped(&dir);
    let rev = &original.revision;
    let mut writer = SequenceWriter::new(&dir);
    assert!(writer.plan_supplement("old", None).is_err());
    assert!(
        writer
            .plan_supplement(
                rev,
                Some(SensorQuote {
                    sensor_nm: 100,
                    fee: 40
                })
            )
            .is_err()
    );
    let plan = writer.plan_supplement(rev, None).unwrap();
    assert_eq!(plan.ranked.len(), 45);
    let p = plan.ranked[0].option;
    let mut invalid = p;
    invalid.top_up += 1;
    assert!(writer.submit(first(rev, invalid)).is_err());
    let mut invalid = p;
    invalid.fit.probe_pct = 11;
    assert!(writer.submit(first(rev, invalid)).is_err());
    assert_eq!(SequenceCheckpoint::reopen(&dir).unwrap().revision, *rev);

    let fit = writer.submit(first(rev, p)).unwrap();
    assert!(writer.submit(first(rev, p)).is_err());
    assert!(writer.plan_supplement(rev, None).is_err());
    assert!(!fit.report.evidence[1].passed);
    let mut check = synthetic(fit.report.next.unwrap(), 202.);
    // A new process has no continuity evidence. The four remaining units
    // cover the holdout only, not a fresh zero/load/unload cycle.
    let reopened = SequenceCheckpoint::reopen(&dir).unwrap();
    let gate = reopened.baseline.as_ref().unwrap();
    assert_eq!((gate.cost, gate.reserve, gate.shortfall), (8, 4, 8));
    let mut other = SequenceWriter::new(&dir);
    assert!(other.submit(repeat(&reopened, [0.; 2], [0.; 2])).is_err());
    assert!(
        other
            .submit(SequenceEvent::Measurement(submit(&reopened, Some(check))))
            .is_err()
    );
    assert_eq!(
        SequenceCheckpoint::reopen(&dir).unwrap().revision,
        fit.revision
    );

    // The still-live original session must respect the independent veto.
    check.tip_um += 3.;
    let veto = writer
        .submit(SequenceEvent::Measurement(submit(&fit, Some(check))))
        .unwrap();
    assert_eq!(veto.report.state, SequenceState::CheckHoldout);
    assert!(!veto.report.evidence[1].passed);
    assert_eq!(veto.report.spent, 191);
    assert!(writer.plan_supplement(&veto.revision, None).is_err());
}

fn compare(all: bool) {
    let temp = Temp::new();
    let dir = temp.0.join("base");
    let original = stopped(&dir);
    let writer = SequenceWriter::new(&dir);
    let plan = writer
        .plan_supplement(&original.revision, Some(QUOTE))
        .unwrap();
    let base = plan.original.unwrap();
    assert_eq!((base.span_mm, base.probe_pct), (225., 20));
    assert_eq!(plan.ranked.len(), 90);
    let best = plan.ranked[0].option;
    assert_eq!(
        (
            best.fit.span_mm,
            best.fit.probe_pct,
            best.top_up,
            best.sensor_nm
        ),
        (125., 10, 11, 100)
    );
    let mut grid = std::collections::BTreeSet::new();
    let mut hits = [0; 2];
    let mut misses = [0; 2];
    let mut categories = std::collections::BTreeSet::new();
    for (idx, choice) in plan.ranked.iter().enumerate() {
        let p = choice.option;
        assert!(grid.insert((p.fit.span_mm as u32, p.fit.probe_pct, p.sensor_nm)));
        assert_eq!(p.top_up, if p.sensor_nm == 100 { 11 } else { 51 });
        let key = (
            p.fit.span_mm != base.span_mm,
            p.fit.probe_pct != base.probe_pct,
            p.sensor_nm != 100,
        );
        let near_limit = p.fit.span_mm == 150. && p.fit.probe_pct == 20 && p.sensor_nm == 50;
        if !categories.insert(key) && !all && !near_limit {
            continue;
        }
        let other = temp.0.join(idx.to_string());
        fs::create_dir(&other).unwrap();
        for file in fs::read_dir(&dir).unwrap() {
            let file = file.unwrap();
            fs::copy(file.path(), other.join(file.file_name())).unwrap();
        }
        let mut writer = SequenceWriter::new(&other);
        let fit = writer.submit(first(&original.revision, p)).unwrap();
        let a = fit.report.next.unwrap();
        assert_eq!(a.level, 3);
        assert!(!fit.report.evidence[1].passed);
        let check = writer
            .submit(SequenceEvent::Measurement(submit(
                &fit,
                Some(synthetic_at(a, 202., p.sensor_nm)),
            )))
            .unwrap();
        let r = &check.report;
        let pass = r.state == SequenceState::Complete;
        if near_limit {
            assert!(choice.projected_pass && !pass);
            assert!((r.evidence[1].margin_gpa.unwrap() - 0.188895).abs() < 1e-5);
            replan_after_miss(&other, &check);
        }
        if pass {
            hits[usize::from(key.2)] += 1;
        }
        if pass != choice.projected_pass {
            misses[usize::from(choice.projected_pass)] += 1;
        }
        if !all || pass || choice.projected_pass {
            println!(
                "category {key:?} L={} pct={} sensor={} delta={} predicted={:?} measured={:?} state={:?}",
                a.span_mm,
                a.probe_pct,
                p.sensor_nm,
                p.top_up,
                choice.margin_gpa,
                r.evidence[1].margin_gpa,
                r.state
            );
        }
        if idx == 0 {
            assert!(pass && choice.projected_pass);
            assert!((r.evidence[1].margin_gpa.unwrap() - 0.429015822).abs() < 1e-7);
            println!(
                "independent check: {:?} {:?} {:?}",
                fit.report.history.last().unwrap().reading,
                r.history.last().unwrap().reading,
                r.evidence[1]
            );
            assert_eq!(
                serde_json::to_value(SequenceCheckpoint::reopen(&other).unwrap()).unwrap(),
                serde_json::to_value(&check).unwrap()
            );
        }
        if !key.0 && !key.1 {
            assert!(!pass);
        }
        assert_eq!(
            serde_json::to_value(&r.history[..15]).unwrap(),
            serde_json::to_value(&original.report.history).unwrap()
        );
        assert_eq!(fit.report.evidence[1].margin_gpa, r.evidence[1].margin_gpa);
        assert_eq!(r.spent, 178 + p.cost);
        assert_eq!(r.remaining, 0);
        assert_eq!(r.limit, 180 + p.top_up);
    }
    if all {
        for l in (125..=225).step_by(25) {
            for pct in (10..=90).step_by(10) {
                for nm in [50, 100] {
                    assert!(grid.contains(&(l, pct, nm)));
                }
            }
        }
        assert_eq!(hits, [4, 6]);
        assert_eq!(misses, [0, 1]);
        println!("passes (100,50 nm): {hits:?}, missed pass / false alarm {misses:?}");
    }
    assert_eq!(categories.len(), 8);
    assert_eq!(
        SequenceCheckpoint::reopen(&dir).unwrap().revision,
        original.revision
    );
}
