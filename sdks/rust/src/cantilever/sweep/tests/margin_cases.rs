use super::*;
use infill_cases::{LIMITS, source};

pub(super) fn supplement() -> Summary {
    let plan = source().suggest_infill(LIMITS).unwrap().unwrap();
    let grid = plan.checked_grid().unwrap();
    let mut study = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    plan.apply(&mut study);
    study
}

#[test]
fn tightest_slack_and_first_widening_failure_can_differ() {
    let study = supplement();
    let before = serde_json::to_value(&study).unwrap();
    let report = study.design_margins();
    assert_eq!(report.limits.max_tip_mm, LIMITS.max_tip_mm);
    assert_eq!(report.limits.max_stress_mpa, LIMITS.max_stress_mpa);
    assert_eq!(report.limits.max_mass_g, LIMITS.max_mass_g);
    assert_eq!(report.rows.len(), 4);
    for (i, thickness, stress, mass, tightest, extra_pct) in [
        (1, 3.714, 0.0005063334, 0.078225, Constraint::Stress, 0.033),
        (3, 3.715, 0.0083911693, 0.0285, Constraint::Mass, 0.552),
    ] {
        let r = &report.rows[i];
        assert_eq!(r.run_id, study.candidates[i].run_id);
        assert_eq!(r.thickness_mm, thickness);
        assert!((r.stress_mpa.remaining - stress).abs() < 1e-9);
        let m = r.mass_g.as_ref().unwrap();
        assert!((m.remaining - mass).abs() < 1e-10);
        assert!((m.percent.unwrap() - 100. * mass / 186.).abs() < 1e-10);
        assert_eq!(r.tightest, [tightest]);
        assert_eq!(
            r.widening,
            Widening::Limited {
                extra_pct,
                limited_by: vec![Constraint::Stress]
            }
        );
        assert!(report.rows[i - 1].tip_mm.remaining < 0.);
        assert_eq!(report.rows[i - 1].widening, Widening::Over);
    }
    assert_eq!(serde_json::to_value(study).unwrap(), before);
}

#[test]
fn exact_mass_limit_uses_upper_mass_and_includes_equality() {
    let mut study = supplement();
    let upper = study.candidates[1].upper_mass_g();
    study.infill.as_mut().unwrap().input.max_mass_g = Some(upper);
    let rows = study.design_margins().rows;
    assert_eq!(
        rows[1].widening,
        Widening::Limited {
            extra_pct: 0.,
            limited_by: vec![Constraint::Mass]
        }
    );
    assert_eq!(rows[3].widening, Widening::Over);
}

#[test]
fn fixed_inputs_and_missing_mass_limit_are_not_infinite_reserve() {
    let study = evaluate(DEMO, "local", &cases()).unwrap();
    let rows = study.design_margins().rows;
    assert_eq!(rows[0].widening, Widening::Over);
    assert_eq!(rows[9].widening, Widening::Fixed);
    assert!(rows.iter().all(|r| r.mass_g.is_none()));
    let grid = bounded(
        0.,
        Variation {
            density_pct: [0., 5.],
            ..Default::default()
        },
    );
    let study = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    assert_eq!(study.design_margins().rows[9].widening, Widening::Fixed);
}

#[test]
fn distinguish_search_ceiling_tied_constraints_and_model_boundary() {
    let grid = bounded(
        0.,
        Variation {
            load_pct: 1.,
            ..Default::default()
        },
    );
    let mut study = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    assert_eq!(
        study.design_margins().rows[9].widening,
        Widening::AtLeast { extra_pct: 100. }
    );
    study.plan.max_tip_mm = study.candidates[9].peak_tip_mm;
    study.plan.max_stress_mpa = study.candidates[9].peak_stress_mpa;
    let rows = study.design_margins().rows;
    assert_eq!(rows[9].tightest, [Constraint::Tip, Constraint::Stress]);
    assert_eq!(
        rows[9].widening,
        Widening::Limited {
            extra_pct: 0.,
            limited_by: vec![Constraint::Tip, Constraint::Stress]
        }
    );
    let grid = Grid::bounded(
        Search {
            plan: Plan {
                youngs_gpa: [69., 900.],
                ..DEMO
            },
            tolerance_mm: 0.,
            adaptive: false,
        },
        Variation {
            youngs_pct: [0., 10.],
            ..Default::default()
        },
    )
    .unwrap();
    let study = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    assert_eq!(
        study.design_margins().rows[9].widening,
        Widening::Limited {
            extra_pct: 11.111,
            limited_by: vec![Constraint::Model]
        }
    );
}
