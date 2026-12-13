use super::*;
use JointFinding::*;

pub(super) fn request(e: f64, translation: f64, rotation: f64) -> JointRequest {
    let trial = calibration_cases::trial();
    let s = trial.sample;
    let inertia = 25. * s.thickness_mm.powi(3) / 12.;
    let spans = [150., 200., 250.].map(|span_mm: f64| {
        // Compute the bending contribution at the actual sensor coordinate.
        let at = |x: f64| {
            s.loads_n.map(|f| {
                f * (x * x * (3. * span_mm - x) / (6. * e * inertia)
                    + translation
                    + rotation * span_mm * x / 62500.)
            })
        };
        SpanReadings {
            span_mm,
            loads_n: s.loads_n,
            probe_pct: 50,
            probe_um: at(span_mm / 2.),
            tips_um: at(span_mm),
        }
    });
    JointRequest {
        observation: trial.observation,
        source: s.source,
        target_nm: s.target_nm,
        thickness_mm: s.thickness_mm,
        force_error_n: 0.,
        second_n: None,
        spans: spans.into(),
    }
}

#[test]
fn separate_pure_and_combined_effects_without_assuming_the_fixture_is_rigid() {
    for (e, t, r, expected) in [
        (200., 0., 0., NominalCompatible),
        (196., 0., 0., ModulusRequired),
        (200., 4., 0., FixtureRequired),
        (200., 0., 8., FixtureRequired),
        (196., 4., 8., BothRequired),
    ] {
        let mut q = request(e, t, r);
        q.observation.sensor_nm = 0;
        let report = q.estimate().unwrap();
        assert_eq!(report.finding, expected, "{report:?}");
        let fit = report.fit.unwrap();
        let [lo, hi] = fit.modulus_gpa.unwrap();
        assert!(lo <= e && hi >= e);
        for (band, truth) in [
            (fit.translation_um_per_n, t),
            (fit.rotation_tip_um_per_n, r),
        ] {
            assert!(band.iter().all(|v| (v - truth).abs() < 1e-8));
        }
        q.spans.reverse();
        q.spans.remove(1);
        assert_eq!(q.estimate().unwrap().finding, expected);
    }
}

#[test]
fn a_paired_reading_cannot_choose_two_different_forces() {
    let mut q = request(200., 0., 0.);
    q.observation.sensor_nm = 0;
    q.force_error_n = 0.01;
    let before = q.estimate().unwrap();
    let s = &mut q.spans[2];
    s.probe_um[2] *= 0.998;
    s.tips_um[2] *= 1.002;
    let (m, t) = (s.probe_um[2], s.tips_um[2]);
    let report = q.estimate().unwrap();
    let check = &report.checks[2];
    assert!(check.probe_um[0] <= m && m <= check.probe_um[1]);
    assert!(check.tip_um[0] <= t && t <= check.tip_um[1]);
    assert!(!check.consistent);
    assert_eq!(report.finding, HoldoutMismatch);
    assert_eq!(serde_json::json!(before.fit), serde_json::json!(report.fit));
}

#[test]
fn incompatible_or_invalid_readings_never_return_a_positive_finding() {
    let mut req = request(200., 4., 8.);
    req.spans[0].probe_um[0] += 5.;
    let report = req.estimate().unwrap();
    assert!(report.fit.is_none() && report.checks.is_empty());
    assert_eq!(report.finding, InconsistentFit);
    let valid = request(200., 0., 0.);
    for value in [0., 20., 200., f64::NAN, f64::INFINITY] {
        let mut q = valid.clone();
        q.spans[0].span_mm = value;
        assert!(q.estimate().is_err());
    }
    let mut q = valid.clone();
    q.spans[0].probe_um[1] = f64::NAN;
    assert!(q.estimate().is_err());
    let mut q = valid;
    q.spans.truncate(1);
    assert!(q.estimate().is_err());
}

#[test]
fn pilot_examples_distinguish_sensor_budget_from_a_fixture_only_explanation() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("examples/cantilever_lab");
    for (name, e) in [("3701", 196.), ("3728", 202.)] {
        let path = root.join(format!("synthetic-joint-{name}.json"));
        let obs = calibration_cases::trial().observation;
        let base = JointRequest::reopen(&path, obs).unwrap();
        assert_eq!(base.finding, FixtureRequired);
        let mut q = base.input;
        q.observation.sensor_nm = 100;
        assert!(JointRequest::reopen(&path, q.observation).is_err());
        let report = q.estimate().unwrap();
        assert_eq!(report.finding, BothRequired, "{report:?}");
        let fit = report.fit.unwrap();
        for ([lo, hi], known) in [
            (fit.modulus_gpa.unwrap(), e),
            (fit.translation_um_per_n, 4.),
            (fit.rotation_tip_um_per_n, 8.),
        ] {
            assert!(lo <= known && known <= hi);
        }
    }
}
