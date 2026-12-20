use super::{
    boundaries,
    challenge::Challenge,
    coupled::{Grade, Proposal, Section},
    coupled_model::{APPROVED, program, refinement},
    shard,
};
use serde_json::json;
use std::collections::BTreeSet;

fn example() -> Proposal {
    Proposal {
        designs: vec![
            Section {
                grade: Grade::A,
                root_um: 17500,
                tip_um: 6750,
                h_um: 5000,
            },
            Section {
                grade: Grade::B,
                root_um: 20000,
                tip_um: 18250,
                h_um: 4750,
            },
        ],
    }
}

#[test]
fn bounded_designs_do_not_allow_other_fields_or_duplicate_points() {
    let mut p = example();
    assert!(p.check().is_ok());
    let mut raw = json!(p);
    raw["designs"][0]["operator"] = json!("extra");
    assert!(serde_json::from_value::<Proposal>(raw).is_err());
    assert!(program(&p, 12).is_err());
    p.designs.push(p.designs[0]);
    assert!(p.check().is_err());
    p.designs.pop();
    for (r, t, h) in [
        (5000, 6000, 4500),
        (25000, 6000, 5000),
        (13001, 6000, 4750),
        (15000, 15250, 4500),
        (15000, 6250, 5500),
    ] {
        p.designs[0] = Section {
            grade: Grade::A,
            root_um: r,
            tip_um: t,
            h_um: h,
        };
        assert!(p.check().is_err());
    }
}

#[test]
fn actual_strides_cover_each_grid_point_once_in_the_same_order() {
    let grid = shard::sections();
    assert_eq!(grid.len(), 27010);
    assert_eq!(grid.iter().collect::<BTreeSet<_>>().len(), grid.len());
    let mut lengths = [0, 0];
    for i in 1..=64 {
        let part = shard::partition(i, 64).unwrap();
        lengths[usize::from(i % 5 == 0)] += part.len();
        assert!(part.iter().eq(grid.iter().skip(i - 1).step_by(64)));
    }
    assert_eq!(lengths, [21946, 5064]);
    for (i, n) in [(0, 64), (9, 8), (1, 7), (32, 4097)] {
        assert!(shard::partition(i, n).is_err());
    }
    let cases = boundaries::cases();
    assert_eq!(cases.len(), 168);
    assert_eq!(cases.iter().filter(|(_, load)| *load == 2).count(), 34);
}

#[test]
fn mesh_refinement_keeps_the_unloaded_model_but_drops_thermal_and_mechanical_claims() {
    let p = example();
    let study = program(&p, 16).unwrap().compile(APPROVED, 1170).unwrap();
    let modal = refinement(&p, 16).unwrap().compile(APPROVED, 34).unwrap();
    assert_eq!(study.preview().solves, 1170);
    assert_eq!(study.preview().samples.len(), 65);
    assert_eq!(modal.preview().samples.len(), 17);
    assert_eq!(modal.program().constraints.len(), 1);
    assert_eq!(modal.program().constraints[0].id, "frequency");
    assert_eq!(
        json!(study.program().stages[2]),
        json!(modal.program().stages[0])
    );
    for i in 1..=64 {
        for (k, x) in &modal.preview().samples[1 + (i - 1) / 4] {
            assert_eq!(study.preview().samples[i][k], *x);
        }
    }
    assert!(program(&p, 16).unwrap().compile(APPROVED, 1169).is_err());
}

#[test]
fn independent_challenges_and_compound_follow_up_bind_different_physics() {
    let challenge = Challenge {
        force_extra_bp: 50,
        flux_extra_bp: 600,
    };
    let independent = challenge
        .apply(program(&example(), 16).unwrap(), false)
        .unwrap()
        .compile(APPROVED, 780)
        .unwrap();
    let combined = challenge
        .apply(program(&example(), 16).unwrap(), true)
        .unwrap()
        .compile(APPROVED, 390)
        .unwrap();
    assert_ne!(
        independent.preview().program_sha256,
        combined.preview().program_sha256
    );
    let mut observed = vec![];
    for (plan, case) in [(&independent, 1), (&independent, 2), (&combined, 1)] {
        let mut q = 0.;
        let mut force = 0.;
        let result=plan.probe_with(1,case,0,|op,m|{
            Ok(match op {
                "solve.heat_bar_1d"=>{
                    q=m["nodes"][1]["heat_load"].as_f64().unwrap();
                    json!({"input":m,"max_temperature":0.77,"max_heat_flux":q})
                }
                "solve.thermal_beam_1d"=>{
                    force=m["nodes"][2]["load_y"].as_f64().unwrap();
                    assert_eq!(m["elements"][1]["temperature_gradient_y"],0.77);
                    json!({"input":m,"max_displacement":0.0008,"max_moment":0.6,"max_stress":12e6,
                        "total_strain_energy":0.001,"max_temperature_gradient":0.77})
                }
                "solve.modal_frame_2d"=>json!({"input":m,"min_frequency_hz":101.,"total_mass":0.03}),
                _=>unreachable!(),
            })
        }).unwrap();
        assert!(result.evaluation.passed);
        observed.push((force, q));
    }
    for ((f, q), (f0, q0)) in
        observed
            .into_iter()
            .zip([(3.015, 30000.), (3., 31800.), (3.015, 31800.)])
    {
        assert!((f - f0).abs() < 1e-12 && (q - q0).abs() < 1e-9);
    }
    assert!(
        Challenge {
            force_extra_bp: 51,
            ..challenge
        }
        .check()
        .is_err()
    );
    assert!(
        Challenge {
            flux_extra_bp: 0,
            ..challenge
        }
        .check()
        .is_err()
    );
}
