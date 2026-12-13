use super::*;

pub(super) fn trials() -> RepeatRequest {
    let base = calibration_cases::trial();
    let mut mounts = vec![];
    for (target_nm, thickness_mm) in [(3_701_000, 3.704_f64), (3_728_000, 3.724)] {
        for id in 1..=3 {
            let e = 198. + (f64::from(id) - 2.) * 0.2;
            let scale = 4. * 250_f64.powi(3) / (25. * e * thickness_mm.powi(3));
            let sample = TipReadings {
                target_nm,
                thickness_mm,
                tips_um: base.sample.loads_n.map(|n| n * scale),
                ..base.sample
            };
            mounts.push(Mount { id, sample });
        }
    }
    RepeatRequest {
        observation: base.observation,
        mounts,
    }
}

#[test]
fn pilot_archive_is_repeatable_but_not_transferable_between_specimens() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("examples/cantilever_lab/synthetic-mounts.json");
    let mut obs = calibration_cases::trial().observation;
    let report = RepeatRequest::reopen(&path, obs).unwrap();
    for (part, mean, cv) in [
        (&report.specimens[0], 196.001, 0.096),
        (&report.specimens[1], 201.988, 0.095),
    ] {
        let stats = part.dispersion.as_ref().unwrap();
        assert_eq!(stats.count, 3);
        assert!((stats.mean_gpa - mean).abs() < 0.0005);
        assert!((stats.cv_pct.unwrap() - cv).abs() < 0.0005);
        assert!(part.common_gpa.is_some());
        for row in &part.rows {
            assert_eq!(row.holdout_ok, Some(true));
            assert!(!row.review);
            assert!(!row.cross.as_ref().unwrap().consistent);
        }
    }
    obs.sensor_nm += 1;
    assert!(RepeatRequest::reopen(&path, obs).is_err());
}

#[test]
fn both_directions_use_only_the_other_specimen_and_preserve_all_fits() {
    let mut request = trials();
    let report = request.estimate().unwrap();
    for specimen in &report.specimens {
        let s = specimen.dispersion.as_ref().unwrap();
        assert_eq!(s.count, 3);
        assert!((s.mean_gpa - 198.).abs() < 1e-10);
        assert!((s.sample_sd_gpa.unwrap() - 0.2).abs() < 1e-10);
        assert!((s.cv_pct.unwrap() - 20. / 198.).abs() < 1e-10);
        let [lo, hi] = specimen.common_gpa.unwrap();
        assert!(lo < 198. && 198. < hi);
        assert!(
            specimen
                .rows
                .iter()
                .all(|r| !r.review && r.cross.as_ref().unwrap().consistent)
        );
    }
    request.mounts[0].sample.tips_um[2] += 8.;
    let changed = request.estimate().unwrap();
    let thin = &changed.specimens[0];
    assert!(thin.common_gpa.is_none());
    assert_eq!(
        thin.rows.iter().map(|r| r.review).collect::<Vec<_>>(),
        [true, false, false]
    );
    assert_eq!(thin.rows[0].holdout_ok, Some(false));
    assert_eq!(thin.dispersion.as_ref().unwrap().count, 3);
    let cross = thin.rows[0].cross.as_ref().unwrap();
    assert!(!cross.consistent);
    assert_eq!(
        cross.predicted_um,
        report.specimens[0].rows[0]
            .cross
            .as_ref()
            .unwrap()
            .predicted_um
    );
    assert!(changed.specimens[1].rows.iter().all(|r| r.cross.is_none()));
}

#[test]
fn common_fit_cannot_use_holdout_or_swap_thickness_between_mounts() {
    let mut request = trials();
    let before = request.estimate().unwrap().specimens[0].common_gpa;
    request.mounts[1].sample.tips_um[2] += 0.1;
    assert_eq!(request.estimate().unwrap().specimens[0].common_gpa, before);
    request.mounts[1].sample.thickness_mm += 0.002;
    assert!(
        request.estimate().unwrap().specimens[0]
            .common_gpa
            .is_some()
    );
    request.mounts[1].sample.thickness_mm += 0.000001;
    let result = request.estimate().unwrap();
    assert!(result.specimens[0].common_gpa.is_none());
    assert!(result.specimens[0].rows[1].review);
    assert!(
        result.specimens[0]
            .rows
            .iter()
            .all(|r| r.holdout_ok == Some(true))
    );
}

#[test]
fn unresolved_runs_and_small_samples_are_explicit() {
    let mut req = trials();
    req.mounts.truncate(3);
    req.mounts[1].sample.tips_um[0] += 10.;
    let result = req.estimate().unwrap();
    let thin = &result.specimens[0];
    assert!(thin.common_gpa.is_none());
    assert_eq!(thin.rows.len(), 3);
    assert!(thin.rows[1].holdout_ok.is_none() && thin.rows[1].review);
    assert_eq!(thin.dispersion.as_ref().unwrap().count, 2);
    assert!(result.specimens[1].dispersion.is_none());
    req.mounts.truncate(1);
    let one = req.estimate().unwrap();
    let stats = one.specimens[0].dispersion.as_ref().unwrap();
    assert!(stats.sample_sd_gpa.is_none() && stats.cv_pct.is_none());
    assert!(one.specimens[0].common_gpa.is_none());
    req.mounts.push(Mount {
        id: 2,
        ..req.mounts[0]
    });
    assert!(req.estimate().unwrap().specimens[0].common_gpa.is_none());
}

#[test]
fn reject_mixed_sources_invalid_ids_and_excess_trials() {
    let mut req = trials();
    req.mounts[0].sample.source = ReadingSource::Manual;
    assert!(req.estimate().is_err());
    req.mounts[0].sample.source = ReadingSource::Simulation;
    req.mounts[0].id = 2;
    assert!(req.estimate().is_err());
    req.mounts[0].id = 0;
    assert!(req.estimate().is_err());
    req.mounts[0].id = 1;
    req.mounts[0].sample.target_nm = 3_700_000;
    assert!(req.estimate().is_err());
    let first = req.mounts[1];
    req.mounts = (1..=13).map(|id| Mount { id, ..first }).collect();
    assert!(req.estimate().is_err());
    req.mounts.clear();
    assert!(req.estimate().is_err());
}
