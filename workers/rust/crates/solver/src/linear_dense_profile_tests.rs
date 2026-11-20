use super::*;
use crate::solver_control::{SolverControl, with_solver_observer};

fn system() -> SparseMatrix {
    let mut matrix = SparseMatrix::new(3);
    for (row, values) in [[4.0, -1.0, 0.0], [-1.0, 4.0, -1.0], [0.0, -1.0, 4.0]]
        .into_iter()
        .enumerate()
    {
        for (column, value) in values.into_iter().enumerate() {
            add_at(&mut matrix, row, column, value);
        }
    }
    matrix
}

#[test]
fn dense_profile_exposes_disjoint_phases_without_changing_solution_bits() {
    let matrix = system();
    let rhs = [1.0, -2.0, 3.0];
    let factor = DenseLu::factor(sparse_to_dense(&matrix)).unwrap();
    let solution = factor.solve(&rhs).unwrap();
    let solution = refine_dense_solution(&matrix, &rhs, solution, &factor).unwrap();
    let expected = validate_spd_solution(
        &matrix,
        &rhs,
        SpdSolveProfile {
            solution,
            iterations: 0,
            matrix_non_zero_count: matrix.non_zero_count(),
            residual_norm: 0.0,
            stages: Vec::new(),
        },
    )
    .unwrap();
    let actual = solve_spd_system_profile(&matrix, &rhs).unwrap();
    assert_eq!(actual.iterations, expected.iterations);
    assert_eq!(actual.matrix_non_zero_count, expected.matrix_non_zero_count);
    assert_eq!(
        actual.residual_norm.to_bits(),
        expected.residual_norm.to_bits()
    );
    for (actual, expected) in actual.solution.iter().zip(expected.solution) {
        assert_eq!(actual.to_bits(), expected.to_bits());
    }
    assert_eq!(
        actual
            .stages
            .iter()
            .map(|stage| stage.label)
            .collect::<Vec<_>>(),
        [
            "solve_spd_dense_convert",
            "solve_spd_dense_factor",
            "solve_spd_dense_substitution",
            "solve_spd_dense_refinement",
            "solve_spd_dense_validation",
            "solve_spd_dense_release",
        ]
    );
    assert!(
        actual
            .stages
            .iter()
            .all(|stage| stage.elapsed_ms.is_finite() && stage.elapsed_ms >= 0.0)
    );
}

#[test]
fn dense_profile_does_not_emit_success_after_cancellation_and_replays_cleanly() {
    let matrix = system();
    let rhs = [1.0, -2.0, 3.0];
    let expected = solve_spd_system_profile(&matrix, &rhs).unwrap();
    for stage in [
        SolverStage::DenseFactor,
        SolverStage::DenseSubstitution,
        SolverStage::ResidualValidate,
        SolverStage::SparseResidual,
    ] {
        let control = SolverControl::default();
        let cancel = control.clone();
        let result = with_solver_observer(
            &control,
            move |point| {
                if point.stage == stage {
                    cancel.request_cancel();
                }
            },
            || solve_spd_system_profile(&matrix, &rhs),
        );
        assert!(result.is_err(), "stage {stage:?}");
        assert!(control.was_interrupted(), "stage {stage:?}");
        let replay = solve_spd_system_profile(&matrix, &rhs).unwrap();
        assert_eq!(replay.solution, expected.solution);
        assert_eq!(replay.stages.len(), 6);
    }
}

#[test]
fn dense_profile_keeps_invalid_input_rejection_and_empty_system_semantics() {
    let matrix = system();
    assert!(solve_spd_system_profile(&matrix, &[1.0]).is_err());
    assert!(solve_spd_system_profile(&matrix, &[1.0, f64::NAN, 3.0]).is_err());
    assert!(solve_spd_system_profile(&SparseMatrix::new(3), &[1.0; 3]).is_err());
    let empty = solve_spd_system_profile(&SparseMatrix::new(0), &[]).unwrap();
    assert!(empty.solution.is_empty());
    assert!(empty.stages.is_empty());
}
