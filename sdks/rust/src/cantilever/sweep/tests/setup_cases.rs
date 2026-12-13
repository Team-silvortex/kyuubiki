use super::*;
use JointFinding::*;

const SETUP: SetupBudget = SetupBudget {
    probe_mm: 0.1,
    span_mm: 0.1,
    remount_pct: 5.,
};

pub(super) fn sample(target: &str, nm: u32) -> JointRequest {
    let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!(
        "examples/cantilever_lab/synthetic-plan-{target}.json"
    ));
    let mut input = JointRequest::reopen(&file, calibration_cases::trial().observation)
        .unwrap()
        .input;
    input.observation.sensor_nm = nm;
    input
}

#[test]
fn positioning_and_remounting_are_distinct_from_sensor_precision() {
    for (target, truth) in [("3701", 196.), ("3728", 202.)] {
        let input = sample(target, 400);
        let report = input.assess_setup(SETUP).unwrap();
        let thin = target == "3701";
        assert_eq!(report.baseline.finding, BothRequired);
        assert_eq!(report.combined.finding, FixtureRequired);
        let band = report.combined.modulus_gpa.unwrap();
        assert!(band[0] <= 200. && 200. <= band[1]);
        for case in [report.probe, report.span, report.remount] {
            let [lo, hi] = case.modulus_gpa.unwrap();
            assert!(lo <= truth && truth <= hi);
            assert!(band[0] <= lo && hi <= band[1]);
            assert_eq!(
                case.finding,
                if thin { BothRequired } else { FixtureRequired }
            );
        }
        let fine = sample(target, 100).assess_setup(SETUP).unwrap();
        assert_eq!(
            fine.combined.finding,
            if thin { BothRequired } else { FixtureRequired }
        );
        let precise = sample(target, 250)
            .assess_setup(SetupBudget {
                probe_mm: 0.02,
                span_mm: 0.02,
                remount_pct: 1.,
            })
            .unwrap();
        assert_eq!(precise.combined.finding, BothRequired);
        let [lo, hi] = precise.combined.modulus_gpa.unwrap();
        assert!(lo <= truth && truth <= hi);
        let exact = input.assess_setup(SetupBudget::default()).unwrap();
        for case in [exact.probe, exact.span, exact.remount, exact.combined] {
            assert_eq!(case.modulus_gpa, report.baseline.modulus_gpa);
            assert_eq!(case.finding, report.baseline.finding);
        }
    }
}

#[test]
fn nominal_modulus_actually_reproduces_the_thick_specimen_including_load_three() {
    // A constructive alternative, independent of the outer-bound calculation.
    // One thickness for all spans, one fixed mounting per span, no force error.
    let q = sample("3728", 100);
    let t = 3.72305;
    assert!((q.thickness_mm - t).abs() <= 0.001);
    let inertia = 25. * t.powi(3) / 12.;
    let setups: [[f64; 4]; 3] = [
        [100.095, 39.905, 4.156047, 5.602908],
        [225.07125, 45.095, 4.279249, 5.147054],
        [249.90975, 100.095, 4.493062, 5.205996],
    ];
    for (s, [l, x, translation, rotation]) in q.spans.iter().zip(setups) {
        assert!((l - s.span_mm).abs() <= SETUP.span_mm);
        assert!((x - s.span_mm * f64::from(s.probe_pct) / 100.).abs() <= SETUP.probe_mm);
        assert!((translation / 4.29 - 1.).abs() <= SETUP.remount_pct / 100.);
        assert!((rotation / 5.396517 - 1.).abs() <= SETUP.remount_pct / 100.);
        for (pos, values) in [(x, s.probe_um), (l, s.tips_um)] {
            let beam = pos * pos * (3. * l - pos) / (6. * 200. * inertia);
            let fixture = translation + rotation * pos * l / 62500.;
            for (f, u) in s.loads_n.into_iter().zip(values) {
                assert!((f * (beam + fixture) - u).abs() < 0.093);
            }
        }
    }
}

#[test]
fn true_modulus_stays_in_bounds_with_actual_offsets_and_changing_mounts() {
    let mut q = joint_cases::request(196., 4., 8.);
    q.observation.sensor_nm = 0;
    let inertia = 25. * q.thickness_mm.powi(3) / 12.;
    for (i, s) in q.spans.iter_mut().enumerate() {
        let sign = if i == 1 { -1. } else { 1. };
        let l = s.span_mm + sign * 0.099;
        s.probe_pct = [20, 70, 40][i];
        let probe = s.span_mm * f64::from(s.probe_pct) / 100. - sign * 0.099;
        let at = |x: f64| {
            s.loads_n.map(|f| {
                f * (x * x * (3. * l - x) / (6. * 196. * inertia)
                    + 4. * (1. + sign * 0.049)
                    + 8. * (1. - sign * 0.049) * x * l / 62500.)
            })
        };
        s.probe_um = at(probe);
        s.tips_um = at(l);
    }
    let r = q.assess_setup(SETUP).unwrap();
    assert_eq!(r.baseline.finding, InconsistentFit);
    let [lo, hi] = r.combined.modulus_gpa.unwrap();
    assert!(lo <= 196. && hi >= 196.);
    assert_ne!(r.combined.finding, HoldoutMismatch);
    // Even though a small change could be explained by another placement,
    // the third load cannot silently choose a new setup on this same mount.
    q.spans[1].probe_um[2] += 0.01;
    let bad = q.assess_setup(SETUP).unwrap();
    assert_eq!(bad.combined.finding, HoldoutMismatch);
    assert_eq!(bad.combined.modulus_gpa, r.combined.modulus_gpa);
}

#[test]
fn extra_uncertainty_never_manufactures_a_stiffness_or_mounting_error() {
    let mut q = joint_cases::request(200., 0., 0.);
    q.observation.sensor_nm = 0;
    let r = q.assess_setup(SETUP).unwrap();
    for case in [r.baseline, r.probe, r.span, r.remount, r.combined] {
        assert_eq!(case.finding, NominalCompatible);
        let [lo, hi] = case.modulus_gpa.unwrap();
        assert!(lo <= 200. && 200. <= hi);
    }
    // The force meter interval cannot be used twice to explain conflicting
    // probe and tip changes under the same load and placement.
    q.force_error_n = 0.01;
    q.spans[2].probe_um[2] *= 0.998;
    q.spans[2].tips_um[2] *= 1.002;
    assert_eq!(
        q.assess_setup(SETUP).unwrap().combined.finding,
        HoldoutMismatch
    );
}

#[test]
fn setup_errors_must_keep_the_gauges_on_the_beam() {
    let q = sample("3701", 400);
    for b in [
        SetupBudget {
            probe_mm: -1.,
            ..SETUP
        },
        SetupBudget {
            span_mm: f64::NAN,
            ..SETUP
        },
        SetupBudget {
            span_mm: 60.,
            ..SETUP
        },
        SetupBudget {
            probe_mm: 40.,
            ..SETUP
        },
        SetupBudget {
            remount_pct: 100.,
            ..SETUP
        },
        SetupBudget {
            remount_pct: f64::INFINITY,
            ..SETUP
        },
    ] {
        assert!(q.assess_setup(b).is_err());
    }
}
