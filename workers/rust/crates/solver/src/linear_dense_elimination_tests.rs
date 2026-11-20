use super::{DenseLu, RowEquilibration};
use crate::solver_control::{SolverControl, SolverStage, checkpoint, with_solver_observer};

#[path = "linear_dense_tail_span_tests.rs"]
mod span_tests;

fn reference_tail(row: &mut [f64], pivot: &[f64], factor: f64) -> Result<(), String> {
    for (value, pivot_value) in row.iter_mut().zip(pivot) {
        *value = (-factor).mul_add(*pivot_value, *value);
        if !value.is_finite() {
            return Err("linear system elimination diverged".into());
        }
    }
    Ok(())
}

fn same_bits(actual: &[f64], expected: &[f64]) {
    assert_eq!(actual.len(), expected.len());
    for (index, (actual, expected)) in actual.iter().zip(expected).enumerate() {
        assert_eq!(actual.to_bits(), expected.to_bits(), "element {index}");
    }
}

fn eliminate_tail(row: &mut [f64], pivot: &[f64], factor: f64) -> Result<(), String> {
    let mut negative_zero = row
        .iter()
        .any(|value| value.to_bits() == (-0.0_f64).to_bits());
    let result = eliminate_cached_tail(row, pivot, factor, &mut negative_zero);
    if result.is_ok() {
        assert_eq!(
            negative_zero,
            row.iter().any(|v| v.to_bits() == (-0.0_f64).to_bits())
        );
    }
    result
}

fn eliminate_cached_tail(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    negative_zero: &mut bool,
) -> Result<(), String> {
    super::eliminate_tail(
        row,
        pivot,
        factor,
        negative_zero,
        super::active_tail_len(pivot),
    )
}

#[test]
fn zero_elimination_preserves_fma_signed_zero_and_extreme_finite_bits() {
    let values = [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        -f64::MIN_POSITIVE,
        1.0,
        -1.0,
        f64::MAX,
        -f64::MAX,
    ];
    for factor in [0.0, -0.0] {
        for value in values {
            let mut actual = vec![value; values.len()];
            let mut expected = actual.clone();
            reference_tail(&mut expected, &values, factor).unwrap();
            eliminate_tail(&mut actual, &values, factor).unwrap();
            same_bits(&actual, &expected);
        }
    }
    let mut negative_zero = [-0.0];
    eliminate_tail(&mut negative_zero, &[1.0], -0.0).unwrap();
    assert_eq!(negative_zero[0].to_bits(), 0.0_f64.to_bits());
}

#[test]
fn elimination_matches_reference_including_subnormal_and_overflow_updates() {
    let mut seed = 0xa3b1_97cd_21e4_6f08_u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let bits = if seed & (0x7ff_u64 << 52) == 0x7ff_u64 << 52 {
            seed ^ (1 << 52)
        } else {
            seed
        };
        f64::from_bits(bits)
    };
    for size in [0, 1, 7, 8, 17, 65, 1024] {
        let row: Vec<_> = (0..size).map(|_| next()).collect();
        let pivot: Vec<_> = (0..size).map(|_| next()).collect();
        for factor in [0.0, -0.0, 0.5, -0.5, 2.0, f64::from_bits(1), f64::MAX] {
            let mut actual = row.clone();
            let mut expected = row.clone();
            assert_eq!(
                eliminate_tail(&mut actual, &pivot, factor),
                reference_tail(&mut expected, &pivot, factor),
            );
            same_bits(&actual, &expected);
        }
    }
    let mut overflow = [f64::MAX];
    assert!(eliminate_tail(&mut overflow, &[f64::MAX], -1.0).is_err());
    // A tiny nonzero multiplier is not the zero fast path.
    let mut subnormal = [0.0];
    eliminate_tail(&mut subnormal, &[1.0], f64::from_bits(1)).unwrap();
    assert_eq!(subnormal[0].to_bits(), (-f64::from_bits(1)).to_bits());
}

