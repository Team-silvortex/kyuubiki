use super::*;

fn bounds(percent: f64, fixture: f64) -> SupplementStress {
    SupplementStress {
        reading_pct: percent,
        setup: SetupBudget {
            probe_mm: 0.05,
            span_mm: 0.,
            remount_pct: fixture,
        },
    }
}

#[test]
fn thick_beam_robust_screen() {
    let root = Temp::new();
    let dir = root.0.join("study");
    let log = stopped(&dir);
    let writer = SequenceWriter::new(&dir);
    for (p, d, expected) in [(100., 1., [0, 0]), (50., 0.25, [1, 3])] {
        let plan = writer
            .plan_robust_supplement(&log.revision, Some(QUOTE), bounds(p, d))
            .unwrap();
        let mut counts = [0; 2];
        for item in &plan.ranked {
            if item.qualifies() {
                counts[usize::from(item.option.sensor_nm == 50)] += 1;
            }
            if let Some(check) = &item.stress_test {
                assert_eq!(check.cases, 129);
                assert_eq!(
                    check.passed
                        + check.fit_conflicts
                        + check.below_target
                        + check.holdout_conflicts,
                    check.cases
                );
            }
        }
        println!("noise {p}, fixture {d} : {counts:?}");
        assert_eq!(counts, expected);
        assert_eq!(plan.ranked.len(), 90);
        assert_eq!(
            plan.ranked
                .iter()
                .filter(|r| r.stress_test.is_some())
                .count(),
            11
        );
        if counts[0] > 0 {
            let best = &plan.ranked[0];
            let a = best.option.fit;
            assert_eq!(
                (
                    a.span_mm,
                    a.probe_pct,
                    best.option.top_up,
                    best.option.sensor_nm
                ),
                (125., 10, 11, 100)
            );
            assert!(
                (best.stress_test.as_ref().unwrap().worst_margin_gpa.unwrap() - 0.228761695).abs()
                    < 1e-7
            );
        }
        for nm in [100, 50] {
            let best = plan
                .ranked
                .iter()
                .find(|item| item.option.sensor_nm == nm)
                .unwrap();
            println!(
                "  ±{nm} nm L={} pct={} {:?}",
                best.option.fit.span_mm, best.option.fit.probe_pct, best.stress_test
            );
        }
    }
    assert_eq!(
        SequenceCheckpoint::reopen(&dir).unwrap().revision,
        log.revision
    );
}

#[test]
#[ignore = "sensitivity to fixture and effective length tolerances"]
fn stress_length_sensitivity() {
    let root = Temp::new();
    let dir = root.0.join("span");
    let log = stopped(&dir);
    let writer = SequenceWriter::new(&dir);
    for (fixture, span, expected) in [
        (0.5, 0., 0),
        (0.25, 0.1, 0),
        (0.25, 0.025, 2),
        (0.25, 0.01, 4),
    ] {
        let mut stress = bounds(50., fixture);
        stress.setup.span_mm = span;
        let plan = writer
            .plan_robust_supplement(&log.revision, Some(QUOTE), stress)
            .unwrap();
        let passes = plan.ranked.iter().filter(|item| item.qualifies()).count();
        let first = &plan.ranked[0];
        println!("fixture {fixture} span {span} qualified={passes} best={first:?}");
        assert_eq!(passes, expected);
        assert_eq!(first.robust_pass, Some(expected > 0));
        if span == 0.1 {
            let t = first.stress_test.as_ref().unwrap();
            assert_eq!(
                (t.passed, t.fit_conflicts, t.holdout_conflicts),
                (47, 136, 74)
            );
        }
        assert_eq!(
            first.stress_test.as_ref().unwrap().cases,
            if span == 0. { 129 } else { 257 }
        );
    }
}

