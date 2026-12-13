use super::*;

pub(super) fn source() -> Summary {
    let mut grid = bounded(0.025, BANDS);
    for point in 1..=9 {
        grid.add(3500 + point * 25).unwrap();
    }
    grid.evaluate("local", &samples(&grid.studies)).unwrap()
}

pub(super) const LIMITS: ParetoLimits = ParetoLimits {
    max_tip_mm: 0.88,
    max_stress_mpa: 14.55,
    max_mass_g: Some(186.),
};

#[test]
fn no_work_for_feasible_or_empty_windows_and_no_guessed_limit_relaxation() {
    let source = source();
    assert!(source.suggest_infill(source.limits()).unwrap().is_none());
    let mut limits = LIMITS;
    limits.max_stress_mpa = 14.5;
    assert!(source.suggest_infill(limits).unwrap().is_none());
    let plan = source.suggest_infill(LIMITS).unwrap().unwrap();
    assert_eq!(plan.points_um, [3714, 3715]);
    assert_eq!(plan.solves, 24);
    let mut input = plan.input;
    input.max_mass_g = Some(185.95);
    let single = input.preview().unwrap();
    assert_eq!(single.points_um, [3714]);
    assert_eq!(single.solves, 12);
    let pos = input.sampled_um.partition_point(|&t| t < 3714);
    input.sampled_um.insert(pos, 3714);
    let none = input.preview().unwrap();
    assert!(none.points_um.is_empty());
    assert_eq!(none.solves, 0);
    assert!(SweepJob::Infill(none).validate().is_err());
}

#[test]
fn reject_stale_changed_and_incomplete_proposals_before_dispatch() {
    let plan = source().suggest_infill(LIMITS).unwrap().unwrap();
    for i in 0..7 {
        let mut bad = plan.clone();
        match i {
            0 => bad.points_um[0] -= 1,
            1 => bad.solves += 6,
            2 => bad.input.plan.max_stress_mpa = 14.5,
            3 => bad.input.sampled_um[1] = 3000,
            4 => {
                bad.input.sampled_um.remove(0);
            }
            5 => bad.input.max_mass_g = Some(f64::NAN),
            _ => bad.input.tolerance_mm = 0.1,
        }
        assert!(SweepJob::Infill(bad).validate().is_err());
    }
}

#[test]
fn both_materials_share_new_thicknesses_and_over_mass_cannot_win() {
    let mut input = source().suggest_infill(LIMITS).unwrap().unwrap().input;
    input.plan.youngs_gpa = [199., 200.];
    input.plan.density_kg_m3 = [7800., 7800.];
    input.variation = Variation::default();
    input.tolerance_mm = 0.;
    input.plan.max_tip_mm = 1.;
    input.plan.max_stress_mpa = 180. / 3.61_f64.powi(2) + 0.0001;
    input.max_mass_g = Some(176.10);
    let plan = input.preview().unwrap();
    assert_eq!(plan.points_um, [3610, 3612]);
    assert_eq!(plan.solves, 12);
    input.plan.density_kg_m3[0] = 7900.;
    let actual = input.preview().unwrap();
    let grid = actual.checked_grid().unwrap();
    let mut summary = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    actual.apply(&mut summary);
    assert!(summary.candidates[0].over_mass);
    assert!(!summary.candidates[0].lightest);
    assert!(summary.candidates[1].lightest);
    assert_eq!(summary.limits().max_mass_g, Some(176.10));
    assert!(summary.suggest_infill(LIMITS).is_err());
}
