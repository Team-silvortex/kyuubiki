use super::*;

fn controlled(span: f64, modulus: f64, fixture: f64, offset: f64) -> RepeatRequest {
    let mut req = repeat_cases::trials();
    for m in &mut req.mounts {
        let s = &mut m.sample;
        let inertia = 25. * s.thickness_mm.powi(3) / 12.;
        let slope = span.powi(3) / (3. * modulus * inertia) + fixture;
        s.tips_um = s.loads_n.map(|f| slope * f + offset);
    }
    req
}

fn contains(interval: Option<[f64; 2]>, value: f64) {
    let [lo, hi] = interval.unwrap();
    assert!(lo <= value && value <= hi, "{value} not in [{lo}, {hi}]");
}

#[test]
fn nominal_is_not_an_alert_and_an_unfinished_pair_has_no_joint_verdict() {
    let mut req = controlled(250., 200., 0., 0.);
    let report = req.estimate().unwrap();
    for part in &report.specimens {
        assert_eq!(
            part.bias.as_ref().unwrap().next_check,
            NextCheck::NominalCompatible
        );
    }
    let shared = report.shared_bias.unwrap();
    contains(shared.modulus_gpa, 200.);
    contains(shared.span_delta_mm, 0.);
    contains(shared.fixture_um_per_n, 0.);
    contains(shared.zero_um, 0.);
    req.mounts.pop();
    let partial = req.estimate().unwrap();
    assert!(partial.specimens[0].bias.is_some());
    assert!(partial.specimens[1].bias.is_none());
    assert!(partial.shared_bias.is_none());
}

#[test]
fn constant_zero_can_explain_a_failed_origin_fit_but_does_not_rescue_it() {
    for offset in [-8., 8.] {
        let mut req = controlled(250., 200., 0., offset);
        for m in &mut req.mounts {
            let s = &mut m.sample;
            s.force_error_n = 0.0005;
            s.loads_n[0] += s.force_error_n;
            s.tips_um[0] -= 1.;
            s.loads_n[2] -= s.force_error_n;
            s.tips_um[2] += 1.;
        }
        let report = req.estimate().unwrap();
        let joint = report.shared_bias.unwrap();
        contains(joint.zero_um, offset);
        assert!(joint.zero_um.unwrap()[1] < offset + 1e-8);
        assert!(joint.modulus_gpa.is_none());
        for part in &report.specimens {
            assert_eq!(
                part.bias.as_ref().unwrap().next_check,
                NextCheck::UnloadAndZero
            );
            assert!(part.common_gpa.is_none());
            assert!(part.rows.iter().all(|row| row.cross.is_none()));
        }
    }
}

#[test]
fn one_slope_does_not_identify_the_cause_or_allow_negative_fixture_motion() {
    let report = controlled(250., 200., 5., 0.).estimate().unwrap();
    let shared = report.shared_bias.unwrap();
    contains(shared.fixture_um_per_n, 5.);
    assert!(shared.zero_um.is_none());
    assert!(shared.modulus_gpa.is_some() && shared.span_delta_mm.is_some());
    let shorter = controlled(248., 200., 0., 0.).estimate().unwrap();
    let range = shorter.shared_bias.unwrap();
    contains(range.span_delta_mm, -2.);
    contains(range.modulus_gpa, 200. * (250_f64 / 248.).powi(3));
    assert!(range.fixture_um_per_n.is_none());
    assert_eq!(
        shorter.specimens[0].bias.as_ref().unwrap().next_check,
        NextCheck::MeasureSpan
    );
}

#[test]
fn inconsistent_geometry_and_single_bad_reading_require_different_rechecks() {
    let mut req = controlled(250., 200., 0., 0.);
    req.mounts[0].sample.tips_um[2] += 8.;
    let report = req.estimate().unwrap();
    let bad = report.specimens[0].bias.as_ref().unwrap();
    assert_eq!(bad.next_check, NextCheck::CheckMounts);
    let r = bad.ranges.unwrap();
    assert!(r.zero_um.is_none() && r.span_delta_mm.is_none());
    req.mounts[1].sample.thickness_mm += 0.0021;
    let report = req.estimate().unwrap();
    let bad = report.specimens[0].bias.as_ref().unwrap();
    assert_eq!(bad.next_check, NextCheck::RemeasureThickness);
    assert!(bad.ranges.is_none() && report.shared_bias.is_none());
}

#[test]
fn a_zero_shift_must_use_one_thickness_even_when_individual_bounds_overlap() {
    let mut req = controlled(250., 200., 0., 0.);
    req.observation.sensor_nm = 0;
    for m in &mut req.mounts {
        m.sample.tips_um[1] += 0.05;
    }
    // All three independent reading envelopes contain z=0, but the
    // intermediate load is off the line defined by the other two.
    let report = req.estimate().unwrap();
    assert!(report.shared_bias.unwrap().zero_um.is_none());
    for part in &report.specimens {
        assert_eq!(
            part.bias.as_ref().unwrap().next_check,
            NextCheck::CheckMounts
        );
    }
}
