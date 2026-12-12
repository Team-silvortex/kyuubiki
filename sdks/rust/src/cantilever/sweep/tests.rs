use super::*;

const BANDS: Variation = Variation {
    youngs_pct: [3., 5.],
    density_pct: [1., 2.],
    load_pct: 10.,
};

fn bounded(delta: f64, variation: Variation) -> Grid {
    Grid::bounded(
        Search {
            plan: DEMO,
            adaptive: true,
            tolerance_mm: delta,
        },
        variation,
    )
    .unwrap()
}

#[test]
fn bounded_search_validates_all_extremes_before_contacting_agent() {
    let search = Search {
        plan: DEMO,
        adaptive: false,
        tolerance_mm: 0.,
    };
    for pct in [-0.01, 1e-20, 100., f64::NAN, f64::INFINITY] {
        assert!(
            search
                .validate_with(Variation {
                    youngs_pct: [0., pct],
                    ..BANDS
                })
                .is_err()
        );
        assert!(
            search
                .validate_with(Variation {
                    density_pct: [pct, 0.],
                    ..BANDS
                })
                .is_err()
        );
        assert!(
            search
                .validate_with(Variation {
                    load_pct: pct,
                    ..BANDS
                })
                .is_err()
        );
    }
    for plan in [
        Plan {
            loads_n: [0.001, 1., 3.],
            ..DEMO
        },
        Plan {
            youngs_gpa: [69., 960.],
            ..DEMO
        },
        Plan {
            density_kg_m3: [f64::MAX, 7800.],
            ..DEMO
        },
        Plan {
            loads_n: [1., 3., 9.],
            ..DEMO
        },
    ] {
        let test = Search { plan, ..search };
        test.validate().unwrap();
        assert!(test.validate_with(BANDS).is_err());
    }
}

