use super::*;

fn request() -> PrecisionRequest {
    PrecisionRequest {
        specimens: ["3701", "3728"].map(|id| setup_cases::sample(id, 1000)),
        start_sensor_nm: 400,
        budget: SetupBudget {
            probe_mm: 0.1,
            span_mm: 0.1,
            remount_pct: 5.,
        },
        weights: [1.; 4],
        min_margin_gpa: 0.2,
    }
}

#[test]
fn pair_uses_unrounded_clearance_and_each_frontier_point_is_indivisible() {
    let request = request();
    let report = request.estimate().unwrap();
    assert_eq!(
        (report.examined, report.passed, report.unverified),
        (384, 99, 0)
    );
    assert_eq!(report.frontier.len(), 21);
    let first = &report.frontier[0];
    assert_eq!(first.sensor_nm, 100);
    assert_eq!(
        first.budget,
        SetupBudget {
            probe_mm: 0.05,
            span_mm: 0.1,
            remount_pct: 1.
        }
    );
    assert!((first.margin_gpa - 0.34958905).abs() < 1e-6);
    for (i, candidate) in report.frontier.iter().enumerate() {
        assert!(candidate.margin_gpa >= request.min_margin_gpa);
        assert!(candidate.effort >= first.effort);
        for (j, other) in report.frontier.iter().enumerate() {
            assert!(
                i == j
                    || other.sensor_nm < candidate.sensor_nm
                    || other.budget.span_mm < candidate.budget.span_mm
                    || other.budget.probe_mm < candidate.budget.probe_mm
                    || other.budget.remount_pct < candidate.budget.remount_pct
            );
        }
    }
    for (i, mut input) in request.specimens.clone().into_iter().enumerate() {
        input.observation.sensor_nm = first.sensor_nm;
        let fit = input.assess_setup(first.budget).unwrap().combined;
        assert_eq!(fit.finding, JointFinding::BothRequired);
        assert_eq!(fit.modulus_gpa.unwrap(), first.modulus_gpa[i]);
    }
    let old = setup_cases::sample("3728", 250)
        .assess_setup(SetupBudget {
            probe_mm: 0.02,
            span_mm: 0.02,
            remount_pct: 1.,
        })
        .unwrap()
        .combined
        .modulus_gpa
        .unwrap();
    assert_eq!(format!("{:.3}", old[0]), "200.200");
    assert!(old[0] - 200. < 0.2);
    assert!(!report.frontier.iter().any(|x| x.sensor_nm == 250
        && x.budget.probe_mm >= 0.02
        && x.budget.span_mm >= 0.02
        && x.budget.remount_pct >= 1.));
    assert_eq!(report.input.specimens[0].observation.sensor_nm, 1000);
}

#[test]
fn exhaustive_setup_reviews_match_the_pruned_pair_search() {
    let req = request();
    let result = req.estimate().unwrap();
    let mut count = 0;
    let mut kept = 0;
    // Reuse only the fixed readings fit. Recompute every combined case
    // without the planner's shortcuts or dominance helper.
    for sensor in [100, 150, 200, 250, 300, 400] {
        let mut samples = req.specimens.clone();
        for sample in &mut samples {
            sample.observation.sensor_nm = sensor;
        }
        let reports = samples.map(|s| s.estimate().unwrap());
        for probe_mm in [0.01, 0.02, 0.05, 0.1] {
            for span_mm in [0.01, 0.02, 0.05, 0.1] {
                for remount_pct in [0.5, 1., 2.5, 5.] {
                    let b = SetupBudget {
                        probe_mm,
                        span_mm,
                        remount_pct,
                    };
                    let reviews = reports.each_ref().map(|r| r.setup_case(b));
                    let meets = reports.iter().zip(reviews).all(|(r, review)| {
                        r.finding == JointFinding::BothRequired
                            && review.finding == JointFinding::BothRequired
                            && review.modulus_gpa.is_some_and(|[lo, hi]| {
                                hi <= r.nominal_gpa - 0.2 || lo >= r.nominal_gpa + 0.2
                            })
                    });
                    let covered = result.frontier.iter().any(|c| {
                        c.sensor_nm >= sensor
                            && c.budget.probe_mm >= probe_mm
                            && c.budget.span_mm >= span_mm
                            && c.budget.remount_pct >= remount_pct
                    });
                    assert_eq!(meets, covered, "{sensor} nm, {b:?}");
                    count += usize::from(meets);
                    if result
                        .frontier
                        .iter()
                        .any(|c| c.sensor_nm == sensor && c.budget == b)
                    {
                        kept += 1;
                    }
                }
            }
        }
    }
    assert_eq!((count, kept), (result.passed, result.frontier.len()));
}

#[test]
fn weighted_halvings_change_the_choice_not_the_gate() {
    let mut req = request();
    req.weights[0] = 3.;
    let report = req.estimate().unwrap();
    assert_eq!(report.passed, 99);
    let best = &report.frontier[0];
    assert_eq!(best.sensor_nm, 200);
    assert_eq!(
        best.budget,
        SetupBudget {
            probe_mm: 0.05,
            span_mm: 0.05,
            remount_pct: 0.5
        }
    );
    assert!((best.margin_gpa - 0.27682045).abs() < 1e-6);
}

#[test]
fn zero_axes_are_not_duplicated_and_bad_holdouts_do_not_win() {
    let mut req = request();
    req.budget = SetupBudget::default();
    req.start_sensor_nm = 100;
    let plan = req.estimate().unwrap();
    assert_eq!((plan.examined, plan.passed), (1, 1));
    assert_eq!(plan.frontier[0].effort, 0.);
    req.min_margin_gpa = 50.;
    assert!(req.estimate().unwrap().frontier.is_empty());
    req.min_margin_gpa = 0.;
    req.specimens[1].spans[1].tips_um[2] += 2.;
    let bad = req.estimate().unwrap();
    assert_eq!((bad.unverified, bad.passed), (1, 0));
    assert!(bad.frontier.is_empty());
}

#[test]
fn refuse_mixed_records_and_invalid_weights() {
    let invalid = |edit: fn(&mut PrecisionRequest)| {
        let mut req = request();
        edit(&mut req);
        assert!(req.estimate().is_err());
    };
    invalid(|r| r.specimens.swap(0, 1));
    invalid(|r| r.specimens[1] = r.specimens[0].clone());
    invalid(|r| r.specimens[0].source = ReadingSource::Manual);
    invalid(|r| r.specimens[0].observation.sensor_nm = 400);
    invalid(|r| r.specimens[0].spans[1].probe_pct = 50);
    invalid(|r| r.specimens[0].second_n = None);
    invalid(|r| r.weights[0] = 0.);
    invalid(|r| r.weights[2] = f64::INFINITY);
    invalid(|r| r.min_margin_gpa = f64::NAN);
    invalid(|r| r.start_sensor_nm = 1001);
}