#[test]
fn stress_bounds_are_checked_without_changing_the_log() {
    let root = Temp::new();
    let dir = root.0.join("bounds");
    let log = stopped(&dir);
    let writer = SequenceWriter::new(&dir);
    let mut invalid_span = bounds(50., 1.);
    invalid_span.setup.span_mm = 0.11;
    let mut invalid_probe = bounds(50., 1.);
    invalid_probe.setup.probe_mm = f64::NAN;
    for invalid in [
        bounds(-1., 1.),
        bounds(100.1, 0.),
        bounds(50., 1.01),
        invalid_span,
        invalid_probe,
    ] {
        assert!(
            writer
                .plan_robust_supplement(&log.revision, None, invalid)
                .is_err()
        );
    }
    let zero = SupplementStress {
        reading_pct: 0.,
        setup: SetupBudget::default(),
    };
    assert!(writer.plan_robust_supplement("old", None, zero).is_err());
    let plan = writer
        .plan_robust_supplement(&log.revision, None, zero)
        .unwrap();
    assert_eq!(plan.ranked.len(), 45);
    assert_eq!(plan.ranked.iter().filter(|c| c.qualifies()).count(), 4);
    for item in plan.ranked.iter().filter(|c| c.qualifies()) {
        let t = item.stress_test.as_ref().unwrap();
        assert_eq!((t.cases, t.passed), (1, 1));
        assert_eq!(item.margin_gpa, t.worst_margin_gpa);
    }
    assert_eq!(
        SequenceCheckpoint::reopen(&dir).unwrap().revision,
        log.revision
    );
}

// Use a fixed, independently specified physical specimen instead of the
// training centre. Vary both readouts separately, with one shared mount.
#[test]
#[ignore = "independent replay of 129 fixed-span journals"]
fn stress_physical_forward_replay() {
    assert!((replay(0.) - 0.2501471266).abs() < 1e-7);
}

#[test]
#[ignore = "independent replay of 257 journals with effective span error"]
fn stress_span_forward_replay() {
    assert!(replay(0.025) >= 0.2);
}

fn replay(span_error: f64) -> f64 {
    let root = Temp::new();
    let dir = root.0.join("base");
    let original = stopped(&dir);
    let writer = SequenceWriter::new(&dir);
    let mut stress = bounds(50., 0.25);
    stress.setup.span_mm = span_error;
    let plan = writer
        .plan_robust_supplement(&original.revision, Some(QUOTE), stress)
        .unwrap();
    let p = plan.ranked[0].option;
    assert!(plan.ranked[0].qualifies());
    let mut passes = 0;
    let mut worst = f64::INFINITY;
    let corners = if span_error == 0. { 128 } else { 256 };
    for i in 0..=corners {
        let other = root.0.join(i.to_string());
        fs::create_dir(&other).unwrap();
        for file in fs::read_dir(&dir).unwrap() {
            let file = file.unwrap();
            fs::hard_link(file.path(), other.join(file.file_name())).unwrap();
        }
        let sign = |bit| {
            if i == corners {
                0.
            } else if i & (1 << bit) == 0 {
                -1.
            } else {
                1.
            }
        };
        let l = p.fit.span_mm + span_error * sign(7);
        let x = p.fit.span_mm * f64::from(p.fit.probe_pct) / 100. + 0.05 * sign(0);
        let u = |z: f64, f: f64, bit| {
            f * (2. * z * z * (3. * l - z) / (25. * 3.724_f64.powi(3) * 202.)
                + 6. * (1. + 0.0025 * sign(1))
                + 10. * (1. + 0.0025 * sign(2)) * l * z / 250_f64.powi(2))
                + 0.05 * sign(bit)
        };
        let pair = |force_n: f64, k| SequenceReading {
            force_n,
            probe_um: u(x, force_n, k),
            tip_um: u(l, force_n, k + 1),
        };
        let mut w = SequenceWriter::new(&other);
        let fit = w
            .submit(SequenceEvent::Supplement(SupplementSubmission {
                revision: original.revision.clone(),
                supplement: p,
                reading: pair(2.3998, 3),
            }))
            .unwrap();
        if fit.report.next.is_none() {
            continue;
        }
        let check = w
            .submit(SequenceEvent::Measurement(submit(
                &fit,
                Some(pair(3.0005, 5)),
            )))
            .unwrap();
        let r = check.report;
        assert_eq!((r.limit, r.spent, r.remaining), (191, 191, 0));
        if r.state == SequenceState::Complete {
            passes += 1;
            let [lo, hi] = r.evidence[1].modulus_gpa.unwrap();
            assert!(lo <= 202. && 202. <= hi);
            worst = worst.min(r.evidence[1].margin_gpa.unwrap());
        }
    }
    println!(
        "independent physical corners: {passes}/{}, worst gap {worst}",
        corners + 1
    );
    assert_eq!(passes, corners + 1);
    worst
}
