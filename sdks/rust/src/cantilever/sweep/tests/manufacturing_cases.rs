use super::*;

#[test]
fn compare_only_verified_candidates_without_changing_the_ranking() {
    let s = margin_cases::supplement();
    let before = serde_json::json!(s);
    let screen = s
        .manufacturing(Capability::from_um(1., 25., 1.).unwrap())
        .unwrap();
    assert!(screen.covered);
    assert_eq!(screen.rows.len(), 2);
    assert_eq!(screen.rows[0].part_nm, [3_689_000, 3_739_000]);
    assert_eq!(screen.rows[1].reading_nm, [3_689_000, 3_741_000]);
    assert_eq!(screen.pairs[0].material, Material::B);
    assert_eq!(screen.pairs[0].part_gap_nm, -49_000);
    assert_eq!(screen.pairs[0].reading_gap_nm, -51_000);
    assert_eq!(serde_json::json!(s), before);
}

#[test]
fn step_is_not_tolerance_and_measurement_is_not_added_to_physical_size() {
    let s = margin_cases::supplement();
    let screen = |step, process, error| {
        s.manufacturing(Capability::from_um(step, process, error).unwrap())
            .unwrap()
    };
    let coarse = screen(5., 25., 1.);
    assert!(!coarse.rows[0].on_grid && coarse.rows[1].on_grid);
    assert!(coarse.pairs.is_empty());
    let outside = screen(1., 25.001, 0.);
    assert!(!outside.covered && outside.pairs.is_empty());
    for (error, gap) in [(0.251, -2), (0.25, 0), (0.249, 2)] {
        let r = screen(0.5, 0.25, error);
        assert_eq!(r.pairs[0].part_gap_nm, 500);
        assert_eq!(r.pairs[0].reading_gap_nm, gap);
    }
    let nominal = evaluate(DEMO, "local", &cases()).unwrap();
    let report = nominal
        .manufacturing(Capability::from_um(1., 0.001, 0.).unwrap())
        .unwrap();
    assert!(!report.covered);
}

#[test]
fn unsorted_refinements_compare_neighbours_of_one_material_after_filtering() {
    let a = |t| Target {
        material: Material::A,
        thickness_um: t,
    };
    let b = |t| Target {
        material: Material::B,
        thickness_um: t,
    };
    let input = ManufacturingRequest {
        verified_um: 25,
        targets: vec![b(3800), a(3500), a(3501), b(3500), a(3505), b(3770)],
        capability: Capability::from_um(5., 1., 0.).unwrap(),
    };
    let report = input.screen().unwrap();
    let pairs: Vec<_> = report
        .pairs
        .iter()
        .map(|p| (p.material, p.lower_um, p.upper_um))
        .collect();
    assert_eq!(
        pairs,
        [
            (Material::A, 3500, 3505),
            (Material::B, 3770, 3800),
            (Material::B, 3500, 3770)
        ]
    );
}

#[test]
fn reject_invalid_grids_duplicates_and_sub_nanometre_rounding() {
    for value in [f64::INFINITY, f64::NAN, -1., 0.0001, 100001.] {
        assert!(Capability::from_um(1., value, 0.).is_err());
    }
    assert!(Capability::from_um(0., 1., 0.).is_err());
    let s = margin_cases::supplement();
    let input = s
        .manufacturing(Capability::from_um(1., 25., 1.).unwrap())
        .unwrap()
        .input;
    for i in 0..6 {
        let mut bad = input.clone();
        match i {
            0 => bad.targets.push(bad.targets[0]),
            1 => bad.targets[0].thickness_um = u32::MAX,
            2 => bad.capability.step_nm = 0,
            3 => bad.capability.error_nm = u32::MAX,
            4 => bad.capability.process_nm = 3_714_000,
            _ => bad.verified_um = u32::MAX,
        }
        assert!(bad.screen().is_err());
    }
}