#[test]
fn density_alone_reuses_mechanics_but_can_reverse_mass_order() {
    let search = Search {
        plan: Plan {
            youngs_gpa: [150., 200.],
            density_kg_m3: [920., 1000.],
            ..DEMO
        },
        tolerance_mm: 0.,
        adaptive: false,
    };
    let nominal = Grid::new(search).unwrap();
    let heavier = Grid::bounded(
        search,
        Variation {
            density_pct: [5., 0.],
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(nominal.studies, heavier.studies);
    let runs = samples(&nominal.studies);
    let ranked = |grid: &Grid| {
        grid.evaluate("local", &runs)
            .unwrap()
            .candidates
            .into_iter()
            .find(|r| r.lightest)
            .unwrap()
    };
    assert_eq!(ranked(&nominal).material, "A");
    assert_eq!(ranked(&heavier).material, "B");
}

#[test]
fn modulus_and_load_use_their_own_verified_cases() {
    for (variation, tip_ratio, stress_ratio) in [
        (
            Variation {
                youngs_pct: [0., 5.],
                ..Default::default()
            },
            1. / 0.95,
            1.,
        ),
        (
            Variation {
                load_pct: 10.,
                ..Default::default()
            },
            1.1,
            1.1,
        ),
    ] {
        let grid = bounded(0., variation);
        assert_eq!(grid.studies.len(), 10);
        let mut runs = samples(&grid.studies);
        let summary = grid.evaluate("local", &runs).unwrap();
        let b = &summary.candidates[1];
        let e = b.envelope.as_ref().unwrap();
        assert_ne!(b.run_id, e.lower_run_id);
        assert!((b.peak_tip_mm / e.nominal_tip_mm - tip_ratio).abs() < 1e-12);
        assert!((b.peak_stress_mpa / e.nominal_stress_mpa - stress_ratio).abs() < 1e-12);
        runs.swap(0, 1);
        assert!(grid.evaluate("local", &runs).is_err());
    }
}

#[test]
fn refine_the_joint_boundary_not_the_nominal_one() {
    let mut grid = bounded(0.025, BANDS);
    let coarse = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    let points = interior(&coarse).unwrap();
    assert_eq!((points[0], points[8]), (3525, 3725));
    for t in points {
        grid.add(t).unwrap();
    }
    assert_eq!(grid.studies.len(), 28);
    let summary = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    let winner = summary.candidates.iter().find(|c| c.lightest).unwrap();
    let e = winner.envelope.as_ref().unwrap();
    assert_eq!(
        (winner.material, winner.thickness_mm, e.lower_mm),
        ("B", 3.675, 3.65)
    );
    assert!((e.max_mass_g - 183.9825).abs() < 1e-9);
    assert!((winner.peak_tip_mm - 0.8929389231129529).abs() < 1e-10);
    assert!((winner.peak_stress_mpa - 14.862075436291985).abs() < 1e-10);
}

const DEMO: Plan = Plan {
    span_mm: 250.,
    width_mm: 25.,
    min_mm: 3.,
    max_mm: 4.,
    step_mm: 0.25,
    youngs_gpa: [69., 200.],
    density_kg_m3: [2700., 7800.],
    loads_n: [0.75, 1.5, 3.],
    max_tip_mm: 1.,
    max_stress_mpa: 15.,
};

fn cases() -> Vec<VerifiedRun> {
    samples(&DEMO.studies().unwrap())
}

fn samples(grid: &[Parameters]) -> Vec<VerifiedRun> {
    grid.iter().copied().enumerate().map(|(i, parameters)| {
        let run_id = format!("beam-{i}");
        let mut rows = Vec::new();
        for beam in parameters.beams() {
            for (j, force) in parameters.loads_n.into_iter().enumerate() {
                rows.push(json!({
                    "agent_id":"local","job_id":format!("{run_id}-{}-F{}",beam.label,j+1),
                    "downward_force_n":force,"check":{"passed":true,"tip_uy_m":beam.tip(force),
                    "mechanics":{"max_stress":{"passed":true,"unit":"Pa","value":beam.stress(force)}}}
                }));
            }
        }
        VerifiedRun { run_id, parameters, rows }
    }).collect()
}

#[test]
fn sensitivities_separate_materials_and_reproduce_the_combined_envelope() {
    let grid = bounded(0.025, BANDS);
    let summary = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    let effects = summary.sensitivities();
    assert_eq!(effects.len(), summary.candidates.len());
    let product = |a, b| a + b + a * b / 100.;
    for (i, s) in effects.iter().enumerate() {
        let row = &summary.candidates[i];
        assert_eq!(s.run_id, row.run_id);
        assert_eq!(s.thickness_mm, row.thickness_mm);
        assert_eq!(s.material, row.material);
        let p = BANDS.youngs_pct[i % 2];
        assert!((s.youngs.tip_pct - 100. * p / (100. - p)).abs() < 1e-10);
        assert_eq!(s.density.mass_pct, BANDS.density_pct[i % 2]);
        assert_eq!(s.load.tip_pct, 10.);
        assert_eq!(s.load.stress_pct, 10.);
        assert_eq!(
            s.youngs.stress_pct + s.youngs.mass_pct + s.load.mass_pct,
            0.
        );
        assert_eq!(s.density.tip_pct + s.density.stress_pct, 0.);
        let tip = product(
            product(s.thickness.tip_pct, s.youngs.tip_pct),
            s.load.tip_pct,
        );
        let stress = product(s.thickness.stress_pct, s.load.stress_pct);
        let mass = product(s.thickness.mass_pct, s.density.mass_pct);
        assert!((s.combined.tip_pct - tip).abs() < 1e-10);
        assert!((s.combined.stress_pct - stress).abs() < 1e-10);
        assert!((s.combined.mass_pct - mass).abs() < 1e-10);
        assert!(tip > s.thickness.tip_pct + s.youngs.tip_pct + s.load.tip_pct);
    }
}

#[test]
fn sensitivities_use_verified_peaks_and_do_not_change_saved_results() {
    let plain = bounded(0., Variation::default());
    let nominal = plain.evaluate("local", &samples(&plain.studies)).unwrap();
    assert!(nominal.sensitivities().is_empty());
    let grid = bounded(0.025, Variation::default());
    let mut summary = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    let baseline = serde_json::to_vec(&summary).unwrap();
    let before = summary.sensitivities();
    assert_eq!(baseline, serde_json::to_vec(&summary).unwrap());
    assert_eq!(before[0].youngs.tip_pct, 0.);
    assert_eq!(before[0].load.tip_pct, 0.);
    assert_eq!(before[0].density.mass_pct, 0.);
    summary.candidates[0].peak_tip_mm *= 1.000000001;
    let after = summary.sensitivities();
    assert_eq!(before[0].thickness.tip_pct, after[0].thickness.tip_pct);
    assert!(before[0].combined.tip_pct < after[0].combined.tip_pct);
}

#[test]
fn tolerance_reuses_lower_points_and_ranks_only_robust_designs() {
    let mut grid = Grid::new(Search {
        plan: DEMO,
        adaptive: true,
        tolerance_mm: 0.025,
    })
    .unwrap();
    assert_eq!(grid.studies.len(), 10);
    let coarse = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    let points = interior(&coarse).unwrap();
    assert_eq!(points.len(), 9);
    for t in points {
        grid.add(t).unwrap();
    }
    assert_eq!(grid.studies.len(), 18);
    let mut records = samples(&grid.studies);
    let summary = grid.evaluate("local", &records).unwrap();
    assert_eq!(summary.candidates.len(), 28);
    let best = summary.candidates.iter().find(|r| r.lightest).unwrap();
    assert_eq!((best.material, best.thickness_mm), ("B", 3.5));
    let thinner = summary.candidates.last().unwrap();
    assert_eq!(thinner.thickness_mm, 3.475);
    assert_eq!(best.envelope.as_ref().unwrap().lower_run_id, thinner.run_id);
    assert!(thinner.envelope.as_ref().unwrap().nominal_stress_mpa < 15.);
    assert!(thinner.over_stress && !thinner.over_tip && !thinner.lightest);
    assert_eq!(
        best.peak_stress_mpa,
        thinner.envelope.as_ref().unwrap().nominal_stress_mpa
    );
    records.swap(0, 1);
    assert!(grid.evaluate("local", &records).is_err());
    assert!(grid.evaluate("local", &records[1..]).is_err());
}

#[test]
fn tolerance_moves_the_refinement_boundary_and_can_eliminate_every_design() {
    let coarse = |tolerance_mm| {
        let grid = Grid::new(Search {
            plan: DEMO,
            adaptive: true,
            tolerance_mm,
        })
        .unwrap();
        grid.evaluate("local", &samples(&grid.studies)).unwrap()
    };
    assert_eq!(interior(&coarse(0.05)).unwrap()[0], 3525);
    let none = coarse(0.55);
    assert!(interior(&none).unwrap().is_empty());
    assert!(none.candidates.iter().all(|c| !c.lightest && c.over_stress));
}

#[test]
fn minimize_upper_mass_not_nominal_mass() {
    let plan = Plan {
        youngs_gpa: [150., 200.],
        density_kg_m3: [933.55, 1000.],
        ..DEMO
    };
    let grid = Grid::new(Search {
        plan,
        adaptive: false,
        tolerance_mm: 0.025,
    })
    .unwrap();
    let summary = grid.evaluate("local", &samples(&grid.studies)).unwrap();
    let a = &summary.candidates[6];
    let b = &summary.candidates[5];
    assert!(!b.over_tip && !b.over_stress && b.mass_g < a.mass_g);
    assert!(a.envelope.as_ref().unwrap().max_mass_g < b.envelope.as_ref().unwrap().max_mass_g);
    assert!(a.lightest && !b.lightest);
}

#[test]
fn check_tolerance_and_both_endpoints_before_dispatch() {
    for tolerance_mm in [f64::NAN, f64::INFINITY, -0.025, 0.0005, 2., 3., 4.] {
        assert!(
            Search {
                plan: DEMO,
                adaptive: true,
                tolerance_mm
            }
            .validate()
            .is_err()
        );
    }
    assert!(
        Search {
            plan: Plan {
                span_mm: 40.,
                ..DEMO
            },
            adaptive: false,
            tolerance_mm: 0.001
        }
        .validate()
        .is_err()
    );
    let grid = Grid::new(Search {
        plan: DEMO,
        adaptive: false,
        tolerance_mm: 0.25,
    })
    .unwrap();
    assert_eq!(grid.studies.len(), 6);
}

#[test]
fn refining_both_boundaries_can_change_the_winning_material() {
    let plan = Plan {
        youngs_gpa: [150., 200.],
        density_kg_m3: [7300., 7800.],
        ..DEMO
    };
    let mut grid = plan.studies().unwrap();
    let coarse = evaluate(plan, "local", &samples(&grid)).unwrap();
    let best = coarse.candidates.iter().find(|c| c.lightest).unwrap();
    assert_eq!((best.material, best.thickness_mm), ("B", 3.5));
    let points = interior(&coarse).unwrap();
    assert_eq!(points.len(), 18);
    assert_eq!(
        [points[0], points[8], points[9], points[17]],
        [3275, 3475, 3525, 3725]
    );
    grid.extend(points.iter().map(|&t| plan.at(t).unwrap()));
    let fine = evaluate_grid(plan, "local", &samples(&grid), &grid).unwrap();
    let best = fine.candidates.iter().find(|c| c.lightest).unwrap();
    assert_eq!((best.material, best.thickness_mm), ("A", 3.7));
    assert_eq!(fine.candidates.iter().filter(|c| c.lightest).count(), 1);
}

#[test]
fn only_unique_interior_microns_are_solved_and_never_extrapolated() {
    let points = |p: Plan| {
        let coarse = evaluate(p, "local", &samples(&p.studies().unwrap())).unwrap();
        interior(&coarse).unwrap()
    };
    // Both materials now cross the stress limit in the very same interval.
    let shared = Plan {
        max_tip_mm: 10.,
        ..DEMO
    };
    assert_eq!(points(shared), points(DEMO));
    assert_eq!(points(shared).len(), 9);
    assert!(
        points(Plan {
            max_stress_mpa: 25.,
            ..shared
        })
        .is_empty()
    );
    assert!(
        points(Plan {
            max_stress_mpa: 10.,
            ..shared
        })
        .is_empty()
    );
    let fine = Plan {
        min_mm: 3.464,
        max_mm: 3.465,
        step_mm: 0.001,
        ..shared
    };
    assert!(points(fine).is_empty());
    assert_eq!(
        points(Plan {
            max_mm: 3.467,
            step_mm: 0.003,
            ..fine
        }),
        [3465, 3466]
    );
    assert_eq!(
        points(Plan {
            max_mm: 3.477,
            step_mm: 0.013,
            ..fine
        }),
        [3465, 3466, 3467, 3469, 3470, 3471, 3473, 3474, 3475]
    );
}

#[test]
fn exact_inclusive_grid_or_nothing() {
    let plan = Plan {
        step_mm: 0.1,
        max_mm: 4.1,
        ..DEMO
    };
    let grid = plan.studies().unwrap();
    assert_eq!(grid.len(), 12);
    assert_eq!(grid[3].thickness_mm, [3.3; 2]);
    assert_eq!(grid.last().unwrap().thickness_mm, [4.1; 2]);
    for bad in [
        Plan {
            max_mm: 4.2,
            ..plan
        },
        Plan {
            step_mm: 0.3,
            ..DEMO
        },
        Plan {
            step_mm: 0.,
            ..DEMO
        },
        Plan {
            step_mm: 0.0005,
            ..DEMO
        },
        Plan { min_mm: 4., ..DEMO },
        Plan { min_mm: 1., ..DEMO },
        Plan {
            density_kg_m3: [0., 7800.],
            ..DEMO
        },
        Plan {
            youngs_gpa: [69.; 2],
            ..DEMO
        },
        Plan {
            max_tip_mm: f64::NAN,
            ..DEMO
        },
        Plan {
            max_stress_mpa: -1.,
            ..DEMO
        },
    ] {
        assert!(bad.studies().is_err(), "{bad:?}");
    }
}

#[test]
fn ranks_only_after_all_loads_and_handles_no_feasible_design() {
    let runs = cases();
    for (limit, expected) in [(15., vec![3.5]), (12., vec![4.]), (10., vec![])] {
        let plan = Plan {
            max_stress_mpa: limit,
            ..DEMO
        };
        let summary = evaluate(plan, "local", &runs).unwrap();
        let best: Vec<_> = summary
            .candidates
            .iter()
            .filter(|c| c.lightest)
            .map(|c| c.thickness_mm)
            .collect();
        assert_eq!(best, expected);
        assert!(summary.candidates[0].over_tip && summary.candidates[0].over_stress);
    }
}

#[test]
fn incomplete_reordered_and_mixed_studies_are_not_ranked() {
    let mut runs = cases();
    assert!(evaluate(DEMO, "local", &runs[..4]).is_err());
    assert!(evaluate(DEMO, "other", &runs).is_err());
    runs.swap(0, 1);
    assert!(evaluate(DEMO, "local", &runs).is_err());
    runs.swap(0, 1);
    runs[1].rows[0]["check"]["tip_uy_m"] = json!(0.);
    assert!(evaluate(DEMO, "local", &runs).is_err());
}
