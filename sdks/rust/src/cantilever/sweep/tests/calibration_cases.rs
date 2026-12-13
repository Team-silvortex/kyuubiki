use super::*;

pub(super) fn trial() -> CalibrationRequest {
    let search = margin_cases::supplement()
        .optimize_manufacturing(Capability::from_um(1., 10., 1.).unwrap())
        .unwrap()
        .input;
    CalibrationRequest {
        observation: search.observation(Material::B, 1.).unwrap(),
        sample: TipReadings {
            source: ReadingSource::Simulation,
            target_nm: 3_701_000,
            thickness_mm: 3.704,
            force_error_n: 0.0001,
            loads_n: [0.75, 1.5, 3.],
            tips_um: [187.5, 375., 750.],
        },
    }
}

#[test]
fn holdout_never_changes_the_fit_or_the_reference_material() {
    let mut trial = trial();
    let original = trial.estimate().unwrap();
    let fit = original.fit.unwrap();
    assert!(fit.consistent);
    assert_eq!(fit.predicted_um, 750.);
    assert_eq!(original.original_gpa, 200.);
    let expected = 4. * 250_f64.powi(3) / (25. * 3.704_f64.powi(3) * 250.);
    assert!((fit.effective_gpa - expected).abs() < 1e-10);
    assert!((original.original_um[2] - 750. * expected / 200.).abs() < 1e-10);
    for (reading, pass) in [
        (fit.holdout_um[0], true),
        (fit.holdout_um[1], true),
        (fit.holdout_um[0] - 0.001, false),
        (fit.holdout_um[1] + 0.001, false),
    ] {
        trial.sample.tips_um[2] = reading;
        let updated = trial.estimate().unwrap();
        let other = updated.fit.unwrap();
        assert_eq!(other.consistent, pass);
        assert_eq!(fit.effective_gpa, other.effective_gpa);
        assert_eq!(fit.holdout_um, other.holdout_um);
        assert_eq!(original.original_um, updated.original_um);
    }
}

#[test]
fn one_thickness_cannot_explain_two_incompatible_slopes() {
    let mut trial = trial();
    trial.observation.sensor_nm = 0;
    trial.sample.force_error_n = 0.;
    let exact = trial.estimate().unwrap().fit.unwrap();
    assert_eq!(exact.holdout_um, [750.; 2]);
    assert!(exact.bounds_gpa[0] < exact.effective_gpa && exact.bounds_gpa[1] > exact.effective_gpa);
    trial.sample.tips_um[0] += 0.01;
    assert!(trial.estimate().unwrap().fit.is_none());
    trial.observation.sensor_nm = 10;
    let bounded = trial.estimate().unwrap().fit.unwrap();
    assert!(bounded.consistent);
    assert!(
        bounded.bounds_gpa[0] <= exact.effective_gpa
            && bounded.bounds_gpa[1] >= exact.effective_gpa
    );
}

#[test]
fn mismatch_units_or_unresolved_signals_are_not_fitted() {
    let base = trial();
    for mutate in [
        (|s: &mut TipReadings| s.target_nm = 3_702_000) as fn(&mut TipReadings),
        |s| s.target_nm = 3_728_000,
        |s| s.thickness_mm = 3.712001,
        |s| s.thickness_mm = f64::NAN,
        |s| s.force_error_n = -1.,
        |s| s.force_error_n = f64::NAN,
        |s| s.loads_n.swap(0, 1),
        |s| s.loads_n[0] = 0.9,
        |s| s.tips_um[1] = 0.375,
        |s| s.tips_um[2] = f64::INFINITY,
        |s| s.tips_um[2] = -750.,
        |s| s.tips_um[2] = 13000.,
    ] {
        let mut trial = base;
        mutate(&mut trial.sample);
        assert!(trial.estimate().is_err(), "{:?}", trial.sample);
    }
    let mut edge = base;
    edge.sample.thickness_mm = 3.712;
    assert!(edge.estimate().is_ok());
    edge.observation.search.capability.process_nm = 20_000;
    assert!(edge.estimate().is_err());
}
