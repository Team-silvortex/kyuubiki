//! Independent references for the structural-extended workloads. Keep the
//! field checks outside timed runs and drop each result before the next solve.
use crate::generators_structural::{
    generate_beam_1d_case, generate_modal_frame_2d_chain_case, generate_modal_frame_3d_chain_case,
    generate_nonlinear_spring_1d_case, generate_thermal_beam_1d_case,
};
use kyuubiki_engine::{EngineSolveRequest, solve};
use kyuubiki_protocol::AnalysisResult;
use std::f64::consts::PI;

fn error(maximum: &mut f64, actual: f64, expected: f64) {
    assert!(actual.is_finite() && expected.is_finite());
    *maximum = maximum.max((actual - expected).abs());
}

fn beam(n: usize) {
    let AnalysisResult::Beam1d(result) =
        solve(EngineSolveRequest::Beam1d(generate_beam_1d_case(n))).unwrap()
    else {
        panic!("beam variant")
    };
    let (l, f, q, ei) = (4.0_f64, -1000.0, -80.0, 210e9 * 8e-6);
    assert_eq!((result.nodes.len(), result.elements.len()), (n + 1, n));
    let (mut dy, mut dr, mut dm, mut dv) = (0.0, 0.0, 0.0, 0.0);
    for (i, node) in result.nodes.iter().enumerate() {
        let x = i as f64 * l / n as f64;
        let y =
            x * x * (f * (3.0 * l - x) / 6.0 + q * (6.0 * l * l - 4.0 * l * x + x * x) / 24.0) / ei;
        let r = x * (f * (2.0 * l - x) / 2.0 + q * (3.0 * l * l - 3.0 * l * x + x * x) / 6.0) / ei;
        error(&mut dy, node.uy, y);
        error(&mut dr, node.rz, r);
    }
    for (i, e) in result.elements.iter().enumerate() {
        for (j, shear, moment) in [
            (i, -e.shear_force_i, -e.moment_i),
            (i + 1, e.shear_force_j, e.moment_j),
        ] {
            let arm = l - j as f64 * l / n as f64;
            error(&mut dv, shear, f + q * arm);
            error(&mut dm, moment, (f + 0.5 * q * arm) * arm);
        }
    }
    let energy =
        (f * f * l.powi(3) / 3.0 + f * q * l.powi(4) / 4.0 + q * q * l.powi(5) / 20.0) / (2.0 * ei);
    let du = (result.total_strain_energy - energy).abs();
    println!(
        "beam n={n} max errors: uy_m={dy:e} rz_rad={dr:e} V_N={dv:e} M_Nm={dm:e} energy_J={du:e}"
    );
    assert!(dy < 1e-12 && dr < 1e-12 && dv < 1e-8 && dm < 1e-8 && du < 1e-10);
}

fn thermal(n: usize) {
    let AnalysisResult::ThermalBeam1d(result) = solve(EngineSolveRequest::ThermalBeam1d(
        generate_thermal_beam_1d_case(n),
    ))
    .unwrap() else {
        panic!("thermal beam variant")
    };
    assert_eq!((result.nodes.len(), result.elements.len()), (n + 1, n));
    let (mut dy, mut dr) = (0.0, 0.0);
    for (i, node) in result.nodes.iter().enumerate() {
        let x = i as f64 * 4.0 / n as f64;
        let angle = 12e-6 * 35.0 / 0.3 * x;
        error(&mut dy, node.uy, 0.5 * x * angle);
        error(&mut dr, node.rz, angle);
    }
    for e in &result.elements {
        assert_eq!(
            [e.shear_force_i, e.moment_i, e.shear_force_j, e.moment_j],
            [0.0; 4]
        );
        assert_eq!([e.max_bending_stress, e.strain_energy], [0.0; 2]);
    }
    println!(
        "thermal n={n} max errors: uy_m={dy:e} rz_rad={dr:e} energy_J={}",
        result.total_strain_energy
    );
    assert!(dy < 1e-12 && dr < 1e-12);
    assert_eq!([result.total_strain_energy, result.max_stress], [0.0; 2]);
}