fn matrix(size: usize, dense: bool) -> Vec<Vec<f64>> {
    (0..size)
        .map(|row| {
            (0..size)
                .map(|column| {
                    if row == column {
                        size as f64 + 4.0
                    } else if dense || row.abs_diff(column) <= 3 {
                        ((row * 17 + column * 13) % 9) as f64 * 0.125 - 0.5
                    } else if (row + column) % 2 == 0 {
                        0.0
                    } else {
                        -0.0
                    }
                })
                .collect()
        })
        .collect()
}

// Frozen pre-optimization factor loop, kept test-only for full-factor bit parity.
pub(super) fn reference_factor(matrix: Vec<Vec<f64>>) -> Result<DenseLu, String> {
    factor_with_tail(matrix, reference_tail)
}

fn factor_with_tail(
    mut matrix: Vec<Vec<f64>>,
    tail: impl Fn(&mut [f64], &[f64], f64) -> Result<(), String>,
) -> Result<DenseLu, String> {
    checkpoint(SolverStage::DenseFactor, 0)?;
    let size = matrix.len();
    if matrix.iter().any(|row| row.len() != size) {
        return Err("dense factor matrix must be square".into());
    }
    if matrix.iter().flatten().any(|value| !value.is_finite()) {
        return Err("linear system matrix contains non-finite value".into());
    }
    let mut scales: Vec<_> = matrix
        .iter()
        .map(|row| row.iter().map(|v| v.abs()).fold(0.0, f64::max))
        .collect();
    if scales.contains(&0.0) {
        return Err("system is singular".into());
    }
    let equilibration = RowEquilibration::prepare(&mut matrix, &mut scales)?;
    let floor = 32.0 * f64::EPSILON * size.max(1) as f64;
    let mut permutation: Vec<_> = (0..size).collect();
    for pivot in 0..size {
        let max_row = (pivot..size)
            .max_by(|&left, &right| {
                (matrix[left][pivot].abs() / scales[left])
                    .total_cmp(&(matrix[right][pivot].abs() / scales[right]))
            })
            .unwrap();
        matrix.swap(pivot, max_row);
        scales.swap(pivot, max_row);
        permutation.swap(pivot, max_row);
        let pivot_value = matrix[pivot][pivot];
        if pivot_value.abs() / scales[pivot] <= floor {
            return Err("system is singular".into());
        }
        let (leading, trailing) = matrix.split_at_mut(pivot + 1);
        for row in trailing {
            let factor = row[pivot] / pivot_value;
            if !factor.is_finite() {
                return Err("linear system elimination diverged".into());
            }
            row[pivot] = factor;
            tail(&mut row[pivot + 1..], &leading[pivot][pivot + 1..], factor)?;
        }
        checkpoint(SolverStage::DenseFactor, pivot + 1)?;
    }
    Ok(DenseLu {
        factors: matrix,
        permutation,
        equilibration,
    })
}

#[test]
fn negative_zero_state_tracks_underflow_creation_and_zero_update_removal() {
    let mut row = [0.0, 2.0];
    let mut negative_zero = false;
    eliminate_cached_tail(
        &mut row,
        &[f64::from_bits(1), 0.0],
        0.25,
        &mut negative_zero,
    )
    .unwrap();
    assert_eq!(row[0].to_bits(), (-0.0_f64).to_bits());
    assert!(negative_zero);
    let mut expected = row;
    reference_tail(&mut expected, &[-1.0, 1.0], 0.0).unwrap();
    eliminate_cached_tail(&mut row, &[-1.0, 1.0], 0.0, &mut negative_zero).unwrap();
    same_bits(&row, &expected);
    assert_eq!(row[0].to_bits(), 0.0_f64.to_bits());
    assert!(!negative_zero);
    eliminate_cached_tail(&mut row, &[f64::MAX, -f64::MAX], -0.0, &mut negative_zero).unwrap();
    same_bits(&row, &expected);
}

