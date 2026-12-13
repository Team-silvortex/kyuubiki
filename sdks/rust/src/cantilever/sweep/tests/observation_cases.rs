use super::*;

fn request() -> ObservationRequest {
    margin_cases::supplement()
        .optimize_manufacturing(Capability::from_um(1., 10., 1.).unwrap())
        .unwrap()
        .input
        .observation(Material::B, 1.)
        .unwrap()
}

#[test]
fn thickness_separation_does_not_certify_tip_separation() {
    let r = request();
    assert_eq!((r.load_pct, r.youngs_pct), (10., 5.));
    let saved = r.estimate().unwrap();
    assert_eq!(saved.pair_nm, Some([3_701_000, 3_728_000]));
    assert_eq!(saved.readings.len(), 3);
    for row in saved.readings {
        assert!(row.nominal_gap_um > 2. && row.min_gap_nm < 0);
        assert_eq!(row.sensor_limit_nm, None);
        assert!(row.lightest_nm.is_none() && row.lightest_gap_nm.is_none());
    }
    let mut tight = ObservationRequest {
        load_pct: 0.05,
        youngs_pct: 0.05,
        ..r
    };
    let report = tight.estimate().unwrap();
    assert!(report.readings[..2].iter().all(|r| r.lightest_nm.is_none()));
    let high = &report.readings[2];
    assert_eq!(high.reading_gap_nm, 672);
    assert_eq!(high.lightest_nm, Some([3_701_000, 3_727_000]));
    assert_eq!(high.sensor_limit_nm, Some(1335));
    tight.sensor_nm = 1335;
    assert_eq!(
        tight.estimate().unwrap().readings[2].lightest_nm,
        saved.pair_nm
    );
    tight.sensor_nm += 1;
    let contact = &tight.estimate().unwrap().readings[2];
    assert_eq!(contact.reading_gap_nm, 0);
    assert!(contact.lightest_nm.is_none());
    assert_eq!(report.input.search.variation, r.search.variation);
}

#[test]
fn compare_binary_search_to_all_pairs_on_the_verified_grid() {
    let mut r = request();
    for (f, e) in [(0., 0.), (0.02, 0.06), (0.1, 0.1), (10., 5.)] {
        r.load_pct = f;
        r.youngs_pct = e;
        for sensor in [0, 100, 300, 750, 1000, 1500] {
            r.sensor_nm = sensor;
            for row in r.estimate().unwrap().readings {
                // Independent mm, GPa, N formula (nm), brute force all 378 pairs.
                let u = |t: u32, sign: f64| {
                    4000. * 250_f64.powi(3) * row.force_n * (1. + sign * f / 100.)
                        / (200. * (1. - sign * e / 100.) * 25. * (f64::from(t) / 1000.).powi(3))
                };
                let gap = |a, b| {
                    u(a + 10, -1.).floor() as i64
                        - u(b - 10, 1.).ceil() as i64
                        - 2 * i64::from(sensor)
                };
                let expected = (3701..3728)
                    .flat_map(|a| (a + 1..=3728).map(move |b| (a, b)))
                    .filter(|&(a, b)| b - a > 22 && gap(a, b) > 0)
                    .min_by_key(|&(a, b)| a + b);
                assert_eq!(row.lightest_nm, expected.map(|(a, b)| [1000 * a, 1000 * b]));
                assert_eq!(row.lightest_gap_nm, expected.map(|(a, b)| gap(a, b)));
                assert_eq!(row.reading_gap_nm, gap(3701, 3728));
            }
        }
    }
}

#[test]
fn reject_invalid_bounds_and_do_not_invent_a_second_part() {
    let r = request();
    for v in [f64::NAN, f64::INFINITY, -0.001, 10.001] {
        assert!(ObservationRequest { load_pct: v, ..r }.estimate().is_err());
        assert!(
            ObservationRequest { youngs_pct: v, ..r }
                .estimate()
                .is_err()
        );
    }
    assert!(
        ObservationRequest {
            youngs_pct: 5.001,
            ..r
        }
        .estimate()
        .is_err()
    );
    assert!(r.search.observation(Material::B, 0.0001).is_err());
    let mut coarse = r;
    coarse.search.capability.process_nm = 20_000;
    assert!(
        ObservationRequest {
            material: Material::A,
            ..r
        }
        .estimate()
        .is_err()
    );
    for input in [coarse, r.search.observation(Material::A, 1.).unwrap()] {
        let report = input.estimate().unwrap();
        assert!(report.pair_nm.is_none() && report.readings.is_empty());
    }
    let mut fine = r;
    fine.search.capability.step_nm = 1;
    fine.load_pct = 0.;
    fine.youngs_pct = 0.;
    fine.sensor_nm = 0;
    let report = fine.estimate().unwrap();
    let [a, b] = report.readings[0].lightest_nm.unwrap();
    assert_eq!(b - a, 22_001);
}
