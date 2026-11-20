use super::{DenseLu, PreparedSpdSolver, SparseMatrix, add_at, sparse_to_dense, zero_matrix};
use crate::solver_control::{SolverControl, SolverStage, with_solver_observer};

fn previous_conversion(matrix: &SparseMatrix) -> Vec<Vec<f64>> {
    let size = matrix.size();
    let mut dense = vec![vec![0.0; size]; size];
    for (row_index, row) in matrix.rows.iter().enumerate() {
        for &(column, value) in row {
            dense[row_index][column] = value;
        }
    }
    dense
}

fn same_bits(actual: &[Vec<f64>], expected: &[Vec<f64>]) {
    assert_eq!(actual.len(), expected.len());
    for (actual, expected) in actual.iter().zip(expected) {
        assert_eq!(actual.len(), expected.len());
        for (actual, expected) in actual.iter().zip(expected) {
            assert_eq!(actual.to_bits(), expected.to_bits());
        }
    }
}

fn matrix(size: usize, dense: bool) -> SparseMatrix {
    let mut result = SparseMatrix::new(size);
    for row in 0..size {
        for column in 0..size {
            if row == column {
                add_at(&mut result, row, column, size as f64 + 4.0);
            } else if dense || row.abs_diff(column) <= 3 {
                add_at(&mut result, row, column, -0.25);
            }
        }
    }
    result
}

#[test]
fn direct_zero_rows_are_independent_positive_zero_and_keep_empty_shape() {
    for size in [0, 1, 2, 17, 129] {
        let mut actual = zero_matrix(size);
        same_bits(&actual, &vec![vec![0.0; size]; size]);
        for row in 0..size {
            actual[row][row] = -0.0;
            for (other_row, values) in actual.iter().enumerate() {
                for (column, value) in values.iter().enumerate() {
                    let expected: f64 = if other_row <= row && other_row == column {
                        -0.0
                    } else {
                        0.0
                    };
                    assert_eq!(value.to_bits(), expected.to_bits());
                }
            }
        }
    }
}

#[test]
fn direct_zero_conversion_preserves_stored_bits_and_does_not_mutate_sparse_input() {
    let mut input = SparseMatrix::new(17);
    for (index, value) in [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        f64::MAX,
        -f64::MAX,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::from_bits(0x7ff8_1234_5678_9abc),
    ]
    .into_iter()
    .enumerate()
    {
        // Retained explicit zeros/nonfinite values must be copied, not normalized away.
        input.rows[index].push((16 - index, value));
    }
    let expected = previous_conversion(&input);
    let original = input.rows.clone();
    for _ in 0..3 {
        let mut actual = sparse_to_dense(&input);
        same_bits(&actual, &expected);
        assert_eq!(
            DenseLu::factor(actual.clone()).err().as_deref(),
            Some("linear system matrix contains non-finite value")
        );
        actual[0].fill(42.0);
        for (actual, original) in input.rows.iter().zip(&original) {
            assert_eq!(actual.len(), original.len());
            for ((column, value), (expected_column, expected_value)) in actual.iter().zip(original)
            {
                assert_eq!(column, expected_column);
                assert_eq!(value.to_bits(), expected_value.to_bits());
            }
        }
    }
    assert!(sparse_to_dense(&SparseMatrix::new(0)).is_empty());
}

#[test]
fn direct_zero_conversion_keeps_direct_prepared_and_cancelled_solve_replay() {
    let input = matrix(65, false);
    let reference = DenseLu::factor(previous_conversion(&input)).unwrap();
    let direct = DenseLu::factor(sparse_to_dense(&input)).unwrap();
    let prepared = PreparedSpdSolver::factor(input.clone()).unwrap();
    for rhs in [vec![1.0; 65], vec![-1.0; 65], vec![0.0; 65]] {
        let expected = reference.solve(&rhs).unwrap();
        let actual = direct.solve(&rhs).unwrap();
        for (actual, expected) in actual.iter().zip(&expected) {
            assert_eq!(actual.to_bits(), expected.to_bits());
        }
        let direct_profile = super::solve_spd_system_profile(&input, &rhs).unwrap();
        assert_eq!(prepared.solve(&rhs).unwrap(), direct_profile.solution);
    }
    for stage in [SolverStage::DenseFactor, SolverStage::DenseSubstitution] {
        let control = SolverControl::default();
        let cancel = control.clone();
        let result = with_solver_observer(
            &control,
            move |point| {
                if point.stage == stage && point.completed_steps == 1 {
                    cancel.request_cancel();
                }
            },
            || {
                let factor = DenseLu::factor(sparse_to_dense(&input))?;
                factor.solve(&[1.0; 65])
            },
        );
        assert!(result.is_err());
        assert!(control.was_interrupted());
        same_bits(&sparse_to_dense(&input), &previous_conversion(&input));
        assert_eq!(
            DenseLu::factor(sparse_to_dense(&input))
                .unwrap()
                .solve(&[1.0; 65])
                .unwrap(),
            reference.solve(&[1.0; 65]).unwrap()
        );
    }
}

#[test]
#[ignore = "paired release-only allocation/conversion cost; run alone with --ignored --nocapture"]
fn paired_direct_zero_conversion_and_factorization_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for (size, dense) in [(128, false), (512, false), (968, false), (256, true)] {
        let input = matrix(size, dense);
        let expected = previous_conversion(&input);
        let reference = DenseLu::factor(expected.clone())
            .unwrap()
            .solve(&vec![1.0; size])
            .unwrap();
        for factor in [false, true] {
            let mut timings: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
            for pair in 0..12 {
                for offset in 0..2 {
                    let mode = (pair + offset) % 2;
                    let started = Instant::now();
                    let converted = if mode == 0 {
                        previous_conversion(black_box(&input))
                    } else {
                        sparse_to_dense(black_box(&input))
                    };
                    let ms = if factor {
                        let decomposed = DenseLu::factor(converted).unwrap();
                        let ms = started.elapsed().as_secs_f64() * 1000.0;
                        let actual = decomposed.solve(&vec![1.0; size]).unwrap();
                        for (actual, expected) in actual.iter().zip(&reference) {
                            assert_eq!(actual.to_bits(), expected.to_bits());
                        }
                        ms
                    } else {
                        let ms = started.elapsed().as_secs_f64() * 1000.0;
                        same_bits(&converted, &expected);
                        ms
                    };
                    if pair >= 3 {
                        timings[mode].push(ms);
                    }
                }
            }
            for samples in &mut timings {
                samples.sort_by(f64::total_cmp);
            }
            eprintln!(
                "dense_zero_allocation size={size} dense={dense} factor={factor} samples=9 cloned_ms={:.6} independent_ms={:.6}",
                timings[0][4], timings[1][4]
            );
        }
    }
}