fn springs(n: usize) {
    let AnalysisResult::NonlinearSpring1d(result) = solve(EngineSolveRequest::NonlinearSpring1d(
        generate_nonlinear_spring_1d_case(n),
    ))
    .unwrap() else {
        panic!("spring variant")
    };
    assert_eq!((result.nodes.len(), result.elements.len()), (n + 1, n));
    assert!(result.converged && result.achieved_load_factor == Some(1.0));
    assert_eq!(result.steps.len(), 4);
    assert!(
        result
            .steps
            .iter()
            .all(|s| s.converged && s.residual_norm <= 1e-8)
    );
    // Solve a single constitutive equation by bisection, independent of the Newton path.
    let (mut lo, mut hi) = (0.0_f64, 350.0 / 25_000.0);
    for _ in 0..64 {
        let d = 0.5 * (lo + hi);
        if 25_000.0 * d + 1_200.0 * d.powi(3) < 350.0 {
            lo = d;
        } else {
            hi = d;
        }
    }
    let (mut du, mut df, mut residual) = (0.0, 0.0, 0.0);
    for (i, e) in result.elements.iter().enumerate() {
        let next = result.elements.get(i + 1).map_or(350.0, |next| next.force);
        error(&mut residual, e.force, next);
        error(&mut df, e.force, 350.0);
        error(
            &mut df,
            e.force,
            25_000.0 * e.extension + 1_200.0 * e.extension.powi(3),
        );
        error(&mut du, result.nodes[i + 1].ux, (i + 1) as f64 * hi);
    }
    println!("spring n={n} max errors: ux_m={du:e} F_N={df:e} free_residual_N={residual:e}");
    assert!(du < 1e-8 && df < 1e-8 && residual <= 1e-8);
    assert_eq!(residual, result.residual_norm);
}

fn mode(n: usize, dim: usize) {
    let length = 1414.0;
    let request = match dim {
        2 => EngineSolveRequest::ModalFrame2d(generate_modal_frame_2d_chain_case(n, length)),
        3 => EngineSolveRequest::ModalFrame3d(generate_modal_frame_3d_chain_case(n, length)),
        _ => unreachable!(),
    };
    let (hz, shape) = match solve(request).unwrap() {
        AnalysisResult::ModalFrame2d(mut result) if dim == 2 => {
            assert_eq!(result.free_dofs.len(), n);
            let mode = result.modes.pop().unwrap();
            (mode.natural_frequency_hz, mode.shape)
        }
        AnalysisResult::ModalFrame3d(mut result) if dim == 3 => {
            assert_eq!(result.free_dofs.len(), n);
            let mode = result.modes.pop().unwrap();
            (mode.natural_frequency_hz, mode.shape)
        }
        _ => panic!("modal variant"),
    };
    let stride = if dim == 2 { 3 } else { 6 };
    assert_eq!(shape.len(), stride * (n + 1));
    let dx = length / n as f64;
    let reference = (210e9_f64 / 7850.0).sqrt() * (PI / (4 * n) as f64).sin() / (PI * dx);
    let relative = (hz / reference - 1.0).abs();
    let mut worst = 0.0;
    let tip = shape[n * stride];
    for (i, row) in shape.chunks_exact(stride).enumerate() {
        assert!(row[1..].iter().all(|&v| v == 0.0));
        error(
            &mut worst,
            row[0] / tip,
            (PI * i as f64 / (2 * n) as f64).sin(),
        );
    }
    println!(
        "modal {dim}D n={n} Hz={hz:e} frequency_relative={relative:e} max_shape_abs={worst:e}"
    );
    assert!(relative < 1e-6 && worst < 1e-6);
}

fn check(n: usize) {
    beam(n);
    thermal(n);
    springs(n);
    mode(n, 2);
    mode(n, 3);
}

#[test]
fn structural_chain_fields_match_independent_references() {
    check(1024);
}

#[test]
#[ignore = "million-element fields: run explicitly, serially on a large-memory host"]
fn million_structural_chain_fields_match_independent_references() {
    check(1_000_000);
}
