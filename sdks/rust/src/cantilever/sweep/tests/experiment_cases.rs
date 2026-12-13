use super::*;

fn job() -> ExperimentRequest {
    ExperimentRequest {
        observation: calibration_cases::trial().observation,
        force_error_n: 0.0001,
    }
}

#[test]
fn design_uses_only_preregistered_limits_and_keeps_load_three() {
    let request = job();
    let plan = request.estimate().unwrap();
    assert_eq!((plan.examined, plan.admissible), (20580, 16800));
    let old = plan.baseline.unwrap();
    let new = plan.recommended.unwrap();
    assert_eq!(new.spans_mm, [100., 225., 250.]);
    assert_eq!(new.probe_pct, [40, 20, 40]);
    assert_eq!(new.loads_n, [0.75, 2.4, 3.]);
    assert!(new.error_um_per_n < old.error_um_per_n / 2.);
    assert!(new.worst_dropout_um_per_n < old.worst_dropout_um_per_n / 2.);
    assert!(new.worst_dropout_um_per_n >= new.error_um_per_n);
    let mut other = request;
    other.observation.sensor_nm = 50_000;
    let none = other.estimate().unwrap();
    assert_eq!(none.admissible, 0);
    assert!(none.recommended.is_none() && none.baseline.is_none());
    other = request;
    other.force_error_n = 0.05;
    assert!(other.estimate().unwrap().recommended.unwrap().loads_n[1] < 2.4);
    for error in [-0.01, f64::NAN] {
        other.force_error_n = error;
        assert!(other.estimate().is_err());
    }
}

#[test]
fn optimized_and_original_records_are_reassessed_with_the_same_sensor_budget() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("examples/cantilever_lab");
    let observation = job().observation;
    for (target, known) in [("3701", 196.), ("3728", 202.)] {
        let read = |kind| {
            JointRequest::reopen(
                &root.join(format!("synthetic-{kind}-{target}.json")),
                observation,
            )
            .unwrap()
        };
        let old = read("joint");
        let new = read("plan");
        assert!(old.input.spans.iter().all(|s| s.probe_pct == 50));
        assert_eq!(new.finding, JointFinding::FixtureRequired);
        let width = |r: &JointReport| {
            let [lo, hi] = r.fit.as_ref().unwrap().modulus_gpa.unwrap();
            assert!(lo <= known && known <= hi);
            hi - lo
        };
        assert!(width(&new) < 0.6 * width(&old));
        for sensor in [1000, 750, 500, 400, 300, 250, 200, 100] {
            let evaluate = |r: &JointReport| {
                let mut sample = r.input.clone();
                sample.observation.sensor_nm = sensor;
                let result = sample.estimate().unwrap();
                assert!(result.checks.iter().all(|c| c.consistent));
                let _ = width(&result);
                result.finding
            };
            let expected = |limit| {
                if sensor <= limit {
                    JointFinding::BothRequired
                } else {
                    JointFinding::FixtureRequired
                }
            };
            assert_eq!(
                evaluate(&old),
                expected(if target == "3701" { 400 } else { 100 })
            );
            assert_eq!(
                evaluate(&new),
                expected(if target == "3701" { 750 } else { 400 })
            );
        }
        let mut wrong = new.input;
        wrong.second_n = None;
        assert!(wrong.estimate().is_err());
        wrong.second_n = Some(2.95);
        assert!(wrong.estimate().is_err());
        wrong.second_n = Some(2.4);
        wrong.spans[0].probe_pct = 0;
        assert!(wrong.estimate().is_err());
    }
}