#[test]
fn negative_zero_state_excludes_consumed_prefix_without_skipping_live_tail() {
    let mut row = [-0.0, 0.0, 3.0];
    let mut negative_zero = true;
    eliminate_cached_tail(&mut row[1..], &[1.0, -1.0], 0.0, &mut negative_zero).unwrap();
    assert!(!negative_zero);
    assert_eq!(row[0].to_bits(), (-0.0_f64).to_bits());
    eliminate_cached_tail(&mut row[1..], &[1.0, -1.0], -0.0, &mut negative_zero).unwrap();
    same_bits(&row, &[-0.0, 0.0, 3.0]);
    let mut empty = true;
    eliminate_cached_tail(&mut [], &[], 0.0, &mut empty).unwrap();
    assert!(!empty);
}

#[test]
fn negative_zero_row_state_follows_pivots_and_newly_underflowed_entries() {
    for input in [
        vec![
            vec![0.0, 1.0, -0.0],
            vec![2.0, 0.0, -1.0],
            vec![0.0, 0.0, 3.0],
        ],
        vec![
            vec![1.0, 0.0, 0.0, f64::from_bits(1)],
            vec![0.0, 1.0, 0.0, -1.0],
            vec![0.25, 0.0, 1.0, 0.0],
            vec![0.0, 0.0, 0.0, 1.0],
        ],
    ] {
        for rotate in 0..input.len() {
            let mut input = input.clone();
            input.rotate_left(rotate);
            let expected = reference_factor(input.clone()).unwrap();
            let actual = DenseLu::factor(input).unwrap();
            assert_eq!(actual.permutation, expected.permutation);
            for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
                same_bits(actual, expected);
            }
        }
    }
}

// Previous zero-multiplier optimization: still scans the entire row on every zero.
fn scan_zero_tail(row: &mut [f64], pivot: &[f64], factor: f64) -> Result<(), String> {
    if factor == 0.0 {
        for (index, value) in row.iter_mut().enumerate() {
            if value.to_bits() == (-0.0_f64).to_bits() {
                *value = (-factor).mul_add(pivot[index], *value);
            }
        }
        Ok(())
    } else {
        reference_tail(row, pivot, factor)
    }
}

#[test]
#[ignore = "paired release-only row-state cost; run alone with --ignored --nocapture"]
fn paired_cached_negative_zero_row_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for (size, dense, positive_zeros) in
        [(512, false, false), (512, false, true), (256, true, true)]
    {
        let mut input = matrix(size, dense);
        if positive_zeros {
            for value in input.iter_mut().flatten() {
                if *value == 0.0 {
                    *value = 0.0;
                }
            }
        }
        let expected = factor_with_tail(input.clone(), scan_zero_tail).unwrap();
        let mut timings: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
        for pair in 0..12 {
            for offset in 0..2 {
                let mode = (pair + offset) % 2;
                let owned = input.clone();
                let started = Instant::now();
                let actual = if mode == 0 {
                    factor_with_tail(black_box(owned), scan_zero_tail)
                } else {
                    DenseLu::factor(black_box(owned))
                }
                .unwrap();
                let ms = started.elapsed().as_secs_f64() * 1000.0;
                assert_eq!(actual.permutation, expected.permutation);
                for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
                    same_bits(actual, expected);
                }
                if pair >= 3 {
                    timings[mode].push(ms);
                }
            }
        }
        for samples in &mut timings {
            samples.sort_by(f64::total_cmp);
        }
        eprintln!(
            "dense_zero_state size={size} dense={dense} positive_zeros={positive_zeros} samples=9 scan_ms={:.6} cached_ms={:.6}",
            timings[0][4], timings[1][4]
        );
    }
}

#[test]
fn sparse_dense_scaled_and_permuted_factors_and_repeated_solves_are_bit_identical() {
    for size in [1, 17, 65] {
        for dense in [false, true] {
            for exponent in [-1000, -500, 0, 500, 990] {
                let mut input = matrix(size, dense);
                let scale = 2.0_f64.powi(exponent);
                for row in &mut input {
                    for value in row {
                        *value *= scale;
                    }
                }
                input.reverse();
                let expected = reference_factor(input.clone()).unwrap();
                let actual = DenseLu::factor(input).unwrap();
                assert_eq!(actual.permutation, expected.permutation);
                for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
                    same_bits(actual, expected);
                }
                for sign in [1.0, -1.0, 0.0, 1.0] {
                    let rhs: Vec<_> = (0..size).map(|i| (i + 1) as f64 * scale * sign).collect();
                    same_bits(&actual.solve(&rhs).unwrap(), &expected.solve(&rhs).unwrap());
                }
            }
        }
    }
}

#[test]
fn dense_fast_path_retains_invalid_matrix_rejections() {
    for input in [
        vec![vec![]],
        vec![vec![0.0]],
        vec![vec![1.0, 1.0], vec![1.0, 1.0]],
        vec![vec![1.0, f64::NAN], vec![0.0, 1.0]],
        vec![vec![1.0, 0.0], vec![0.0, f64::INFINITY]],
        vec![vec![1.0, 0.0], vec![0.0, f64::NEG_INFINITY]],
    ] {
        let expected = reference_factor(input.clone()).err().unwrap();
        assert_eq!(DenseLu::factor(input).err().unwrap(), expected);
    }
}

#[test]
fn zero_heavy_factorization_keeps_cancellation_checkpoints_and_fresh_replay() {
    let mut diagonal = vec![vec![0.0; 65]; 65];
    for (index, row) in diagonal.iter_mut().enumerate() {
        row[index] = 2.0;
    }
    let mut gapped = diagonal.clone();
    for row in 0..33 {
        gapped[row][row + 32] = -0.25;
        gapped[row + 32][row] = -0.25;
    }
    for input in [matrix(65, false), diagonal, gapped] {
        let expected = DenseLu::factor(input.clone()).unwrap();
        for step in [0, 1, 17, 65] {
            let control = SolverControl::default();
            let cancel = control.clone();
            let result = with_solver_observer(
                &control,
                move |point| {
                    if point.stage == SolverStage::DenseFactor && point.completed_steps == step {
                        cancel.request_cancel();
                    }
                },
                || DenseLu::factor(input.clone()),
            );
            assert!(result.is_err());
            assert!(control.was_interrupted());
            let point = control.last_checkpoint().unwrap();
            assert_eq!(point.stage, SolverStage::DenseFactor);
            assert_eq!(point.completed_steps, step);
            let replay = DenseLu::factor(input.clone()).unwrap();
            for (actual, expected) in replay.factors.iter().zip(&expected.factors) {
                same_bits(actual, expected);
            }
        }
    }
}

#[test]
#[ignore = "paired release-only factorization cost; run alone with --ignored --nocapture"]
fn paired_zero_multiplier_factorization_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for (size, dense) in [(512, false), (256, true)] {
        let input = matrix(size, dense);
        let expected = reference_factor(input.clone()).unwrap();
        let mut timings: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
        for pair in 0..12 {
            for offset in 0..2 {
                let mode = (pair + offset) % 2;
                let owned = input.clone();
                let started = Instant::now();
                let actual = if mode == 0 {
                    reference_factor(black_box(owned))
                } else {
                    DenseLu::factor(black_box(owned))
                }
                .unwrap();
                let ms = started.elapsed().as_secs_f64() * 1000.0;
                assert_eq!(actual.permutation, expected.permutation);
                for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
                    same_bits(actual, expected);
                }
                if pair >= 3 {
                    timings[mode].push(ms);
                }
            }
        }
        for samples in &mut timings {
            samples.sort_by(f64::total_cmp);
        }
        eprintln!(
            "dense_zero_factor size={size} dense={dense} samples=9 before_ms={:.6} after_ms={:.6}",
            timings[0][4], timings[1][4]
        );
    }
}
